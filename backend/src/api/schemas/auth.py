"""Authentication request/response schemas."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field, field_validator


class AuthPayload(BaseModel):
    email: str
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        email = value.strip().lower()
        if not email or "@" not in email or "." not in email.split("@")[-1]:
            raise ValueError("Invalid email format.")
        return email


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict[str, str]


class UserSettingsUpsertPayload(BaseModel):
    settings: dict[str, Any] = Field(default_factory=dict)


class UserSettingsResponse(BaseModel):
    settings: dict[str, Any] = Field(default_factory=dict)
    has_server_api_key: bool = False


class UserApiKeyPayload(BaseModel):
    api_key: str = Field(min_length=1, max_length=500)

