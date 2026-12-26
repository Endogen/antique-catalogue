from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.fields import (
    FieldDefinitionCreateRequest,
    FieldDefinitionReorderRequest,
    FieldDefinitionUpdateRequest,
)
from app.schemas.types import UtcDatetime


def _normalize_template_name(value: str) -> str:
    normalized = value.strip()
    if not normalized:
        raise ValueError("Template name cannot be blank")
    return normalized


def _validate_unique_field_names(fields: list[SchemaTemplateFieldCreateRequest]) -> None:
    seen: set[str] = set()
    for field in fields:
        if field.name in seen:
            raise ValueError("Field name already exists")
        seen.add(field.name)


class SchemaTemplateFieldCreateRequest(FieldDefinitionCreateRequest):
    pass


class SchemaTemplateFieldUpdateRequest(FieldDefinitionUpdateRequest):
    pass


class SchemaTemplateFieldReorderRequest(FieldDefinitionReorderRequest):
    pass


class SchemaTemplateCreateRequest(BaseModel):
    name: str = Field(..., examples=["Coins"])
    fields: list[SchemaTemplateFieldCreateRequest] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _normalize_template_name(value)

    @field_validator("fields")
    @classmethod
    def validate_fields(
        cls, value: list[SchemaTemplateFieldCreateRequest]
    ) -> list[SchemaTemplateFieldCreateRequest]:
        _validate_unique_field_names(value)
        return value


class SchemaTemplateUpdateRequest(BaseModel):
    name: str | None = Field(None, examples=["Coins"])
    fields: list[SchemaTemplateFieldCreateRequest] | None = Field(None)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _normalize_template_name(value)

    @field_validator("fields")
    @classmethod
    def validate_fields(
        cls, value: list[SchemaTemplateFieldCreateRequest] | None
    ) -> list[SchemaTemplateFieldCreateRequest] | None:
        if value is None:
            return None
        _validate_unique_field_names(value)
        return value


class SchemaTemplateCopyRequest(BaseModel):
    name: str | None = Field(None, examples=["Coins (Copy)"])

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _normalize_template_name(value)


class SchemaTemplateFieldResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    schema_template_id: int
    name: str
    field_type: str
    is_required: bool
    is_private: bool
    options: dict[str, object] | None
    position: int
    created_at: UtcDatetime
    updated_at: UtcDatetime


class SchemaTemplateSummaryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    field_count: int = 0
    created_at: UtcDatetime
    updated_at: UtcDatetime


class SchemaTemplateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    field_count: int = 0
    fields: list[SchemaTemplateFieldResponse] = Field(default_factory=list)
    created_at: UtcDatetime
    updated_at: UtcDatetime
