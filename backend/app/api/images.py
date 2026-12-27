from __future__ import annotations

from importlib.util import find_spec

from fastapi import APIRouter, Depends, File, Header, HTTPException, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_optional_user
from app.api.photo_uploads import add_photo, commit_photo, encode_photo, read_photo
from app.db.session import get_db
from app.models.collection import Collection
from app.models.item import Item
from app.models.item_image import ItemImage
from app.models.user import User
from app.schemas.images import ItemImageResponse, ItemImageUpdateRequest
from app.schemas.responses import MessageResponse
from app.services.image_processing import (
    ImageProcessingError,
    build_variant_filename,
    generate_image_variant,
    save_image_variants,
)
from app.services.uploads import delete_photo_files, item_upload_dir

router = APIRouter(prefix="/items/{item_id}/images", tags=["images"])
serve_router = APIRouter(prefix="/images", tags=["images"])

MULTIPART_AVAILABLE = find_spec("multipart") is not None
NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "Pragma": "no-cache",
    "Expires": "0",
}
PUBLIC_CACHE_HEADERS = {
    "Cache-Control": "private, no-cache, must-revalidate, max-age=0",
}


def _get_item_or_404(db: Session, item_id: int, owner_id: int) -> Item:
    item = (
        db.execute(
            select(Item)
            .join(Collection, Item.collection_id == Collection.id)
            .where(Item.id == item_id, Collection.owner_id == owner_id)
        )
        .scalars()
        .first()
    )
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    return item


def _get_item_with_collection(db: Session, item_id: int) -> tuple[Item, Collection]:
    result = db.execute(
        select(Item, Collection)
        .join(Collection, Item.collection_id == Collection.id)
        .where(Item.id == item_id)
    ).first()
    if not result:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    item, collection = result
    return item, collection


def _require_item_access(item: Item, collection: Collection, user: User | None) -> None:
    if collection.is_public and not item.is_draft:
        return
    if user is None or collection.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")


def _get_image_or_404(db: Session, item_id: int, image_id: int, owner_id: int) -> ItemImage:
    image = (
        db.execute(
            select(ItemImage)
            .join(Item, ItemImage.item_id == Item.id)
            .join(Collection, Item.collection_id == Collection.id)
            .where(
                ItemImage.id == image_id,
                ItemImage.item_id == item_id,
                Collection.owner_id == owner_id,
            )
        )
        .scalars()
        .first()
    )
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    return image


def _get_image_with_context(db: Session, image_id: int) -> tuple[ItemImage, Item, Collection]:
    result = db.execute(
        select(ItemImage, Item, Collection)
        .join(Item, ItemImage.item_id == Item.id)
        .join(Collection, Item.collection_id == Collection.id)
        .where(ItemImage.id == image_id)
    ).first()
    if not result:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    image, item, collection = result
    return image, item, collection


def _resequence_positions(images: list[ItemImage]) -> None:
    for position, image in enumerate(images):
        image.position = position


if MULTIPART_AVAILABLE:

    @router.post("", response_model=ItemImageResponse, status_code=status.HTTP_201_CREATED)
    @router.post(
        "/",
        response_model=ItemImageResponse,
        status_code=status.HTTP_201_CREATED,
        include_in_schema=False,
    )
    def upload_image(
        item_id: int,
        file: UploadFile = File(..., description="Image file"),
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> ItemImageResponse:
        filename, payload = read_photo(file)
        _get_item_or_404(db, item_id, current_user.id)
        variants = encode_photo(db, payload)
        image = add_photo(db, item_id, filename)
        # Look again: the item may have moved to another collection meanwhile.
        item = _get_item_or_404(db, item_id, current_user.id)
        output_dir = item_upload_dir(current_user.id, item.collection_id, item.id)
        commit_photo(db, variants, output_dir, image.id)
        db.refresh(image)
        return image
else:

    @router.post(
        "",
        response_model=MessageResponse,
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
    )
    @router.post(
        "/",
        response_model=MessageResponse,
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        include_in_schema=False,
    )
    def upload_image_unavailable(
        item_id: int,
        current_user: User = Depends(get_current_user),
    ) -> MessageResponse:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Image upload requires python-multipart",
        )


@router.get("", response_model=list[ItemImageResponse])
@router.get("/", response_model=list[ItemImageResponse], include_in_schema=False)
def list_images(
    item_id: int,
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
) -> list[ItemImageResponse]:
    item, collection = _get_item_with_collection(db, item_id)
    _require_item_access(item, collection, current_user)
    images = (
        db.execute(
            select(ItemImage)
            .where(ItemImage.item_id == item.id)
            .order_by(ItemImage.position.asc(), ItemImage.id.asc())
        )
        .scalars()
        .all()
    )
    return images


@router.patch("/{image_id}", response_model=ItemImageResponse)
def reorder_image(
    item_id: int,
    image_id: int,
    request: ItemImageUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ItemImageResponse:
    _get_item_or_404(db, item_id, current_user.id)
    image = _get_image_or_404(db, item_id, image_id, current_user.id)

    images = (
        db.execute(
            select(ItemImage)
            .where(ItemImage.item_id == item_id)
            .order_by(ItemImage.position.asc(), ItemImage.id.asc())
        )
        .scalars()
        .all()
    )
    if not images:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    max_position = len(images) - 1
    if request.position > max_position:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Position out of range",
        )

    ordered = [img for img in images if img.id != image.id]
    ordered.insert(request.position, image)
    _resequence_positions(ordered)

    db.commit()
    db.refresh(image)
    return image


@router.delete("/{image_id}", response_model=MessageResponse)
def delete_image(
    item_id: int,
    image_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    item = _get_item_or_404(db, item_id, current_user.id)
    image = _get_image_or_404(db, item_id, image_id, current_user.id)

    output_dir = item_upload_dir(current_user.id, item.collection_id, item.id)
    db.delete(image)
    db.commit()
    delete_photo_files(output_dir, image_id)
    return MessageResponse(message="Image deleted")


@serve_router.get("/{image_id}/{variant}.jpg")
def serve_image(
    image_id: int,
    variant: str,
    if_none_match: str | None = Header(None),
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
) -> Response:
    image, item, collection = _get_image_with_context(db, image_id)
    _require_item_access(item, collection, current_user)

    try:
        filename = build_variant_filename(image.id, variant)
    except ImageProcessingError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    output_dir = item_upload_dir(collection.owner_id, collection.id, item.id)
    path = output_dir / filename
    if variant == "large" and not path.exists():
        # Pre-existing photos have only original/medium/thumb. Generate the
        # lightbox preview on first authorized access without altering originals.
        original = output_dir / build_variant_filename(image.id, "original")
        if original.exists():
            try:
                payload = generate_image_variant(original.read_bytes(), "large")
            except ImageProcessingError as exc:
                # Older originals may exceed the current decode limit. Reuse
                # their safe preview without decoding the oversized original.
                medium = output_dir / build_variant_filename(image.id, "medium")
                try:
                    if not medium.exists():
                        raise exc
                    payload = generate_image_variant(medium.read_bytes(), "large")
                except ImageProcessingError as fallback_exc:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=str(fallback_exc),
                    ) from fallback_exc
            save_image_variants({"large": payload}, output_dir, image.id)
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    headers = (
        PUBLIC_CACHE_HEADERS if collection.is_public and not item.is_draft else NO_CACHE_HEADERS
    )
    stat = path.stat()
    # Starlette sets this header but leaves answering conditional requests to us.
    headers = {**headers, "ETag": f'"{image.id}-{stat.st_mtime_ns:x}-{stat.st_size:x}"'}
    if if_none_match and headers["ETag"] in if_none_match:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return FileResponse(
        path,
        media_type="image/jpeg",
        filename=filename,
        headers=headers,
        stat_result=stat,
    )
