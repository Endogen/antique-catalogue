from __future__ import annotations

from pydantic import BaseModel

from app.schemas.types import UtcDatetime


class ItemSearchResponse(BaseModel):
    id: int
    collection_id: int
    collection_name: str
    name: str
    notes: str | None
    primary_image_id: int | None = None
    image_count: int | None = None
    is_highlight: bool
    created_at: UtcDatetime
    updated_at: UtcDatetime
