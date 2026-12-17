"""Partial updates may omit required properties but must not clear them."""

import pytest
from pydantic import ValidationError

from app.schemas.collections import CollectionUpdateRequest
from app.schemas.fields import FieldDefinitionUpdateRequest
from app.schemas.items import ItemUpdateRequest
from app.schemas.schema_templates import SchemaTemplateFieldUpdateRequest
from tests.test_items import _create_collection, _create_field, _create_item
from tests.test_review_regressions import run_flow


@pytest.mark.parametrize(
    ("schema", "keys"),
    [
        (CollectionUpdateRequest, ("name", "is_public")),
        (ItemUpdateRequest, ("name", "is_highlight")),
        (FieldDefinitionUpdateRequest, ("name", "field_type", "is_private", "is_required")),
        (SchemaTemplateFieldUpdateRequest, ("name", "field_type", "is_private", "is_required")),
    ],
)
def test_patch_rejects_explicit_null_for_required_columns(schema, keys):
    assert schema().model_dump(exclude_unset=True) == {}
    for key in keys:
        with pytest.raises(ValidationError) as error:
            schema.model_validate({key: None})
        assert error.value.errors()[0]["loc"] == (key,)


@pytest.mark.parametrize("schema", [FieldDefinitionUpdateRequest, SchemaTemplateFieldUpdateRequest])
def test_field_patch_can_clear_options_and_disable_flags(schema):
    patch = {"options": None, "is_private": False, "is_required": False}
    assert schema.model_validate(patch).model_dump(exclude_unset=True) == patch


def test_invalid_patch_is_a_validation_error_and_leaves_records_intact(
    app_with_db, db_session_factory
):
    async def flow(c, h, uid):
        cid = await _create_collection(c, h, is_public=True)
        path = f"/collections/{cid}"
        field = {"name": "Maker", "field_type": "text"}
        fid = await _create_field(c, h, cid, field)
        item = await _create_item(c, h, cid, {"name": "Vase"})
        template = (
            await c.post("/schema-templates", headers=h, json={"name": "Art", "fields": [field]})
        ).json()
        for url, key in [
            (f"{path}/fields/{fid}", "is_private"),
            (f"/schema-templates/{template['id']}/fields/{template['fields'][0]['id']}", "name"),
            (path, "is_public"),
            (f"{path}/items/{item['id']}", "is_highlight"),
        ]:
            response = await c.patch(url, headers=h, json={key: None})
            assert response.status_code == 422, response.text
        assert (await c.get(path, headers=h)).json()["is_public"] is True
        assert (await c.get(f"{path}/items", headers=h)).json()[0]["is_highlight"] is False

    run_flow(app_with_db, db_session_factory, flow)
