from __future__ import annotations

from pydantic import BaseModel

from app.schemas.types import UtcDatetime


class StarStatusResponse(BaseModel):
    starred: bool
    star_count: int


class StarredCollectionResponse(BaseModel):
    id: int
    name: str
    description: str | None
    is_public: bool
    item_count: int
    star_count: int
    cover_image_id: int | None = None
    starred_at: UtcDatetime
    target_path: str
    created_at: UtcDatetime
    updated_at: UtcDatetime


class StarredItemResponse(BaseModel):
    id: int
    collection_id: int
    collection_name: str
    name: str
    notes: str | None
    primary_image_id: int | None
    image_count: int
    star_count: int
    is_highlight: bool
    starred_at: UtcDatetime
    target_path: str
    created_at: UtcDatetime
    updated_at: UtcDatetime
