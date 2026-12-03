"""Pure unit tests for user password hashing/verification and CreateUserRequest validation."""

import pytest
from pydantic import ValidationError

from app.modules.users.service import CreateUserRequest, hash_password, verify_password


def test_hash_and_verify_password_roundtrip() -> None:
    hashed = hash_password("StrongPass123!")
    assert hashed.startswith("scrypt$")
    assert verify_password("StrongPass123!", hashed) is True
    assert verify_password("WrongPass123!", hashed) is False


def test_hash_password_uses_unique_salts() -> None:
    h1 = hash_password("SamePassword123!")
    h2 = hash_password("SamePassword123!")
    assert h1 != h2
    assert verify_password("SamePassword123!", h1) is True
    assert verify_password("SamePassword123!", h2) is True


@pytest.mark.parametrize(
    "malformed",
    [
        None,
        "",
        "not-a-hash",
        "bcrypt$abcd$ef01",
        "scrypt$not_hex$ef01",
        "scrypt$0011$short",
        "scrypt$$",
    ],
)
def test_verify_password_rejects_malformed_hashes(malformed: str | None) -> None:
    assert verify_password("StrongPass123!", malformed) is False


def test_create_user_request_valid() -> None:
    req = CreateUserRequest(
        username="salma.hadid_1",
        full_name="Salma Hadid",
        email="salma@cyrkil-demo.eu",
        role="COMMERCIAL_LEAD",
        password="ValidPassword99",
    )
    assert req.username == "salma.hadid_1"
    assert req.role == "COMMERCIAL_LEAD"


@pytest.mark.parametrize(
    "bad_username",
    ["a", "UpperCase", "bad space", "user@name", "x" * 41],
)
def test_create_user_request_rejects_invalid_username(bad_username: str) -> None:
    with pytest.raises(ValidationError):
        CreateUserRequest(
            username=bad_username,
            full_name="Test User",
            email="test@cyrkil-demo.eu",
            role="TECHNICAL_BID_LEAD",
            password="ValidPassword99",
        )


def test_create_user_request_rejects_short_password() -> None:
    with pytest.raises(ValidationError):
        CreateUserRequest(
            username="validuser",
            full_name="Test User",
            email="test@cyrkil-demo.eu",
            role="TECHNICAL_BID_LEAD",
            password="short",
        )


def test_create_user_request_rejects_invalid_role() -> None:
    with pytest.raises(ValidationError):
        CreateUserRequest(
            username="validuser",
            full_name="Test User",
            email="test@cyrkil-demo.eu",
            role="SUPERUSER",  # type: ignore[arg-type]
            password="ValidPassword99",
        )
