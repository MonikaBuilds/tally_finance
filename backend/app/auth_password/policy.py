"""
Shared username and password validation policy (8-16 characters, industry standard).

Used by:
- Admin user creation
- Admin password reset
- User password change (including forced first-login password update)
"""

from __future__ import annotations

import re

PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 16

USERNAME_MIN_LENGTH = 3
USERNAME_MAX_LENGTH = 50
_USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9._-]+$")


def validate_username(username: str) -> str:
    """Validate and normalize an account username."""
    clean = (username or "").strip()
    if not clean:
        raise ValueError("Username is required.")
    if any(ch.isspace() for ch in clean):
        raise ValueError("Username cannot contain spaces.")
    if len(clean) < USERNAME_MIN_LENGTH or len(clean) > USERNAME_MAX_LENGTH:
        raise ValueError(
            f"Username must be {USERNAME_MIN_LENGTH} to {USERNAME_MAX_LENGTH} characters."
        )
    if not _USERNAME_PATTERN.match(clean):
        raise ValueError(
            "Username may only contain letters, numbers, dots (.), underscores (_), and hyphens (-)."
        )
    return clean


def validate_password(
    password: str,
    *,
    username: str | None = None,
    current_password: str | None = None,
) -> str:
    """
    Enforce the 8-16 character industry-standard password policy:
    - 8 to 16 characters
    - No whitespace
    - At least 1 uppercase letter (A-Z)
    - At least 1 lowercase letter (a-z)
    - At least 1 number (0-9)
    - At least 1 special character
    - Cannot match username (case-insensitive)
    - Cannot reuse current_password when changing password
    """
    if not isinstance(password, str) or not password:
        raise ValueError("Password is required.")

    if any(ch.isspace() for ch in password):
        raise ValueError("Password cannot contain spaces.")

    if len(password) < PASSWORD_MIN_LENGTH or len(password) > PASSWORD_MAX_LENGTH:
        raise ValueError(
            f"Password must be {PASSWORD_MIN_LENGTH} to {PASSWORD_MAX_LENGTH} characters."
        )

    if not any(ch.isupper() for ch in password):
        raise ValueError("Password must include at least one uppercase letter.")

    if not any(ch.islower() for ch in password):
        raise ValueError("Password must include at least one lowercase letter.")

    if not any(ch.isdigit() for ch in password):
        raise ValueError("Password must include at least one number.")

    if not any(not ch.isalnum() and not ch.isspace() for ch in password):
        raise ValueError("Password must include at least one special character.")

    if username and password.casefold() == username.strip().casefold():
        raise ValueError("Password cannot be the same as your username.")

    if current_password is not None and password == current_password:
        raise ValueError("New password must be different from your current password.")

    return password
