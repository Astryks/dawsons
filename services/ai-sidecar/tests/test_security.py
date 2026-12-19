"""The sidecar must refuse anyone but the desktop app (per-launch bearer
token, loopback Host only) and must only read audio/video files from
allowed folders, even for a caller holding the token."""

import os
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.security import validate_input_file
from tests.conftest import TEST_TOKEN, authed_client

ROUTES = [
    ("get", "/health", None),
    ("post", "/analyze", {"file_path": "/nonexistent.wav"}),
    ("get", "/analyze/x", None),
    ("post", "/classify", {"file_path": "/nonexistent.wav"}),
    ("post", "/pitch", {"file_path": "/nonexistent.wav"}),
    ("post", "/generate", {"prompt": "x"}),
    ("post", "/shutdown", None),
]


@pytest.mark.parametrize("method,path,body", ROUTES)
def test_every_route_rejects_requests_without_the_token(method, path, body):
    anon = TestClient(app, base_url="http://127.0.0.1")
    response = getattr(anon, method)(path, **({"json": body} if body else {}))
    assert response.status_code == 401


@pytest.mark.parametrize("header", ["Bearer wrong", f"Basic {TEST_TOKEN}", TEST_TOKEN, "Bearer ", ""])
def test_wrong_or_malformed_tokens_are_rejected(header):
    anon = TestClient(app, base_url="http://127.0.0.1", headers={"Authorization": header} if header else {})
    assert anon.get("/health").status_code == 401


def test_correct_token_is_accepted():
    assert authed_client().get("/health").status_code == 200


def test_foreign_host_header_is_rejected_even_with_the_token():
    # A DNS-rebinding page would arrive with its own hostname in Host.
    evil = TestClient(app, base_url="http://attacker.example", headers={"Authorization": f"Bearer {TEST_TOKEN}"})
    assert evil.get("/health").status_code == 400


def test_api_docs_and_schema_are_not_served():
    client = authed_client()
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def _reason(raw):
    with pytest.raises(HTTPException) as exc:
        validate_input_file(raw)
    assert exc.value.status_code == 400
    return exc.value.detail


def test_relative_paths_are_refused():
    assert "absolute" in _reason("song.wav")


def test_non_media_files_are_refused(tmp_path):
    secret = tmp_path / "id_rsa"
    secret.write_text("not really a key")
    assert "unsupported" in _reason(str(secret))


def test_symlink_disguised_as_audio_is_resolved_and_refused(tmp_path):
    target = tmp_path / "notes.txt"
    target.write_text("private")
    link = tmp_path / "song.wav"
    os.symlink(target, link)
    assert "unsupported" in _reason(str(link))


def test_directories_are_refused(tmp_path):
    d = tmp_path / "folder.wav"
    d.mkdir()
    assert "regular file" in _reason(str(d))


def test_media_outside_allowed_folders_is_refused():
    system_sound = Path("/System/Library/Sounds/Ping.aiff")
    if not system_sound.exists():
        pytest.skip("no system sound file on this OS")
    assert "outside" in _reason(str(system_sound))


def test_media_in_temp_folder_is_accepted(tmp_path):
    ok = tmp_path / "take.wav"
    ok.write_bytes(b"RIFF")
    assert validate_input_file(str(ok)) == ok.resolve()
