# OPERATION ZERO

Unified engineering operations and incident intelligence: service health, structured logs,
alerts, incidents, deployment context and evidence-grounded AI investigation in one workspace.

The product direction lives in
[`operation_zero_product_requirements_document.md`](./operation_zero_product_requirements_document.md).
This README covers only how to run and verify what is in the repository today.

## Where the build actually is

| Area | State |
| :--- | :--- |
| Backend API (FastAPI + SQLAlchemy 2, Alembic) | Implemented — test count and status live in [`docs/PRD_CONFORMANCE.md`](docs/PRD_CONFORMANCE.md) |
| Auth, workspaces, RBAC, audit trail | Implemented |
| Service registry, health checks, health history | Implemented |
| Log ingestion + redaction + bounded search | Implemented |
| Alert rules, deduplication, notifications (in-app) | Implemented |
| Incident lifecycle, timeline, evidence links, reports (MD/PDF) | Implemented |
| AI investigation with citation integrity checks | Implemented (`local-deterministic` by default) |
| Background workers (health checks, alert evaluation) | Implemented |
| Frontend: sign-in, register, overview, services + service detail, log explorer, alerts, incidents | Implemented |
| Frontend: integrations (GitHub connect/test/revoke) and deployments (filterable event context) | Implemented |
| Frontend: security, reports, settings | **Not built yet** — routes render an explicit "not built" screen that lists the endpoints already available |
| GitHub OAuth / webhooks | Backend implemented, UI not built |

Nothing in the UI is mocked: screens that do not exist say so rather than showing placeholder
numbers.

## Stack

- **Backend** — Python 3.12 in the image (`requires-python >=3.11`), FastAPI 0.165+, SQLAlchemy 2.1+,
  Alembic, Postgres (SQLite for local dev/tests), Redis (optional in-process fallback), PyJWT,
  `hashlib.scrypt`, `cryptography.Fernet`, ReportLab.
- **Frontend** — React 19.3, React Router 7.18, Vite 8.4, TypeScript 7.0 (strict), hand-written CSS.
- **Ops** — Docker Compose (Postgres, Redis, api, worker, nginx-served frontend) and Makefile targets.
  Images: `python:3.12-slim-trixie` for the API/worker, `node:20-alpine` to build the frontend, served
  by `nginx:1.31-alpine3.23`.
- **API surface** — 51 OpenAPI paths / 65 operations. Health and metrics endpoints are top-level
  (`/healthz`, `/readyz`, `/metrics`); everything else is under `/api/v1`.

## Quick start (Docker)

```bash
cp .env.example .env          # then replace OZ_JWT_SECRET and OZ_ENCRYPTION_KEY
make up                       # docker compose up --build
```

- UI: <http://localhost:5173>
- API: <http://localhost:8000> (`/healthz`, `/api/v1/...`, OpenAPI at `/docs`)

Migrations run automatically in the `api` container before uvicorn starts.

## Quick start (local)

```bash
cd backend
python -m venv .venv && source .venv/bin/activate    # Windows: .venv\Scripts\activate
pip install -r requirements.txt -r requirements-dev.txt
cp ../.env.example ../.env
python -m alembic upgrade head
python -m app.scripts.seed_demo
uvicorn app.main:app --reload --port 8000
```

In a second terminal:

```bash
cd frontend
npm install
npm run dev                   # http://localhost:5173, proxies /api to :8000
```

Optional background workers (health checks and alert evaluation):

```bash
cd backend && python -m app.workers.runner
```

## Demo data

`python -m app.scripts.seed_demo` creates one workspace (`demo-engineering`) with four services,
two hours of health-check history, thirteen redacted log events, three alert rules, two fired
alerts, three incidents (investigating, monitoring, resolved), eight evidence links, one
completed AI analysis and two verified deployment deliveries.

All accounts use the password `DemoZero-2026!`:

| Account | Role |
| :--- | :--- |
| `owner@demo.operation-zero.dev` | owner |
| `engineer@demo.operation-zero.dev` | engineer |
| `analyst@demo.operation-zero.dev` | security_analyst |
| `viewer@demo.operation-zero.dev` | viewer |

The script is idempotent and refuses to run when `OZ_ENV` is production or staging.

```bash
python -m app.scripts.seed_demo --force   # wipe the demo workspace and reseed
```

Service ingestion keys are printed once on creation (only the SHA-256 hash is stored). Health
checks are seeded **disabled** so the demo snapshot stays deterministic; enable one in the UI once
it points at a reachable endpoint.

## Verify

```bash
cd backend && python -m pytest             # Redis integration test skips without OZ_REDIS_URL
cd backend && ruff check app tests && ruff format --check app tests
cd frontend && npm ci && npm run build     # tsc --noEmit + vite build
```

Run the suite against PostgreSQL (CI does this on every PR):

```bash
createdb -h localhost -U oz operation_zero_test   # once
OZ_TEST_DATABASE_URL=postgresql+psycopg://oz:oz@localhost:5432/operation_zero_test \
  python -m pytest
```

Run the Redis rate-limit integration test:

```bash
OZ_REDIS_URL=redis://localhost:6379/0 OZ_REQUIRE_REDIS_TESTS=1 \
  python -m pytest tests/test_integration_redis.py
```

## Repository layout

```
backend/
  app/
    api/v1/       routers: auth, workspaces, services, logs, alerts, incidents, integrations, webhooks, audit
    core/         config, db, security, permissions, errors, rate limiting, observability, pagination
    models/       SQLAlchemy models (identity, service, telemetry, alerting, incident, integration, ai, audit)
    schemas/      Pydantic request/response contracts
    services/     domain logic: incidents, alerts, healthcheck, redaction, ssrf, reports, ai/, audit
    scripts/      seed_demo
    workers/      background runner
  alembic/        migrations
  tests/          API, tenancy/RBAC, worker, AI, pagination, Redis integration, seed tests
frontend/
  src/
    pages/        Login, Register, Overview, Services, ServiceDetail, Logs, Alerts, Incidents,
                  IncidentDetail, Integrations, Deployments (+ Planned screen)
    components/   Layout, Toasts, UI primitives
    auth/         AuthContext (token + workspace selection)
    hooks/        useAsync, useCursorPage (keyset pagination), useToasts
    lib/          api client, types, formatters
```

## Security and privacy notes

- Tenant scoping is enforced in the query layer; RBAC is checked per route via `Permission`.
- Secrets, credentials and personal data are redacted **before** persistence; every log event stores
  its redaction count and the field paths that were masked.
- Health checks go through an SSRF guard (scheme/host/IP validation, redirect limits, optional
  private-network allowlist).
- AI output is advisory and read-only. Facts must carry citations from the stored evidence pack;
  uncited facts are dropped and counted, and hypotheses are labelled unvalidated.
- Integration secrets are encrypted at rest with a dedicated key; `.env` is gitignored and
  `.env.example` ships explicit `CHANGE_ME` guidance.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request (any base branch) and on pushes to `main`:

- Backend (ruff + pytest, SQLite + PostgreSQL + Redis)
- Frontend (tsc + build)
- Security scans (gitleaks, pip-audit, npm audit)
- Docker build + Trivy for both images

`.github/workflows/codeql.yml` runs CodeQL on pushes to `main`, on pull requests whose base is
`main`, and weekly.

## Known gaps

1. The three screens listed as "not built" above.
2. No per-incident deployment link: incidents can hold a webhook event as evidence, but there is no
   reverse "deployments for this incident" read. A service *can* now be linked to a GitHub
   repository (`services.repository_full_name`) and both deployment reads accept `service_id`, so
   the API resolves per-service context; the deployments screen does not offer that filter yet.
3. `GET /deployments` has no cursor (the deployments screen shows a fixed newest-50 window and says
   so). The cursor-paginated `GET /deployment-events` accepts `repository`, `event_type` and
   `service_id`, and its cursor is bound to the filter set that minted it.
4. No notification centre UI (endpoint `GET /workspaces/{id}/notifications` exists).
5. The `CI` workflow runs on every pull request, but CodeQL still filters pull requests to `main`.
