"""Shared test setup: every request to the sidecar needs the per-launch
bearer token (see app/security.py), so tests set a known token before the
app is imported and build their clients with `authed_client()`."""

import os
from pathlib import Path

TEST_TOKEN = "test-token-" + "x" * 40
os.environ["DAWSONS_SIDECAR_TOKEN"] = TEST_TOKEN
# The repo's own fixtures live outside home/tmp when the repo is checked out
# elsewhere (e.g. CI); allow them explicitly.
os.environ["DAWSONS_ALLOWED_ROOTS"] = str(Path(__file__).parent / "fixtures")


def authed_client():
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app, base_url="http://127.0.0.1", headers={"Authorization": f"Bearer {TEST_TOKEN}"})
