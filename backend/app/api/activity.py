from __future__ import annotations

from collections import defaultdict

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.catalogue_queries import visible_collection, visible_item
from app.db.session import get_db
from app.models.activity_log import ActivityLog
from app.models.collection import Collection
from app.models.item import Item
from app.models.schema_template import SchemaTemplate
from app.models.user import User
from app.schemas.activity import ActivityLogResponse
from app.services.activity import catalogue_path

router = APIRouter(prefix="/activity", tags=["activity"])


@router.get("", response_model=list[ActivityLogResponse])
@router.get("/", response_model=list[ActivityLogResponse], include_in_schema=False)
def list_activity(
    limit: int = Query(5, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ActivityLogResponse]:
    entries = (
        db.execute(
            select(ActivityLog)
            .where(ActivityLog.user_id == current_user.id)
            .order_by(ActivityLog.created_at.desc(), ActivityLog.id.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )

    ids: dict[str, set[int]] = defaultdict(set)
    for entry in entries:
        if entry.resource_id is not None:
            ids[entry.resource_type].add(entry.resource_id)

    paths: dict[tuple[str, int], str] = {}
    if ids["collection"]:
        collections = select(Collection.id, Collection.owner_id).where(
            Collection.id.in_(ids["collection"]), visible_collection(current_user.id)
        )
        for cid, owner_id in db.execute(collections):
            paths["collection", cid] = catalogue_path(cid, owned=owner_id == current_user.id)

    if ids["item"]:
        items = (
            select(Item.id, Item.collection_id, Collection.owner_id)
            .join(Collection, Item.collection_id == Collection.id)
            .where(Item.id.in_(ids["item"]), visible_item(current_user.id))
        )
        for iid, cid, owner_id in db.execute(items):
            paths["item", iid] = catalogue_path(cid, owned=owner_id == current_user.id, item_id=iid)

    if ids["schema_template"]:
        templates = select(SchemaTemplate.id).where(
            SchemaTemplate.id.in_(ids["schema_template"]),
            SchemaTemplate.owner_id == current_user.id,
        )
        for template_id in db.scalars(templates):
            paths["schema_template", template_id] = f"/schema-templates/{template_id}"

    for entry in entries:
        entry.target_path = paths.get((entry.resource_type, entry.resource_id))
    return entries
