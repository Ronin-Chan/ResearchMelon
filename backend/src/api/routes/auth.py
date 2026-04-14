"""Authentication API routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from api.schemas.auth import AuthPayload, AuthResponse
from core.auth import create_access_token, get_current_user, hash_password, verify_password
from core.database import User, get_db

router = APIRouter(prefix="/auth")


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

