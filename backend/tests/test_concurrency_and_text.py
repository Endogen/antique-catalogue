"""Regressions for write-lock contention, simultaneous requests and non-ASCII text."""

import hashlib
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, text, update
from sqlalchemy.orm import sessionmaker

from app.core.settings import settings
from app.db.base import Base
from app.db.session import enable_sqlite_pragmas, get_db
from app.main import app
from app.models.collection import Collection
from app.models.collection_star import CollectionStar
from app.models.item import Item
from app.models.item_star import ItemStar
from app.models.user import User
from app.services.email import EmailDeliveryError
from tests.test_images import _image_payload
from tests.test_items import _create_user

PASSWORD = "strongpass"


@pytest.fixture()
def factory(tmp_path):
    # A real file with one connection per request, so locks behave as deployed.
    engine = create_engine(
        f"sqlite:///{tmp_path}/catalogue.db", connect_args={"check_same_thread": False}
    )
    enable_sqlite_pragmas(engine)
    Base.metadata.create_all(engine)
    yield sessionmaker(bind=engine, autocommit=False, autoflush=False)
    engine.dispose()


@pytest.fixture()
def client(factory):
    def override():
        with factory() as db:
            yield db

    app.dependency_overrides[get_db] = override
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def sign_in(client, factory, email="owner@example.com"):
    uid = _create_user(factory, email=email, password=PASSWORD)
    token = client.post("/auth/login", json={"email": email, "password": PASSWORD}).json()
    return uid, {"Authorization": f"Bearer {token['access_token']}"}


def write_elsewhere(factory):
    """Another request's write; fails at once if somebody holds the write lock."""
    with factory() as db:
        db.execute(text("PRAGMA busy_timeout=0"))
        db.execute(text("CREATE TABLE IF NOT EXISTS probe (id INTEGER)"))
        db.execute(text("INSERT INTO probe VALUES (1)"))
        db.commit()


@contextmanager
def once_before_insert(factory, table, action):
    """Run another request's write between this request's check and its insert."""
    engine = factory.kw["bind"]
    done = threading.Event()

    def listener(connection, cursor, statement, parameters, context, executemany):
        if statement.startswith(f"INSERT INTO {table} ") and not done.is_set():
            done.set()
            action()

    event.listen(engine, "before_cursor_execute", listener)
    try:
        yield
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert done.is_set()


def test_registration_does_not_hold_the_write_lock_during_smtp(client, factory):
    with patch(
        "app.api.auth.send_verification_email", side_effect=lambda *_: write_elsewhere(factory)
    ) as send:
        response = client.post(
            "/auth/register", json={"email": "new@example.com", "password": PASSWORD}
        )
    assert response.status_code == 201, response.text
    send.assert_called_once()


def test_failed_verification_email_leaves_no_account(client, factory):
    credentials = {"email": "new@example.com", "password": PASSWORD}
    with patch("app.api.auth.send_verification_email", side_effect=EmailDeliveryError("offline")):
        assert client.post("/auth/register", json=credentials).status_code == 503
    with factory() as db:
        assert db.scalars(select(User)).all() == []
    assert client.post("/auth/register", json=credentials).status_code == 201


def test_simultaneous_registration_is_a_conflict(client, factory):
    email = "twice@example.com"
    with (
        once_before_insert(
            factory, "users", lambda: _create_user(factory, email=email, password=PASSWORD)
        ),
        patch("app.api.auth.send_verification_email") as send,
    ):
        response = client.post("/auth/register", json={"email": email, "password": PASSWORD})
    assert response.status_code == 409
    send.assert_not_called()


@pytest.mark.parametrize("kind", ["collection", "item"])
def test_simultaneous_stars_count_once(client, factory, kind):
    uid, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Clocks"}).json()["id"]
    path, table = f"/stars/collections/{cid}", "collection_stars"
    star = {"model": CollectionStar, "collection_id": cid}
    if kind == "item":
        item = client.post(f"/collections/{cid}/items", headers=headers, json={"name": "Clock"})
        path, table = f"{path}/items/{item.json()['id']}", "item_stars"
        star = {"model": ItemStar, "item_id": item.json()["id"]}
    model = star.pop("model")

    def star_elsewhere():
        with factory() as db:
            db.add(model(user_id=uid, **star))
            db.commit()

    with once_before_insert(factory, table, star_elsewhere):
        response = client.post(path, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == {"starred": True, "star_count": 1}


def test_restore_resizes_photos_before_taking_the_write_lock(client, factory):
    _, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Clocks"}).json()["id"]
    for name in ("First", "Second"):
        item = client.post(f"/collections/{cid}/items", headers=headers, json={"name": name})
        for colour in ("red", "blue"):
            upload = client.post(
                f"/items/{item.json()['id']}/images",
                headers=headers,
                files={"file": (f"{name}-{colour}.png", _image_payload(), "image/png")},
            )
            assert upload.status_code == 201
    exported = client.get(f"/collections/{cid}/export", headers=headers).content
    data = {
        "digest": hashlib.sha256(exported).hexdigest(),
        "request_id": str(uuid4()),
        "name": "Restored",
    }

    from app.api import archives

    resize = archives.generate_image_variants
    calls = []

    def resize_while_others_write(payload):
        write_elsewhere(factory)
        calls.append(payload)
        return resize(payload)

    with patch.object(archives, "generate_image_variants", resize_while_others_write):
        response = client.post(
            "/archives/restore", headers=headers, data=data, files={"file": ("a.zip", exported)}
        )
    assert response.status_code == 200, response.text
    assert len(calls) == 4

    restored = response.json()["collection_id"]
    for item in client.get(f"/collections/{restored}/items", headers=headers).json():
        images = client.get(f"/items/{item['id']}/images", headers=headers).json()
        assert [image["filename"] for image in images] == [
            f"{item['name']}-red.png",
            f"{item['name']}-blue.png",
        ]
        for image in images:
            for variant in ("original", "large", "medium", "thumb"):
                served = client.get(f"/images/{image['id']}/{variant}.jpg", headers=headers)
                assert served.status_code == 200
    assert not list(settings.uploads_dir.glob(".restore-*"))


def test_simultaneous_restore_retries_share_one_collection(client, factory):
    _, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Clocks"}).json()["id"]
    exported = client.get(f"/collections/{cid}/export", headers=headers).content
    request = {
        "headers": headers,
        "data": {
            "digest": hashlib.sha256(exported).hexdigest(),
            "request_id": str(uuid4()),
            "name": "Restored",
        },
    }
    first = []

    def retry():
        files = {"file": ("a.zip", exported)}
        first.append(client.post("/archives/restore", files=files, **request))

    with once_before_insert(factory, "archive_restores", retry):
        second = client.post("/archives/restore", files={"file": ("a.zip", exported)}, **request)
    assert first[0].status_code == second.status_code == 200
    assert first[0].json() == second.json()
    assert len(client.get("/collections", headers=headers).json()) == 2


def test_admin_password_may_contain_umlauts(client):
    previous = settings.admin_email, settings.admin_password
    object.__setattr__(settings, "admin_email", "admin@example.com")
    object.__setattr__(settings, "admin_password", "Schlüssel-für-Größen-42")
    try:
        login = {"email": "admin@example.com", "password": "Schlüssel-für-Größen-42"}
        accepted = client.post("/admin/login", json=login)
        assert accepted.status_code == 200
        token = {"Authorization": f"Bearer {accepted.json()['access_token']}"}
        assert client.get("/admin/stats", headers=token).status_code == 200
        login["password"] = "Schlüssel-für-Größen-43"
        assert client.post("/admin/login", json=login).status_code == 401
    finally:
        object.__setattr__(settings, "admin_email", previous[0])
        object.__setattr__(settings, "admin_password", previous[1])


def test_featuring_keeps_last_updated_dates(client, factory):
    from app.api.admin import get_admin_subject

    _, headers = sign_in(client, factory)
    ids = {}
    for name in ("Clocks", "Vases"):
        cid = client.post(
            "/collections", headers=headers, json={"name": name, "is_public": True}
        ).json()["id"]
        ids[cid] = client.post(
            f"/collections/{cid}/items", headers=headers, json={"name": name}
        ).json()["id"]
    edited = datetime(2024, 1, 31, 12, tzinfo=timezone.utc)
    with factory() as db:
        for model in (Collection, Item):
            db.execute(update(model).values(updated_at=edited))
        db.commit()

    app.dependency_overrides[get_admin_subject] = lambda: "admin@example.com"
    with patch("app.api.admin._require_admin_config"):
        for cid, iid in ids.items():
            featured = client.post("/admin/featured", json={"collection_id": cid})
            assert featured.status_code == 200
            assert client.get("/admin/featured/items").json()[0]["is_featured"] is True
            for chosen in ([], [iid]):
                saved = client.post("/admin/featured/items", json={"item_ids": chosen})
                assert saved.status_code == 200
        with factory() as db:
            assert db.scalars(select(Collection.id).where(Collection.is_featured)).all() == [cid]
            assert db.scalars(select(Item.id).where(Item.is_featured)).all() == [iid]
        assert client.post("/admin/featured", json={"collection_id": None}).status_code == 200
    with factory() as db:
        for model in (Collection, Item):
            assert not db.scalars(select(model.id).where(model.is_featured)).all()
            assert set(db.scalars(select(model.updated_at))) == {edited.replace(tzinfo=None)}


def test_search_ignores_case_beyond_ascii(client, factory):
    _, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Uhren"}).json()["id"]
    for name in ("Österreichische Uhr", "Straßenlaterne 100%", "ЧАСЫ"):
        client.post(f"/collections/{cid}/items", headers=headers, json={"name": name})
    for term, found in {
        "österreich": "Österreichische Uhr",
        "ÖSTERREICH": "Österreichische Uhr",
        "STRASSEN": "Straßenlaterne 100%",
        "0%": "Straßenlaterne 100%",
        "часы": "ЧАСЫ",
    }.items():
        results = client.get("/search/items", headers=headers, params={"q": term}).json()
        assert [item["name"] for item in results] == [found], term


def test_dates_are_stored_and_filtered_in_one_form(client, factory):
    _, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Uhren"}).json()["id"]
    field = {"name": "Acquired", "field_type": "date"}
    client.post(f"/collections/{cid}/fields", headers=headers, json=field)
    for value in ("2024-01-31", "20240131", "2024-W05-3"):
        item = client.post(
            f"/collections/{cid}/items",
            headers=headers,
            json={"name": value, "metadata": {"Acquired": value}},
        )
        assert item.json()["metadata"] == {"Acquired": "2024-01-31"}
    for value in ("2024-01-31", "20240131"):
        found = client.get(
            f"/collections/{cid}/items", headers=headers, params={"filter": f"Acquired={value}"}
        )
        assert len(found.json()) == 3


def test_username_me_is_reserved(client, factory):
    _, headers = sign_in(client, factory)
    for name in ("me", " ME "):
        response = client.patch("/profiles/me", headers=headers, json={"username": name})
        assert response.status_code == 422
        assert response.json()["detail"] == "This username is reserved"


def test_server_times_name_their_zone(client, factory):
    _, headers = sign_in(client, factory)
    created = client.post("/collections", headers=headers, json={"name": "Uhren"}).json()
    entry = client.get("/activity", headers=headers).json()[0]
    for value in (created["created_at"], created["updated_at"], entry["created_at"]):
        age = datetime.now(timezone.utc) - datetime.fromisoformat(value)
        assert abs(age.total_seconds()) < 60


def test_ids_beyond_64_bits_are_rejected(client):
    assert client.get("/public/collections/99999999999999999999").status_code == 422


def test_avatars_are_revalidated(client, factory):
    uid, headers = sign_in(client, factory)
    saved = client.post(
        "/profiles/me/avatar",
        headers=headers,
        files={"file": ("me.png", _image_payload(), "image/png")},
    )
    assert saved.status_code == 200
    assert client.get(f"/avatars/{uid}/medium.jpg").headers["cache-control"] == "no-cache"


@pytest.mark.parametrize("route", ["item", "capture-new", "capture-add", "resumable"])
def test_photos_are_resized_before_taking_the_write_lock(client, factory, route):
    from app.api import photo_uploads

    _, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Clocks"}).json()["id"]
    photo = _image_payload()
    files = {"file": ("clock.png", photo, "image/png")}
    if route == "item":
        item = client.post(f"/collections/{cid}/items", headers=headers, json={"name": "Clock"})
        request = {"url": f"/items/{item.json()['id']}/images", "files": files}
    elif route == "resumable":
        key = str(uuid4())
        target = {"mode": "capture-new", "collection_id": cid}
        start = {"id": key, "target": target, "filename": "clock.png", "size": len(photo)}
        assert client.post("/uploads", headers=headers, json=start).status_code == 200
        client.put(f"/uploads/{key}?offset=0", headers=headers, content=photo)
        request = {"url": f"/uploads/{key}/complete"}
    else:
        request = {"url": f"/speed-capture/{cid}/new", "files": files}
        if route == "capture-add":
            draft = client.post(headers=headers, **request).json()["item_id"]
            request["url"] = f"/speed-capture/{cid}/items/{draft}/add"

    resize = photo_uploads.generate_image_variants

    def resize_while_others_write(payload):
        write_elsewhere(factory)
        return resize(payload)

    with patch.object(photo_uploads, "generate_image_variants", resize_while_others_write):
        response = client.post(headers=headers, **request)
    assert response.status_code in (200, 201), response.text


def test_a_photo_for_an_item_deleted_meanwhile_is_not_found(client, factory):
    from app.api import photo_uploads

    _, headers = sign_in(client, factory)
    cid = client.post("/collections", headers=headers, json={"name": "Clocks"}).json()["id"]
    item = client.post(f"/collections/{cid}/items", headers=headers, json={"name": "Clock"}).json()
    resize = photo_uploads.generate_image_variants

    def delete_meanwhile(payload):
        deleted = client.delete(f"/collections/{cid}/items/{item['id']}", headers=headers)
        assert deleted.status_code == 200
        return resize(payload)

    with patch.object(photo_uploads, "generate_image_variants", delete_meanwhile):
        response = client.post(
            f"/items/{item['id']}/images",
            headers=headers,
            files={"file": ("clock.png", _image_payload(), "image/png")},
        )
    assert response.status_code == 404


def test_collections_show_a_cover_without_revealing_drafts(client, factory):
    uid, headers = sign_in(client, factory)
    cid = client.post(
        "/collections", headers=headers, json={"name": "Clocks", "is_public": True}
    ).json()["id"]
    username = client.get("/profiles/me", headers=headers).json()["username"]
    client.post(f"/stars/collections/{cid}", headers=headers)
    photo = {"file": ("clock.png", _image_payload(), "image/png")}

    def covers():
        listed = [
            client.get(path, headers=headers).json()[0]["cover_image_id"]
            for path in (
                "/collections",
                "/public/collections",
                f"/profiles/{username}/collections",
                "/stars/collections",
            )
        ]
        single = [
            client.get(path, headers=headers).json()["cover_image_id"]
            for path in (f"/collections/{cid}", f"/public/collections/{cid}")
        ]
        assert len(set(listed + single)) == 1
        return listed[0]

    client.post(f"/speed-capture/{cid}/new", headers=headers, files=photo)
    assert covers() is None
    images = []
    for name, highlight in (("Spotlight", True), ("Newest", False)):
        body = {"name": name, "is_highlight": highlight}
        item = client.post(f"/collections/{cid}/items", headers=headers, json=body).json()
        for _ in range(2):
            images.append(
                client.post(f"/items/{item['id']}/images", headers=headers, files=photo).json()
            )
    assert covers() == images[0]["id"]
    client.patch(
        f"/collections/{cid}/items/{images[0]['item_id']}",
        headers=headers,
        json={"is_highlight": False},
    )
    assert covers() == images[2]["id"]


def test_unchanged_public_photos_are_not_sent_again(client, factory):
    _, headers = sign_in(client, factory)
    cid = client.post(
        "/collections", headers=headers, json={"name": "Clocks", "is_public": True}
    ).json()["id"]
    item = client.post(f"/collections/{cid}/items", headers=headers, json={"name": "Clock"}).json()
    image = client.post(
        f"/items/{item['id']}/images",
        headers=headers,
        files={"file": ("clock.png", _image_payload(), "image/png")},
    ).json()
    url = f"/images/{image['id']}/thumb.jpg"
    first = client.get(url)
    again = client.get(url, headers={"If-None-Match": first.headers["etag"]})
    assert (again.status_code, again.content) == (304, b"")
    assert client.get(url, headers={"If-None-Match": '"other"'}).status_code == 200
    # Access is still checked first.
    client.patch(f"/collections/{cid}", headers=headers, json={"is_public": False})
    denied = client.get(url, headers={"If-None-Match": first.headers["etag"]})
    assert denied.status_code in (403, 404)
