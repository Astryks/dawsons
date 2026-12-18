"""Access control for the local sidecar HTTP API.

The sidecar listens on 127.0.0.1 only, but "localhost only" is not the
same as "only the Dawsons app": any other program running on the machine,
and any web page open in a browser (via DNS rebinding or plain form
posts), can reach a localhost port. Two layers stop that:

1. A per-launch bearer token. The desktop app generates a fresh random
   token every time it starts the sidecar and passes it in the
   ``DAWSONS_SIDECAR_TOKEN`` environment variable (environment, not argv,
   so it does not show up in ``ps`` output for other users). Every request
   must carry ``Authorization: Bearer <token>``; it is compared in
   constant time. With no token configured (a standalone dev run), a random
   one is generated and printed to stderr, so the API is never open.

2. Input-path validation. Endpoints that read a file the app hands them
   only accept existing regular audio/video files under the user's home
   folder, the system temp folder, mounted volumes or the sidecar's work
   dir, after resolving symlinks — so even a caller holding the token
   cannot use the sidecar to read arbitrary system files.
"""

from __future__ import annotations

import hmac
import os
import secrets
import sys
import tempfile
from pathlib import Path

from fastapi import HTTPException, Request

TOKEN_ENV = "DAWSONS_SIDECAR_TOKEN"
ALLOWED_ROOTS_ENV = "DAWSONS_ALLOWED_ROOTS"

# The formats the desktop app's file pickers offer (App.tsx), plus the
# recording formats it writes itself.
ALLOWED_MEDIA_SUFFIXES = frozenset(
    {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aif", ".aiff", ".aac", ".opus", ".mp4", ".mov", ".m4v", ".webm"}
)

_token: str | None = None


def _load_token() -> str:
    global _token
    if _token is None:
        configured = os.environ.get(TOKEN_ENV, "")
        if len(configured) >= 32:
            _token = configured
        else:
            _token = secrets.token_urlsafe(32)
            print(
                f"[dawsons-sidecar] {TOKEN_ENV} not set (or too short); generated one for this run: {_token}",
                file=sys.stderr,
                flush=True,
            )
    return _token


def expected_token() -> str:
    return _load_token()


def reset_token_for_tests() -> None:
    global _token
    _token = None


async def require_token(request: Request) -> None:
    """FastAPI dependency applied to every route (see app/main.py)."""
    header = request.headers.get("authorization", "")
    scheme, _, supplied = header.partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(
        supplied.strip().encode(), expected_token().encode()
    ):
        raise HTTPException(status_code=401, detail="unauthorized", headers={"WWW-Authenticate": "Bearer"})


def allowed_roots() -> list[Path]:
    from app.config import WORK_DIR

    roots = [Path.home(), Path(tempfile.gettempdir()), Path("/tmp"), Path("/Volumes"), WORK_DIR]
    extra = os.environ.get(ALLOWED_ROOTS_ENV, "")
    roots += [Path(p) for p in extra.split(os.pathsep) if p.strip()]
    resolved = []
    for root in roots:
        try:
            resolved.append(root.resolve())
        except OSError:
            continue
    return resolved


def validate_input_file(raw: str) -> Path:
    """Returns the resolved path, or raises HTTP 400 with a short reason.

    Error messages never echo file contents; they only describe why the
    path was refused.
    """
    if not raw or "\x00" in raw:
        raise HTTPException(status_code=400, detail="file_path is empty or invalid")
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise HTTPException(status_code=400, detail="file_path must be absolute")
    try:
        resolved = path.resolve(strict=True)
    except (OSError, RuntimeError):
        raise HTTPException(status_code=400, detail=f"file not found: {raw}") from None
    if not resolved.is_file():
        raise HTTPException(status_code=400, detail="file_path is not a regular file")
    if resolved.suffix.lower() not in ALLOWED_MEDIA_SUFFIXES:
        raise HTTPException(status_code=400, detail="unsupported file type")
    if not any(resolved == root or root in resolved.parents for root in allowed_roots()):
        raise HTTPException(status_code=400, detail="file_path is outside the allowed folders")
    return resolved
