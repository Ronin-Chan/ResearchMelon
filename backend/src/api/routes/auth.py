"""Authentication API routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from api.schemas.auth import (
    AuthPayload,
    AuthResponse,
    UserApiKeyPayload,
    UserSettingsResponse,
    UserSettingsUpsertPayload,
)
from core.auth import create_access_token, get_current_user, hash_password, verify_password
from core.database import User, UserSettings, get_db
from core.secrets import encrypt_secret

router = APIRouter(prefix="/auth")

ALLOWED_SETTINGS_KEYS = {
    "llmProvider",
    "model",
    "baseUrl",
    "searchApi",
    "maxPlanningTasks",
    "maxSearchResults",
    "maxTaskRetries",
    "llmTimeoutSeconds",
    "sourceCredibilityThreshold",
    "claimConfidenceThreshold",
    "filterBySourceCredibility",
    "filterByClaimConfidence",
}


def _get_or_create_user_settings(db: Session, user_id: str) -> UserSettings:
    row = db.query(UserSettings).filter(UserSettings.user_id == user_id).first()
    if row:
        return row
    row = UserSettings(user_id=user_id, settings_json={}, encrypted_api_key=None)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _sanitize_settings(raw: dict) -> dict:
    cleaned: dict = {}
    for key in ALLOWED_SETTINGS_KEYS:
        if key not in raw:
            continue
        value = raw.get(key)
        if isinstance(value, bool):
            cleaned[key] = value
        elif isinstance(value, (int, float)):
            cleaned[key] = str(value)
        elif isinstance(value, str):
            cleaned[key] = value
    return cleaned


@router.post("/register", response_model=AuthResponse)
def register(payload: AuthPayload, db: Session = Depends(get_db)) -> AuthResponse:
    existing = db.query(User).filter(User.email == payload.email.lower()).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email is already registered.",
        )

    user = User(
        email=payload.email.lower(), password_hash=hash_password(payload.password)
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user)
    return AuthResponse(access_token=token, user={"id": user.id, "email": user.email})


@router.post("/login", response_model=AuthResponse)
def login(payload: AuthPayload, db: Session = Depends(get_db)) -> AuthResponse:
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    token = create_access_token(user)
    return AuthResponse(access_token=token, user={"id": user.id, "email": user.email})


@router.get("/me")
def me(current_user: User = Depends(get_current_user)) -> dict[str, str]:
    return {"id": current_user.id, "email": current_user.email}


@router.get("/settings", response_model=UserSettingsResponse)
def get_user_settings(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSettingsResponse:
    row = db.query(UserSettings).filter(UserSettings.user_id == current_user.id).first()
    if not row:
        return UserSettingsResponse(settings={}, has_server_api_key=False)
    return UserSettingsResponse(
        settings=row.settings_json or {},
        has_server_api_key=bool(row.encrypted_api_key),
    )


@router.put("/settings", response_model=UserSettingsResponse)
def upsert_user_settings(
    payload: UserSettingsUpsertPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSettingsResponse:
    row = _get_or_create_user_settings(db, current_user.id)
    row.settings_json = _sanitize_settings(payload.settings)
    db.add(row)
    db.commit()
    db.refresh(row)
    return UserSettingsResponse(
        settings=row.settings_json or {},
        has_server_api_key=bool(row.encrypted_api_key),
    )


@router.put("/settings/api-key", response_model=UserSettingsResponse)
def save_server_api_key(
    payload: UserApiKeyPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSettingsResponse:
    api_key = payload.api_key.strip()
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="api_key cannot be empty.",
        )
    row = _get_or_create_user_settings(db, current_user.id)
    row.encrypted_api_key = encrypt_secret(api_key)
    db.add(row)
    db.commit()
    db.refresh(row)
    return UserSettingsResponse(
        settings=row.settings_json or {},
        has_server_api_key=bool(row.encrypted_api_key),
    )


@router.delete("/settings/api-key", response_model=UserSettingsResponse)
def remove_server_api_key(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSettingsResponse:
    row = _get_or_create_user_settings(db, current_user.id)
    row.encrypted_api_key = None
    db.add(row)
    db.commit()
    db.refresh(row)
    return UserSettingsResponse(
        settings=row.settings_json or {},
        has_server_api_key=False,
    )

