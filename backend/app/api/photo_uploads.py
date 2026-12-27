"""Common photo handling for item uploads, speed capture and resumable completion."""

import os
from collections.abc import Mapping
from pathlib import Path
from threading import BoundedSemaphore

from fastapi import HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.settings import get_settings
from app.models.item_image import ItemImage
from app.services.image_processing import (
    ImageProcessingError,
    generate_image_variants,
    save_image_variants,
)
from app.services.uploads import delete_photo_files

# A decoded camera photo takes some 40 MB, so a burst of uploads must queue here
# rather than exhaust the memory of a small server.
_encoders = BoundedSemaphore(max(1, min(4, (os.cpu_count() or 2) - 1)))


def photo_filename(raw: str) -> str:
    name = Path(raw.strip()).name
    if not name or name == "..":
        raise ValueError("Image filename is required")
    if len(name) > 255:
        raise ValueError("Image filename exceeds 255 characters")
    return name


def photo_limit_message(max_bytes: int) -> str:
    megabytes, remainder = divmod(max_bytes, 1024 * 1024)
    limit = f"{max_bytes} bytes" if remainder else f"{megabytes}MB"
    return f"Image exceeds the limit of {limit}"


def read_photo(file: UploadFile) -> tuple[str, bytes]:
    with file.file as stream:
        try:
            filename = photo_filename(file.filename or "")
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        max_bytes = get_settings().max_image_bytes
        data = stream.read(max_bytes + 1)
        if not data:
            raise HTTPException(422, "Image file is empty")
        if len(data) > max_bytes:
            raise HTTPException(413, photo_limit_message(max_bytes))
        return filename, data


def add_photo(db: Session, item_id: int, filename: str) -> ItemImage:
    last = db.scalar(select(func.max(ItemImage.position)).where(ItemImage.item_id == item_id))
    image = ItemImage(item_id=item_id, filename=filename, position=0 if last is None else last + 1)
    db.add(image)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(404, "Item not found") from exc
    return image


def encode_photo(db: Session, payload: bytes) -> Mapping[str, bytes]:
    """Resize a photo. Call this before the first write of a request.

    Resizing takes up to seconds, and SQLite has a single write lock: holding it
    meanwhile would block or fail every other save.
    """
    db.rollback()  # Also hand the connection back while waiting for a turn.
    try:
        with _encoders:
            return generate_image_variants(payload).variants
    except ImageProcessingError as exc:
        raise HTTPException(422, str(exc)) from exc


def commit_photo(
    db: Session, variants: Mapping[str, bytes], output_dir: Path, image_id: int
) -> None:
    try:
        save_image_variants(variants, output_dir, image_id)
        db.commit()
    except Exception:
        # Keep the write lock until cleanup finishes. Rolled-back IDs can be reused.
        delete_photo_files(output_dir, image_id)
        db.rollback()
        raise
