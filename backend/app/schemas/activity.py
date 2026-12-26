from __future__ import annotations

from pydantic import BaseModel, ConfigDict

from app.schemas.types import UtcDatetime


class ActivityLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    action_type: str
    resource_type: str
    resource_id: int | None
    target_path: str | None = None
    summary: str
    context: dict[str, object] | None = None
    created_at: UtcDatetime
