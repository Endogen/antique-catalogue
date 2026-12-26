from __future__ import annotations

from datetime import date, datetime
from math import isfinite

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.catalogue_queries import image_count, matches_text, primary_image_id
from app.db.session import get_db
from app.models.collection import Collection
from app.models.field_definition import FieldDefinition
from app.models.item import Item
from app.models.item_star import ItemStar
from app.models.user import User
from app.schemas.items import ItemCreateRequest, ItemResponse, ItemUpdateRequest, OwnerItemResponse
from app.schemas.responses import MessageResponse
from app.services.activity import log_activity
from app.services.metadata import MetadataValidationError, validate_metadata
from app.services.metadata_preservation import plan_metadata_move, preserve_values
from app.services.uploads import delete_item_uploads, move_item_uploads

router = APIRouter(prefix="/collections/{collection_id}/items", tags=["items"])
public_router = APIRouter(
    prefix="/public/collections/{collection_id}/items",
    tags=["public items"],
)


def _get_collection_or_404(db: Session, collection_id: int, owner_id: int) -> Collection:
    collection = (
        db.execute(
            select(Collection).where(
                Collection.id == collection_id, Collection.owner_id == owner_id
            )
        )
        .scalars()
        .first()
    )
    if not collection:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found")
    return collection


def _get_public_collection_or_404(db: Session, collection_id: int) -> Collection:
    collection = (
        db.execute(
            select(Collection).where(Collection.id == collection_id, Collection.is_public.is_(True))
        )
        .scalars()
        .first()
    )
    if not collection:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found")
    return collection


def _get_item_or_404(db: Session, collection_id: int, item_id: int, owner_id: int) -> Item:
    item = (
        db.execute(
            select(Item)
            .join(Collection, Item.collection_id == Collection.id)
            .where(
                Item.id == item_id,
                Item.collection_id == collection_id,
                Collection.owner_id == owner_id,
            )
        )
        .scalars()
        .first()
    )
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    return item


def _get_public_item_or_404(db: Session, collection_id: int, item_id: int) -> Item:
    item = (
        db.execute(
            select(Item)
            .join(Collection, Item.collection_id == Collection.id)
            .where(
                Item.id == item_id,
                Item.collection_id == collection_id,
                Item.is_draft.is_(False),
                Collection.is_public.is_(True),
            )
        )
        .scalars()
        .first()
    )
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    return item


def _get_field_definitions(db: Session, collection_id: int) -> list[FieldDefinition]:
    return (
        db.execute(select(FieldDefinition).where(FieldDefinition.collection_id == collection_id))
        .scalars()
        .all()
    )


def _metadata_path(field_name: str) -> str:
    escaped = field_name.replace("\\", "\\\\").replace('"', '\\"')
    return f'$."{escaped}"'


def _metadata_expr(field_name: str) -> object:
    return func.json_extract(Item.metadata_, _metadata_path(field_name))


def _number_filter(value: str) -> int | float:
    try:
        if any(marker in value for marker in (".", "e", "E")):
            number = float(value)
            if isfinite(number):
                return number
        else:
            integer = int(value)
            if -(2**63) <= integer < 2**63:
                return integer
    except ValueError:
        pass
    raise HTTPException(422, "Filter value must be a number")


def _select_filter(field: FieldDefinition, value: str) -> str:
    options = (field.options or {}).get("options")
    if not isinstance(options, list) or not options:
        raise HTTPException(422, f"Select field '{field.name}' is missing options")
    if value not in options:
        raise HTTPException(422, "Filter value must be one of: " + ", ".join(map(str, options)))
    return value


def _date_filter(value: str) -> str:
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError as exc:
        raise HTTPException(422, "Filter value must be a date (YYYY-MM-DD)") from exc


def _timestamp_filter(value: str) -> datetime:
    try:
        if "T" not in value and " " not in value:
            raise ValueError
        return datetime.fromisoformat(value)
    except ValueError as exc:
        raise HTTPException(422, "Filter value must be a timestamp (ISO 8601)") from exc


def _checkbox_filter(value: str) -> bool:
    lowered = value.lower()
    if lowered in {"true", "1"}:
        return True
    if lowered in {"false", "0"}:
        return False
    raise HTTPException(422, "Filter value must be true or false")


def _parse_filter_value(field: FieldDefinition, raw_value: str) -> object:
    value = raw_value.strip()
    if not value:
        raise HTTPException(422, "Filter value cannot be blank")
    if field.field_type == "text":
        return value
    if field.field_type == "select":
        return _select_filter(field, value)
    if field.field_type == "date":
        return _date_filter(value)
    if field.field_type == "timestamp":
        return _timestamp_filter(value)
    if field.field_type == "number":
        return _number_filter(value)
    if field.field_type == "checkbox":
        return _checkbox_filter(value)
    raise HTTPException(422, f"Unsupported field type '{field.field_type}'")


def _apply_item_filters(
    query,
    filters: list[str],
    field_by_name: dict[str, FieldDefinition],
):
    for raw_filter in filters:
        if raw_filter is None:
            continue
        if "=" not in raw_filter:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Filter must be in the format 'Field=Value'",
            )
        field_name, raw_value = raw_filter.split("=", 1)
        field_name = field_name.strip()
        if not field_name:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Filter field name cannot be blank",
            )
        field = field_by_name.get(field_name)
        if not field:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Unknown metadata field '{field_name}'",
            )
        value = _parse_filter_value(field, raw_value)
        expr = _metadata_expr(field.name)
        if isinstance(value, datetime):
            # A local filter with an offset also matches legacy wall-clock values.
            keys = [func.timestamp_key(value.isoformat())]
            if value.tzinfo:
                keys.append(func.timestamp_key(value.replace(tzinfo=None).isoformat()))
            query = query.where(func.timestamp_key(expr).in_(keys))
        else:
            query = query.where(expr == value)
    return query


METADATA_PREFIXES = ("metadata:", "metadata.")


def _sort_expression(key: str, fields: dict[str, FieldDefinition]):
    if key == "name":
        return Item.name
    if key == "created_at":
        return Item.created_at
    if not key.startswith(METADATA_PREFIXES):
        raise HTTPException(422, "Sort must be 'name', 'created_at', or 'metadata:<field>'")
    name = key[len("metadata:") :].strip()
    if not name:
        raise HTTPException(422, "Metadata sort field cannot be blank")
    field = fields.get(name)
    if not field:
        raise HTTPException(422, f"Unknown metadata field '{name}'")
    expr = _metadata_expr(name)
    return func.timestamp_key(expr) if field.field_type == "timestamp" else expr


def _item_query(
    collection_id: int,
    search: str | None,
    sort: str | None,
    filters: list[str] | None,
    fields: dict[str, FieldDefinition],
):
    query = select(Item, *_item_stats()).where(Item.collection_id == collection_id)
    if term := (search or "").strip():
        query = query.where(matches_text(term, Item.name, Item.notes))
    if filters:
        query = _apply_item_filters(query, filters, fields)
    order = (sort or "").strip() or "-created_at"
    expr = _sort_expression(order.removeprefix("-"), fields)
    return query.order_by(expr.desc() if order.startswith("-") else expr.asc(), Item.id.desc())


def _validate_metadata_or_422(
    field_definitions: list[FieldDefinition],
    metadata: dict[str, object] | None,
) -> dict[str, object] | None:
    try:
        return validate_metadata(field_definitions, metadata)
    except MetadataValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=exc.errors,
        ) from exc


def _item_stats():
    stars = select(func.count(ItemStar.id)).where(ItemStar.item_id == Item.id).scalar_subquery()
    return primary_image_id(), image_count(), stars.label("star_count")


def _item_response(
    item: Item,
    image_id: int | None,
    count: int,
    stars: int,
    username: str | None,
    public_fields: set[str] | None = None,
) -> ItemResponse:
    # Filter a response copy so viewing public metadata never dirties the stored row.
    if public_fields is None:
        result = OwnerItemResponse.model_validate(item)
    else:
        result = ItemResponse.model_validate(item)
        result.metadata = _filter_public_metadata(result.metadata, public_fields)
    result.primary_image_id = image_id
    result.image_count = count
    result.star_count = stars
    result.owner_username = username
    return result


def _item_detail(
    db: Session, item: Item, username: str | None, public_fields: set[str] | None = None
) -> ItemResponse:
    stats = db.execute(select(*_item_stats()).select_from(Item).where(Item.id == item.id)).one()
    return _item_response(item, *stats, username, public_fields)


def _filter_public_metadata(
    metadata: dict[str, object] | None, public_fields: set[str]
) -> dict[str, object] | None:
    if not metadata:
        return None
    filtered = {key: value for key, value in metadata.items() if key in public_fields}
    return filtered or None


@router.get("", response_model=list[OwnerItemResponse])
@router.get("/", response_model=list[OwnerItemResponse], include_in_schema=False)
def list_items(
    collection_id: int,
    search: str | None = Query(
        None,
        description="Search term applied to item name and notes",
    ),
    filters: list[str] | None = Query(
        None,
        alias="filter",
        description="Metadata filters in the form Field=Value",
    ),
    sort: str | None = Query(
        None,
        description=(
            "Sort by 'name', 'created_at', or 'metadata:<field>' (prefix with '-' for desc)"
        ),
    ),
    include_drafts: bool = Query(
        False,
        description="Include draft items created via speed capture",
    ),
    drafts_only: bool = Query(False, description="Return only draft items"),
    offset: int = Query(0, ge=0, description="Pagination offset"),
    limit: int = Query(50, ge=1, le=100, description="Pagination limit"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ItemResponse]:
    _get_collection_or_404(db, collection_id, current_user.id)
    fields = {}
    if filters or (sort or "").strip().removeprefix("-").startswith(METADATA_PREFIXES):
        fields = {field.name: field for field in _get_field_definitions(db, collection_id)}
    query = _item_query(collection_id, search, sort, filters, fields)
    if drafts_only:
        query = query.where(Item.is_draft.is_(True))
    elif not include_drafts:
        query = query.where(Item.is_draft.is_(False))
    return [
        _item_response(*row, current_user.username)
        for row in db.execute(query.offset(offset).limit(limit))
    ]


@router.post("", response_model=OwnerItemResponse, status_code=status.HTTP_201_CREATED)
@router.post(
    "/",
    response_model=OwnerItemResponse,
    status_code=status.HTTP_201_CREATED,
    include_in_schema=False,
)
def create_item(
    collection_id: int,
    request: ItemCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ItemResponse:
    collection = _get_collection_or_404(db, collection_id, current_user.id)
    field_definitions = _get_field_definitions(db, collection_id)
    metadata = _validate_metadata_or_422(field_definitions, request.metadata)

    item = Item(
        collection_id=collection_id,
        name=request.name,
        metadata_=metadata,
        notes=request.notes,
        is_highlight=request.is_highlight,
    )
    db.add(item)
    db.flush()
    log_activity(
        db,
        user_id=current_user.id,
        action_type="item.created",
        resource_type="item",
        resource_id=item.id,
        summary=f'Created item "{item.name}" in "{collection.name}".',
        context={"item_name": item.name, "collection_name": collection.name},
    )
    db.commit()
    db.refresh(item)
    return _item_response(item, None, 0, 0, current_user.username)


@router.get("/{item_id}", response_model=OwnerItemResponse)
def get_item(
    collection_id: int,
    item_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ItemResponse:
    item = _get_item_or_404(db, collection_id, item_id, current_user.id)
    return _item_detail(db, item, current_user.username)


@router.patch("/{item_id}", response_model=OwnerItemResponse)
def update_item(
    collection_id: int,
    item_id: int,
    request: ItemUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ItemResponse:
    source_collection = _get_collection_or_404(db, collection_id, current_user.id)
    item = _get_item_or_404(db, collection_id, item_id, current_user.id)
    data = request.model_dump(exclude_unset=True)
    target_collection = source_collection
    moved_between_collections = False

    destination_collection_id = data.get("collection_id")
    if destination_collection_id is not None and destination_collection_id != item.collection_id:
        target_collection = _get_collection_or_404(db, destination_collection_id, current_user.id)
        plan = plan_metadata_move(
            item,
            _get_field_definitions(db, source_collection.id),
            _get_field_definitions(db, target_collection.id),
        )
        preserve_values(item, plan["preserved"], "Collection move")
        item.metadata_ = plan["metadata"]
        item.collection_id = target_collection.id
        item.is_featured = False
        # Moving into a public collection requires a separate review/save before publication.
        item.is_draft = item.is_draft or bool(plan["missing_fields"]) or target_collection.is_public
        moved_between_collections = True

    if "name" in data:
        item.name = data["name"]
    if "notes" in data:
        item.notes = data["notes"]
    if "metadata" in data:
        field_definitions = _get_field_definitions(db, target_collection.id)
        names = {field.name for field in field_definitions}
        preserve_values(
            item,
            {k: v for k, v in (item.metadata_ or {}).items() if k not in names},
            "Unassigned field",
        )
        metadata = _validate_metadata_or_422(field_definitions, data["metadata"])
        item.metadata_ = metadata
    if "is_highlight" in data:
        item.is_highlight = data["is_highlight"]

    if item.is_draft and not moved_between_collections and ("name" in data or "metadata" in data):
        # All required values must be present before a draft becomes publicly visible.
        _validate_metadata_or_422(_get_field_definitions(db, item.collection_id), item.metadata_)
        item.is_draft = False

    db.add(item)
    if data:
        if moved_between_collections:
            summary = (
                f'Moved item "{item.name}" from "{source_collection.name}" '
                f'to "{target_collection.name}".'
            )
            context: dict[str, object] = {
                "item_name": item.name,
                "from_collection_name": source_collection.name,
                "to_collection_name": target_collection.name,
            }
        else:
            summary = f'Updated item "{item.name}" in "{target_collection.name}".'
            context = {
                "item_name": item.name,
                "collection_name": target_collection.name,
            }
        log_activity(
            db,
            user_id=current_user.id,
            action_type="item.updated",
            resource_type="item",
            resource_id=item.id,
            summary=summary,
            context=context,
        )
    try:
        if moved_between_collections:
            with move_item_uploads(
                current_user.id, source_collection.id, target_collection.id, item_id
            ):
                db.commit()
        else:
            db.commit()
    except OSError as exc:
        db.rollback()
        raise HTTPException(
            status_code=503,
            detail="Could not move item photos. The item has not been moved. Please retry.",
        ) from exc
    db.refresh(item)
    return _item_detail(db, item, current_user.username)


@router.delete("/{item_id}", response_model=MessageResponse)
def delete_item(
    collection_id: int,
    item_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    collection = _get_collection_or_404(db, collection_id, current_user.id)
    item = _get_item_or_404(db, collection_id, item_id, current_user.id)
    log_activity(
        db,
        user_id=current_user.id,
        action_type="item.deleted",
        resource_type="item",
        resource_id=item.id,
        summary=f'Deleted item "{item.name}" from "{collection.name}".',
        context={"item_name": item.name, "collection_name": collection.name},
    )
    db.delete(item)
    db.commit()
    delete_item_uploads(current_user.id, collection.id, item_id)
    return MessageResponse(message="Item deleted")


@public_router.get("", response_model=list[ItemResponse])
@public_router.get("/", response_model=list[ItemResponse], include_in_schema=False)
def list_public_items(
    collection_id: int,
    search: str | None = Query(
        None,
        description="Search term applied to item name and notes",
    ),
    filters: list[str] | None = Query(
        None,
        alias="filter",
        description="Metadata filters in the form Field=Value",
    ),
    sort: str | None = Query(
        None,
        description=(
            "Sort by 'name', 'created_at', or 'metadata:<field>' (prefix with '-' for desc)"
        ),
    ),
    with_images: bool = Query(False, description="Only items with photos"),
    highlighted: bool = Query(False, description="Only highlighted items"),
    offset: int = Query(0, ge=0, description="Pagination offset"),
    limit: int = Query(50, ge=1, le=100, description="Pagination limit"),
    db: Session = Depends(get_db),
) -> list[ItemResponse]:
    collection = _get_public_collection_or_404(db, collection_id)
    username = db.scalar(select(User.username).where(User.id == collection.owner_id))
    fields = {
        field.name: field
        for field in _get_field_definitions(db, collection_id)
        if not field.is_private
    }
    public_fields = set(fields)
    query = _item_query(collection_id, search, sort, filters, fields).where(
        Item.is_draft.is_(False)
    )
    if with_images:
        query = query.where(Item.images.any())
    if highlighted:
        query = query.where(Item.is_highlight.is_(True))
    return [
        _item_response(*row, username, public_fields)
        for row in db.execute(query.offset(offset).limit(limit))
    ]


@public_router.get("/{item_id}", response_model=ItemResponse)
def get_public_item(
    collection_id: int,
    item_id: int,
    db: Session = Depends(get_db),
) -> ItemResponse:
    item = _get_public_item_or_404(db, collection_id, item_id)
    owner_username = db.execute(
        select(User.username)
        .join(Collection, Collection.owner_id == User.id)
        .where(Collection.id == collection_id)
    ).scalar_one_or_none()
    field_definitions = _get_field_definitions(db, collection_id)
    public_fields = {field.name for field in field_definitions if not field.is_private}
    return _item_detail(db, item, owner_username, public_fields)


@router.get("/{item_id}/move-preview")
def preview_item_move(
    collection_id: int,
    item_id: int,
    destination_collection_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    item = _get_item_or_404(db, collection_id, item_id, current_user.id)
    target = _get_collection_or_404(db, destination_collection_id, current_user.id)
    plan = plan_metadata_move(
        item, _get_field_definitions(db, collection_id), _get_field_definitions(db, target.id)
    )
    return {
        "transferred_fields": list(plan["metadata"]),
        "preserved_fields": list(plan["preserved"]),
        "missing_fields": plan["missing_fields"],
        "destination_public": target.is_public,
        "will_be_draft": item.is_draft or bool(plan["missing_fields"]) or target.is_public,
    }
