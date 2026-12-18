# Dawsons AI Sidecar

Local FastAPI service that runs the analysis pipeline (stem separation,
tempo/key/chord/section detection). Normally spawned and supervised
automatically by the desktop app's Rust backend — see
`apps/desktop/src-tauri/src/sidecar/`. Stateless with respect to long-term
storage: it returns analysis results per job, and the desktop app's Rust
backend owns persisting them into the canonical Scene Graph.

## Running standalone (for sidecar development)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export DAWSONS_SIDECAR_TOKEN=$(python3 -c "import secrets; print(secrets.token_hex(32))")
uvicorn app.main:app --reload --host 127.0.0.1 --port 8420
```

Then `curl -H "Authorization: Bearer $DAWSONS_SIDECAR_TOKEN" http://127.0.0.1:8420/health`
should return `{"status": "ok", ...}`.

## Security

- **Every route needs a bearer token.** The desktop app generates a fresh
  random token each time it launches the sidecar and passes it in
  `DAWSONS_SIDECAR_TOKEN`; requests without `Authorization: Bearer <token>`
  get 401 (constant-time compare). Without the variable, the sidecar makes
  up its own token and prints it to stderr, so it is never open.
- **Loopback only**: binds 127.0.0.1, and rejects requests whose `Host`
  is not `127.0.0.1`/`localhost` (blocks DNS-rebinding web pages).
- **File inputs** (`/analyze`, `/classify`, `/pitch`) must be existing
  audio/video files under the home folder, the temp folder, `/Volumes`
  or the work dir (symlinks resolved). Extra roots:
  `DAWSONS_ALLOWED_ROOTS` (path-separator list).
- No `/docs`, `/redoc` or `/openapi.json`. See `app/security.py`.

## Endpoints (see docs/ARCHITECTURE.md for the full contract)

- `GET /health` — liveness + readiness, polled by Rust on startup
- `POST /analyze` — starts an analysis job, returns `{"job_id": ...}`
- `GET /analyze/{job_id}` — job status; on completion, a Scene-Graph-shaped
  JSON fragment
- `POST /shutdown` — graceful shutdown, called by Rust on app quit

## Model weights

Never committed to this repo. Run `../../scripts/download_models.sh` (or
`python models/download_weights.py` directly) to fetch pretrained weights
into a local cache directory per `models/manifest.json`.
