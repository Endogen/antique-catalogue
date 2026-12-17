"""Item searches and filters must apply to the entire matching collection."""

import pytest

from tests.test_items import _create_collection, _create_field, _create_item
from tests.test_review_regressions import run_flow, upload


def test_public_filters_apply_before_pagination(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h, is_public=True)
        for name, spotlight, photo in [
            ("Both", True, True),
            ("Photo", False, True),
            ("Spotlight", True, False),
            ("Neither", False, False),
        ]:
            item = await _create_item(c, h, cid, {"name": name, "is_highlight": spotlight})
            if photo:
                await upload(c, h, item["id"])
        for params, names in [
            ({"with_images": True}, ["Photo", "Both"]),
            ({"highlighted": True}, ["Spotlight", "Both"]),
            ({"highlighted": True, "with_images": True}, ["Both"]),
            ({"with_images": True, "offset": 1, "limit": 1}, ["Both"]),
            ({"with_images": True, "search": "Neither"}, []),
        ]:
            response = await c.get(f"/public/collections/{cid}/items", params=params)
            assert [row["name"] for row in response.json()] == names

    run_flow(app_with_db, db_session_factory, flow)


@pytest.mark.parametrize("term", ["%", "_", "50%_off"])
def test_search_treats_punctuation_literally(app_with_db, db_session_factory, term):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h, is_public=True)
        await _create_item(c, h, cid, {"name": "Discount", "notes": "50%_OFF"})
        await _create_item(c, h, cid, {"name": "50Xoff"})
        for path, key in [
            (f"/collections/{cid}/items", "search"),
            (f"/public/collections/{cid}/items", "search"),
            ("/search/items", "q"),
        ]:
            response = await c.get(path, headers=h, params={key: term})
            assert [row["name"] for row in response.json()] == ["Discount"]

    run_flow(app_with_db, db_session_factory, flow)


@pytest.mark.parametrize(
    "number", ["1e309", "-1e309", "9223372036854775808", "-9223372036854775809"]
)
def test_invalid_numeric_filter_returns_validation_error(app_with_db, db_session_factory, number):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        await _create_field(c, h, cid, {"name": "Cost", "field_type": "number"})
        response = await c.get(
            f"/collections/{cid}/items", headers=h, params={"filter": f"Cost={number}"}
        )
        assert response.status_code == 422

    run_flow(app_with_db, db_session_factory, flow)


def test_timestamp_filters_compare_instants_and_legacy_local_times(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h, is_public=True)
        await _create_field(c, h, cid, {"name": "Paid", "field_type": "timestamp"})
        for name, value in [
            ("UTC", "2026-03-16T13:35:00.000Z"),
            ("Offset", "2026-03-16T15:35:00+02:00"),
            ("Legacy", "2026-03-16T14:35"),
            ("Different", "2026-03-16T14:35:00Z"),
        ]:
            await _create_item(c, h, cid, {"name": name, "metadata": {"Paid": value}})
        path = f"/public/collections/{cid}/items"
        response = await c.get(path, params={"filter": "Paid=2026-03-16T14:35+01:00"})
        assert {row["name"] for row in response.json()} == {"UTC", "Offset", "Legacy"}
        response = await c.get(path, params={"sort": "metadata:Paid"})
        assert {row["name"] for row in response.json()[:2]} == {"UTC", "Offset"}

    run_flow(app_with_db, db_session_factory, flow)


def test_sort_field_may_contain_a_colon(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h)
        field = "Cost: EUR"
        await _create_field(c, h, cid, {"name": field, "field_type": "number"})
        for value in (1, 2):
            await _create_item(c, h, cid, {"name": str(value), "metadata": {field: value}})
        response = await c.get(
            f"/collections/{cid}/items", headers=h, params={"sort": f"metadata.{field}"}
        )
        assert response.status_code == 200, response.text
        assert [row["name"] for row in response.json()] == ["1", "2"]

    run_flow(app_with_db, db_session_factory, flow)


def test_typed_filters_match_owner_and_public_views(app_with_db, db_session_factory):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h, is_public=True)
        for name, kind in [
            ("Maker", "text"),
            ("Paid", "date"),
            ("Cost", "number"),
            ("Sold", "checkbox"),
        ]:
            await _create_field(c, h, cid, {"name": name, "field_type": kind})
        metadata = {"Maker": "A=B", "Paid": "2024-02-29", "Sold": False, "Cost": 1.5}
        await _create_item(c, h, cid, {"name": "Plate", "metadata": metadata})
        await _create_item(c, h, cid, {"name": "Bowl", "metadata": {"Sold": True}})
        for prefix in ("", "/public"):
            path = f"{prefix}/collections/{cid}/items"
            filters = ["Maker=A=B", "Sold=0", "Cost=1.5", "Paid=2024-02-29"]
            result = await c.get(path, headers=h, params={"filter": filters})
            assert [row["name"] for row in result.json()] == ["Plate"]
            result = await c.get(path, headers=h, params={"filter": "Sold=true"})
            assert [row["name"] for row in result.json()] == ["Bowl"]
            for invalid in ("Sold=maybe", "Paid=2025-02-29", "Maker=", "Cost=abc"):
                result = await c.get(path, headers=h, params={"filter": invalid})
                assert result.status_code == 422

    run_flow(app_with_db, db_session_factory, flow)
