"""Speed Capture API — fast photo-first item creation for mobile."""

from __future__ import annotations

from importlib.util import find_spec

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.api.photo_uploads import add_photo, commit_photo, encode_photo, read_photo
from app.db.session import get_db
from app.models.collection import Collection
from app.models.item import Item
from app.models.item_image import ItemImage
from app.models.user import User
from app.schemas.speed_capture import (
    SpeedCaptureAddResponse,
    SpeedCaptureNewResponse,
    SpeedCaptureSessionResponse,
)
from app.services.activity import log_activity
from app.services.uploads import item_upload_dir

router = APIRouter(prefix="/speed-capture", tags=["speed-capture"])

MULTIPART_AVAILABLE = find_spec("multipart") is not None


def _get_own_collection_or_404(db: Session, collection_id: int, owner_id: int) -> Collection:
    collection = (
        db.execute(
            select(Collection).where(
                Collection.id == collection_id,
                Collection.owner_id == owner_id,
            )
        )
        .scalars()
        .first()
    )
    if not collection:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found")
    return collection


def _get_own_draft_or_404(db: Session, item_id: int, owner_id: int) -> Item:
    item = (
        db.execute(
            select(Item)
            .join(Collection, Item.collection_id == Collection.id)
            .where(
                Item.id == item_id,
                Item.is_draft.is_(True),
                Collection.owner_id == owner_id,
            )
        )
        .scalars()
        .first()
    )
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft item not found")
    return item


DRAFT_NAME_PREFIX = "Draft "


def _next_draft_number(db: Session, collection_id: int) -> int:
    """Return one past the highest existing draft number.

    Counting drafts would reuse numbers after deletions and produce duplicate
    names, so derive the next number from the names that still exist.
    """
    names = (
        db.execute(
            select(Item.name).where(
                Item.collection_id == collection_id,
                Item.is_draft.is_(True),
                Item.name.like(f"{DRAFT_NAME_PREFIX}%"),
            )
        )
        .scalars()
        .all()
    )
    highest = 0
    # Imported or moved draft titles may contain superscripts or very long numbers.
    for name in names:
        suffix = name[len(DRAFT_NAME_PREFIX):]
        if suffix.isdecimal() and len(name) < 200:
            highest = max(highest, int(suffix))
    return highest + 1


def create_draft(db: Session, collection_id: int, owner_id: int) -> Item:
    collection = _get_own_collection_or_404(db, collection_id, owner_id)
    draft_number = _next_draft_number(db, collection_id)

    item = Item(
        collection_id=collection_id,
        name=f"{DRAFT_NAME_PREFIX}{draft_number}",
        is_draft=True,
    )
    db.add(item)
    db.flush()

    log_activity(
        db,
        user_id=owner_id,
        action_type="item.created",
        resource_type="item",
        resource_id=item.id,
        summary=f'Speed capture: created draft in "{collection.name}".',
        context={
            "item_name": item.name,
            "collection_name": collection.name,
            "via": "speed_capture",
        },
    )
    return item


if MULTIPART_AVAILABLE:

    @router.post(
        "/{collection_id}/new",
        response_model=SpeedCaptureNewResponse,
        status_code=status.HTTP_201_CREATED,
    )
    def capture_new_item(
        collection_id: int,
        file: UploadFile = File(..., description="Image file"),
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> SpeedCaptureNewResponse:
        """Create a new draft item and upload its first image."""
        filename, payload = read_photo(file)
        _get_own_collection_or_404(db, collection_id, current_user.id)
        variants = encode_photo(db, payload)
        item = create_draft(db, collection_id, current_user.id)
        image = add_photo(db, item.id, filename)
        output_dir = item_upload_dir(current_user.id, collection_id, item.id)

        commit_photo(db, variants, output_dir, image.id)
        db.refresh(item)
        db.refresh(image)

        return SpeedCaptureNewResponse(
            item_id=item.id,
            item_name=item.name,
            image_id=image.id,
            image_count=1,
            collection_id=collection_id,
        )

    @router.post(
        "/{collection_id}/items/{item_id}/add",
        response_model=SpeedCaptureAddResponse,
        status_code=status.HTTP_201_CREATED,
    )
    def capture_add_image(
        collection_id: int,
        item_id: int,
        file: UploadFile = File(..., description="Image file"),
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> SpeedCaptureAddResponse:
        """Add another image to an existing draft item."""
        filename, payload = read_photo(file)
        _get_own_collection_or_404(db, collection_id, current_user.id)
        item = _get_own_draft_or_404(db, item_id, current_user.id)

        if item.collection_id != collection_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Draft item not found",
            )

        variants = encode_photo(db, payload)
        image = add_photo(db, item_id, filename)
        # Look again: the draft may have been moved or published meanwhile.
        item = _get_own_draft_or_404(db, item_id, current_user.id)
        if item.collection_id != collection_id:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Draft item not found",
            )
        output_dir = item_upload_dir(current_user.id, collection_id, item.id)

        total_images = db.execute(
            select(func.count(ItemImage.id)).where(ItemImage.item_id == item.id)
        ).scalar_one()

        commit_photo(db, variants, output_dir, image.id)
        db.refresh(image)

        return SpeedCaptureAddResponse(
            item_id=item.id,
            image_id=image.id,
            image_count=total_images,
        )

else:  # pragma: no cover

    @router.post("/{collection_id}/new", status_code=status.HTTP_503_SERVICE_UNAVAILABLE)
    def capture_new_item_unavailable(collection_id: int) -> dict:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Speed capture requires python-multipart",
        )

    @router.post(
        "/{collection_id}/items/{item_id}/add",
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
    )
    def capture_add_image_unavailable(collection_id: int, item_id: int) -> dict:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Speed capture requires python-multipart",
        )


@router.get("/{collection_id}/session", response_model=SpeedCaptureSessionResponse)
def get_capture_session(
    collection_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SpeedCaptureSessionResponse:
    """Get the current speed capture session state for a collection."""
    collection = _get_own_collection_or_404(db, collection_id, current_user.id)

    draft_count = db.execute(
        select(func.count(Item.id)).where(
            Item.collection_id == collection_id,
            Item.is_draft.is_(True),
        )
    ).scalar_one()

    total_images = db.execute(
        select(func.count(ItemImage.id))
        .join(Item, ItemImage.item_id == Item.id)
        .where(
            Item.collection_id == collection_id,
            Item.is_draft.is_(True),
        )
    ).scalar_one()

    return SpeedCaptureSessionResponse(
        collection_id=collection_id,
        collection_name=collection.name,
        draft_count=draft_count,
        total_images=total_images,
    )
