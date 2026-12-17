"""Photos and their database records should survive or roll back together."""

from unittest.mock import patch
from uuid import uuid4

import pytest

from app.models.item_image import ItemImage
from app.services.uploads import item_upload_dir
from tests.test_images import _image_payload
from tests.test_items import _create_collection, _create_item
from tests.test_review_regressions import run_flow, upload


def test_failed_delete_keeps_the_original_available(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        iid = (await _create_item(c, h, cid, {"name": "Plate"}))["id"]
        image = await upload(c, h, iid)
        path = f"/images/{image}/original.jpg"
        original = await c.get(path, headers=h)
        with patch("sqlalchemy.orm.Session.commit", side_effect=RuntimeError("commit failed")):
            with pytest.raises(RuntimeError, match="commit failed"):
                await c.delete(f"/items/{iid}/images/{image}", headers=h)
        response = await c.get(path, headers=h)
        assert response.status_code == 200 and response.content == original.content

    run_flow(app_with_db, db_session_factory, flow)


@pytest.mark.parametrize("capture", [False, True])
def test_failed_upload_commit_removes_photo_files(app_with_db, db_session_factory, capture):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        iid = (await _create_item(c, h, cid, {"name": "Plate"}))["id"]
        url = f"/speed-capture/{cid}/new" if capture else f"/items/{iid}/images"
        files = {"file": ("plate.png", _image_payload(), "image/png")}
        with patch("sqlalchemy.orm.Session.commit", side_effect=RuntimeError("commit failed")):
            with pytest.raises(RuntimeError, match="commit failed"):
                await c.post(url, headers=h, files=files)
        directory = item_upload_dir(uid, cid, iid).parent
        assert not list(directory.rglob("*.jpg"))

    run_flow(app_with_db, db_session_factory, flow)


def test_long_filenames_roundtrip_in_backups(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        iid = (await _create_item(c, h, cid, {"name": "Plate"}))["id"]
        filename = "a" * 252 + ".png"
        image = await upload(c, h, iid)
        with db_session_factory() as db:
            db.get(ItemImage, image).filename = filename
            db.commit()
        export = await c.get(f"/collections/{cid}/export", headers=h)
        assert export.status_code == 200
        files = {"file": ("backup.zip", export.content)}
        preview = await c.post("/archives/preview", headers=h, files=files)
        data = {"request_id": str(uuid4()), "digest": preview.json()["digest"], "name": "Copy"}
        restored = await c.post("/archives/restore", headers=h, files=files, data=data)
        copy = restored.json()["collection_id"]
        item = (await c.get(f"/collections/{copy}/items", headers=h)).json()[0]
        photos = await c.get(f"/items/{item['id']}/images", headers=h)
        assert photos.json()[0]["filename"] == filename

    run_flow(app_with_db, db_session_factory, flow)


@pytest.mark.parametrize("filename", [" ", "/", "."])
def test_resumable_filename_must_have_a_basename(app_with_db, db_session_factory, filename):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        request = {
            "id": str(uuid4()),
            "filename": filename,
            "size": 20,
            "target": {"mode": "capture-new", "collection_id": cid},
        }
        assert (await c.post("/uploads", headers=h, json=request)).status_code == 422

    run_flow(app_with_db, db_session_factory, flow)


def test_long_filenames_rejected_for_new_photos(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        iid = (await _create_item(c, h, cid, {"name": "Plate"}))["id"]
        files = {"file": ("a" * 252 + ".png", _image_payload(), "image/png")}
        for path in (f"/items/{iid}/images", f"/speed-capture/{cid}/new"):
            assert (await c.post(path, headers=h, files=files)).status_code == 422

    run_flow(app_with_db, db_session_factory, flow)


def test_moved_draft_with_numeric_symbol_does_not_break_capture(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        source = await _create_collection(c, h)
        target = await _create_collection(c, h, name="Public", is_public=True)
        item = await _create_item(c, h, source, {"name": "Draft ²"})
        moved = await c.patch(
            f"/collections/{source}/items/{item['id']}", headers=h, json={"collection_id": target}
        )
        assert moved.json()["is_draft"] is True
        result = await c.post(
            f"/speed-capture/{target}/new",
            headers=h,
            files={"file": ("draft.png", _image_payload(), "image/png")},
        )
        assert result.status_code == 201
        assert result.json()["item_name"] == "Draft 1"

    run_flow(app_with_db, db_session_factory, flow)


def test_photo_order_is_per_item_and_filenames_can_reach_limit(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        for name in ["Bowl", "Plate"]:
            iid = (await _create_item(c, h, cid, {"name": name}))["id"]
            for position in range(2):
                filename = "a" * 251 + ".png"
                result = await c.post(
                    f"/items/{iid}/images",
                    headers=h,
                    files={"file": (filename, _image_payload(), "image/png")},
                )
                assert result.status_code == 201
                assert result.json()["position"] == position
                assert result.json()["filename"] == filename

    run_flow(app_with_db, db_session_factory, flow)
