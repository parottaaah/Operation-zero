# OPERATION ZERO — PRD Conformance Audit

- **Audit date:** 2026-11-27
- **Base commit:** `f18a928` (`chore(deps): bump nginx in /frontend (#4)`)
- **PRD:** `operation_zero_product_requirements_document.md` (repo root)
- **Scope:** the 10 MVP acceptance criteria, the 16 core entities and the core API surface in PRD §6 and §9, checked against the backend, tests, frontend routes and CI.
- **This document is read-only evidence.** It does not change application code.
- **Last verified:** 2026-12-05 at `d3c2ba9` (backend deployment-context API). Backend, measured
  on this commit: `python -m pytest` on Python 3.12 → **125 passed, 1 skipped** (SQLite) and
  **126 passed, 0 skipped** with `OZ_TEST_DATABASE_URL` on PostgreSQL 16 plus a real Redis
  (`OZ_REQUIRE_REDIS_TESTS=1`); `ruff check app tests` and `ruff format --check app tests` pass;
  migrations upgrade, downgrade and re-upgrade cleanly on an empty PostgreSQL database and
  `alembic revision --autogenerate` reports an empty diff. Fill a database with `alembic upgrade
  head`. Frontend unchanged by this commit and re-verified as still building: `npm test` →
  **8 files, 83 tests passed**, `npm run build` passes. Routes: 7 of the 10 navigation views are
  real screens (Overview, Services, Logs, Alerts, Incidents, Integrations, Deployments), plus the
  service-detail and incident-detail routes and the two auth screens; **3 routes still render
  `PlannedPage`** (Security, Reports, Settings). The notification centre is still absent.
- **Single source of truth:** this document owns the current test count and screen status.
  `README.md` links here instead of repeating a number.

## How to read the statuses

| Status | Meaning |
| :--- | :--- |
| **PASS** | The stated requirement has a code path and at least one automated test, unless the evidence column explicitly says “code path; no direct test”. |
| **PARTIAL** | The backend code path and tests exist, but a stated part of the requirement is missing (usually the user-facing screen or a real-infrastructure test). |
| **MISSING** | No code path, or no test and no reachable path. |
| **POST-MVP** | Explicitly outside the MVP in the PRD; not counted as a gap. |

A PASS is never based on a README claim or a planned screen. Where a frontend screen is absent, the criterion is marked PARTIAL even if the API is complete.

## Summary

| Area | PASS | PARTIAL | MISSING | POST-MVP |
| :--- | :---: | :---: | :---: | :---: |
| 10 MVP acceptance criteria | 9 | 1 | 0 | 0 |
| 16 core entities | 16 | 0 | 0 | 0 |
| 18 core API endpoints | 18 | 0 | 0 | 0 |
| Frontend views | 10 | 0 | 3 | 1 |
| Gap register | 6 | 4 | 5 | 1 open decision |

**Overall:** the backend MVP is implemented and tested, and the control room now covers every
operational workflow except three views. Sign-in, register, overview, services, service detail with
health history, logs, alerts, the incident queue, the incident room, integrations and the
deployment-context table are real screens. **Three routes still render `PlannedPage`** (security,
reports, settings); the notification centre is also missing. The full suite runs on SQLite and
PostgreSQL in CI. Remaining gaps are those screens, the workspace-level-only deployment context,
reproducibility, container smoke and the follow-ups below.

---

## 1. MVP acceptance criteria

Source: PRD §6 “Definition of done”. Each criterion below is the exact wording from the PRD.

| # | Criterion | Status | Code evidence | Test evidence | Gap / notes |
| :---: | :--- | :---: | :--- | :--- | :--- |
| 1 | Workspace/RBAC creation | **PASS** | `backend/app/api/v1/auth.py:61`; `backend/app/api/v1/workspaces.py:70,217,275`; `backend/app/core/permissions.py:15,46` | `backend/tests/test_auth.py:8`; `backend/tests/test_tenancy_rbac.py:49,61,72,88,139` | Member-management UI is missing; tracked as G5. |
| 2 | Service registration & pass/fail health checks | **PASS** | `backend/app/api/v1/services.py:72`; `backend/app/services/healthcheck.py:23,40`; `frontend/src/pages/ServiceDetailPage.tsx` | `backend/tests/test_services.py:23,99,143`; `frontend/src/pages/ServiceDetailPage.test.tsx` | Service detail and health history shipped; G6 closed. |
| 3 | Authenticated structured log ingestion rejecting invalid/unauthorized payloads | **PASS** | `backend/app/api/v1/logs.py:46`; `backend/app/services/redaction.py:134` | `backend/tests/test_logs.py:18,51,62,103,124,142` | Log explorer UI is missing; tracked as G3. |
| 4 | Alert rule firing on threshold breach | **PASS** | `backend/app/api/v1/alerts.py:105`; `backend/app/services/alerts.py:60,134` | `backend/tests/test_alerts.py:82,99,109,199,260` | Alerts UI is missing; tracked as G4. |
| 5 | Alert-to-incident conversion with ownership and status updates | **PASS** | `backend/app/api/v1/alerts.py:335`; `backend/app/services/incidents.py:63,127,193` | `backend/tests/test_alerts.py:171`; `backend/tests/test_incidents.py:31,80` | Incident UI is missing; tracked as G1. |
| 6 | Full incident timeline & linked evidence | **PASS** | `backend/app/services/incidents.py:36,258`; `backend/app/api/v1/incidents.py:310,330` | `backend/tests/test_incidents.py:19,31,93,107,145` | Backend timeline/evidence is complete and tested; the incident room UI (timeline, evidence, AI panel) shipped in #38. **G1.** |
| 7 | Verified GitHub webhooks visible as context | **PASS** | `backend/app/services/github.py:234,263,306`; `backend/app/api/v1/webhooks.py:32`; `backend/app/api/v1/integrations.py:171`; `frontend/src/pages/IntegrationsPage.tsx`, `frontend/src/pages/DeploymentsPage.tsx` | `backend/tests/test_integrations.py:125,152,186,261,318`; `frontend/src/pages/IntegrationsPage.test.tsx`, `frontend/src/pages/DeploymentsPage.test.tsx` | Signature, workspace-scoped delivery/body dedupe, fan-out and storage are tested, and the context is now visible: integrations (scopes, status, test, revoke) and the deployment-event table with repository/event-type filters. The API now links a service to a repository and filters both deployment reads by `service_id`, but the screen still shows the workspace-level window and there is no incident-side deployment read. **G2 is PARTIAL** for that remaining UI work. |
| 8 | Evidence-cited AI summary clearly separating hypotheses | **PASS** | `backend/app/services/ai/orchestrator.py:43,50,112`; `backend/app/services/ai/evidence.py:34`; `backend/app/services/ai/prompts.py:93` | `backend/tests/test_ai.py:36,71,103,130,152,179,197,211` | 4-part output, citation dropping and injection handling are tested; the incident AI panel with accepted/edited/rejected feedback shipped in #38. **G1.** |
| 9 | Strict cross-workspace isolation | **PASS** | Tenant filters in `backend/app/api/deps.py` and the query layer; `backend/app/core/permissions.py` | `backend/tests/test_tenancy_rbac.py:8,29,72`; `backend/tests/test_incidents.py:241`; `backend/tests/test_ai.py:211` | Server-side 404 isolation and RBAC are tested. No cross-tenant UI path exists. |
| 10 | Audit logging of sensitive actions | **PASS** | `backend/app/services/audit.py:15`; calls from incident, integration, AI and workspace services | `backend/tests/test_incidents.py:26,198`; `backend/tests/test_integrations.py:103`; `backend/tests/test_tenancy_rbac.py:72`; `backend/tests/test_ai.py:67` | Audit query UI is missing; tracked as G5. |

---

## 2. Core entities (16)

Source: PRD §9 “Initial Data Model (16 core entities)”.

| # | Entity | Status | Model | Test evidence |
| :---: | :--- | :---: | :--- | :--- |
| 1 | `User` | **PASS** | `backend/app/models/identity.py:33` (`users`) | `backend/tests/test_auth.py` |
| 2 | `Workspace` | **PASS** | `backend/app/models/identity.py:51` (`workspaces`) | `backend/tests/test_auth.py`, `backend/tests/test_tenancy_rbac.py` |
| 3 | `Membership` | **PASS** | `backend/app/models/identity.py:70` (`memberships`) | `backend/tests/test_tenancy_rbac.py` |
| 4 | `Service` | **PASS** | `backend/app/models/service.py:48` (`services`) | `backend/tests/test_services.py` |
| 5 | `HealthCheck` | **PASS** | `backend/app/models/service.py:83` (`health_checks`) | `backend/tests/test_services.py` |
| 6 | `HealthCheckResult` | **PASS** | `backend/app/models/service.py:107` (`health_check_results`) | `backend/tests/test_services.py:99`, `backend/tests/test_worker.py` |
| 7 | `LogEvent` | **PASS** | `backend/app/models/telemetry.py:33` (`log_events`) | `backend/tests/test_logs.py` |
| 8 | `AlertRule` | **PASS** | `backend/app/models/alerting.py:58` (`alert_rules`) | `backend/tests/test_alerts.py` |
| 9 | `Alert` | **PASS** | `backend/app/models/alerting.py:88` (`alerts`) | `backend/tests/test_alerts.py` |
| 10 | `Incident` | **PASS** | `backend/app/models/incident.py:73` (`incidents`) | `backend/tests/test_incidents.py` |
| 11 | `IncidentEvent` | **PASS** | `backend/app/models/incident.py:110` (`incident_events`) | `backend/tests/test_incidents.py` |
| 12 | `EvidenceLink` | **PASS** | `backend/app/models/incident.py:134` (`evidence_links`) | `backend/tests/test_incidents.py:107,145` |
| 13 | `Integration` | **PASS** | `backend/app/models/integration.py:44` (`integrations`) | `backend/tests/test_integrations.py` |
| 14 | `WebhookEvent` | **PASS** | `backend/app/models/integration.py:79` (`webhook_events`) | `backend/tests/test_integrations.py:152,186,261` |
| 15 | `AuditEvent` | **PASS** | `backend/app/models/audit.py:15` (`audit_events`) | `backend/tests/test_incidents.py:26,198`, `backend/tests/test_integrations.py:103`, `backend/tests/test_tenancy_rbac.py:72` |
| 16 | `AIAnalysis` | **PASS** | `backend/app/models/ai.py:27` (`ai_analyses`) | `backend/tests/test_ai.py` |

Supporting tables outside the PRD’s 16: `Notification` (`backend/app/models/platform.py:31`), `IdempotencyKey` (`:56`), `Report` (`:72`). These are implementation support, not missing entities.

---

## 3. Core API endpoints

Source: PRD §9 “Core API surface”. The implemented API is workspace-scoped (`/api/v1/workspaces/{workspace_id}/...`), which is an accepted implementation detail for tenant isolation. `POST /ingest/logs` and `POST /webhooks/github` are global and authenticated by ingestion key/signature respectively.

| # | PRD endpoint | Implemented path | Status | Handler | Test evidence |
| :---: | :--- | :--- | :---: | :--- | :--- |
| 1 | `POST /workspaces` | `/api/v1/workspaces` | **PASS** | `backend/app/api/v1/workspaces.py:70` | Direct test `backend/tests/test_tenancy_rbac.py:139`; also exercised indirectly by `backend/tests/test_auth.py:8` |
| 2 | `GET /workspaces/{id}` | `/api/v1/workspaces/{workspace_id}` | **PASS** | `backend/app/api/v1/workspaces.py:121` | Direct tests `backend/tests/test_tenancy_rbac.py:101,109` |
| 3 | `POST /services` | `/api/v1/workspaces/{workspace_id}/services` | **PASS** | `backend/app/api/v1/services.py:72` | `backend/tests/test_services.py:23` |
| 4 | `GET /services` | `/api/v1/workspaces/{workspace_id}/services` | **PASS** | `backend/app/api/v1/services.py:143` | `backend/tests/test_services.py:23` |
| 5 | `GET /services/{id}/health` | `/api/v1/workspaces/{workspace_id}/services/{service_id}/health` | **PASS** | `backend/app/api/v1/services.py:376` | `backend/tests/test_services.py:99` |
| 6 | `POST /ingest/logs` | `/api/v1/ingest/logs` | **PASS** | `backend/app/api/v1/logs.py:46` | `backend/tests/test_logs.py:18,51` |
| 7 | `GET /logs` | `/api/v1/workspaces/{workspace_id}/logs` | **PASS** | `backend/app/api/v1/logs.py:150` | `backend/tests/test_logs.py:18,158` |
| 8 | `POST /alert-rules` | `/api/v1/workspaces/{workspace_id}/alert-rules` | **PASS** | `backend/app/api/v1/alerts.py:105` | `backend/tests/test_alerts.py:82,109` |
| 9 | `GET /alerts` | `/api/v1/workspaces/{workspace_id}/alerts` | **PASS** | `backend/app/api/v1/alerts.py:218` | `backend/tests/test_alerts.py:109` |
| 10 | `POST /alerts/{id}/acknowledge` | `/api/v1/workspaces/{workspace_id}/alerts/{alert_id}/acknowledge` | **PASS** | `backend/app/api/v1/alerts.py:252` | `backend/tests/test_alerts.py:143` |
| 11 | `POST /incidents` | `/api/v1/workspaces/{workspace_id}/incidents` | **PASS** | `backend/app/api/v1/incidents.py:148` | `backend/tests/test_incidents.py:19` |
| 12 | `GET /incidents/{id}` | `/api/v1/workspaces/{workspace_id}/incidents/{incident_id}` | **PASS** | `backend/app/api/v1/incidents.py:223` | `backend/tests/test_incidents.py:31` |
| 13 | `PATCH /incidents/{id}` | `/api/v1/workspaces/{workspace_id}/incidents/{incident_id}` | **PASS** | `backend/app/api/v1/incidents.py:232` | `backend/tests/test_incidents.py:31,249` |
| 14 | `POST /incidents/{id}/evidence` | `/api/v1/workspaces/{workspace_id}/incidents/{incident_id}/evidence` | **PASS** | `backend/app/api/v1/incidents.py:330` | `backend/tests/test_incidents.py:107` |
| 15 | `POST /incidents/{id}/ai-analysis` | `/api/v1/workspaces/{workspace_id}/incidents/{incident_id}/ai-analysis` | **PASS** | `backend/app/api/v1/incidents.py:372` | `backend/tests/test_ai.py:36` |
| 16 | `POST /integrations/github/connect` | `/api/v1/workspaces/{workspace_id}/integrations/github/connect` | **PASS** | `backend/app/api/v1/integrations.py:57` | `backend/tests/test_integrations.py:66` |
| 17 | `POST /webhooks/github` | `/api/v1/webhooks/github` | **PASS** | `backend/app/api/v1/webhooks.py:29` | `backend/tests/test_integrations.py:125,152` |
| 18 | `GET /audit-events` | `/api/v1/workspaces/{workspace_id}/audit-events` | **PASS** | `backend/app/api/v1/audit.py:20` | `backend/tests/test_tenancy_rbac.py:72`, `backend/tests/test_incidents.py:26` |

Additional platform endpoints: `GET /healthz`, `GET /readyz`, `GET /metrics`, `GET /api/v1/meta` (`backend/app/api/v1/health.py:27,32,67,87`).

---

## 4. Frontend surface

Source: PRD §6 UX key screens and the 10-view navigation. The frontend is React 19.3 +
TypeScript 7.0 (strict) + Vite 8.4 with hand-written CSS. Line numbers are from `eb83aa3`; the
service detail row was added at `ea78796`, where the route lines below shifted by one. The route
path in `App.tsx` is the authority where a line reference is stale.

| View | Status | Evidence | Gap |
| :--- | :---: | :--- | :--- |
| Login | **PASS** | `frontend/src/pages/LoginPage.tsx`; `frontend/src/App.tsx:66` | — |
| Register | **PASS** | `frontend/src/pages/RegisterPage.tsx`; `frontend/src/App.tsx:67` | — |
| Overview | **PASS** | `frontend/src/pages/OverviewPage.tsx`; `frontend/src/App.tsx:78` | — |
| Services list/create | **PASS** | `frontend/src/pages/ServicesPage.tsx`; `frontend/src/App.tsx:79` | — |
| Service detail / health history | **PASS** | `frontend/src/pages/ServiceDetailPage.tsx`; route `services/:serviceId` in `frontend/src/App.tsx`; row link in `frontend/src/pages/ServicesPage.tsx` | — |
| Logs | **PASS** | `frontend/src/pages/LogsPage.tsx`, `frontend/src/hooks/useCursorPage.ts`; `frontend/src/App.tsx:80` | — |
| Alerts | **PASS** | `frontend/src/pages/AlertsPage.tsx`; `frontend/src/App.tsx:81` | — |
| Notification centre | **MISSING** | No route; endpoint `GET /api/v1/workspaces/{id}/notifications` exists | **G4** |
| Incidents list / detail | **PASS** | `frontend/src/pages/IncidentsPage.tsx`, `frontend/src/pages/IncidentDetailPage.tsx`; `frontend/src/App.tsx:82-83` | — |
| Deployments | **PASS** | `frontend/src/pages/DeploymentsPage.tsx`; route `deployments` in `frontend/src/App.tsx`; feeds on `GET /workspaces/{id}/deployments` | The screen still shows an unfiltered newest-50 window: `GET /deployments` has no cursor, and the `service_id` filter is not wired into the UI yet. No incident-side deployment read exists. |
| Integrations | **PASS** | `frontend/src/pages/IntegrationsPage.tsx`; route `integrations` in `frontend/src/App.tsx`; uses `GET/POST/DELETE /workspaces/{id}/integrations…` and `GET …/github/webhook-config` | `last_tested_at` is now returned by the API but the screen does not show it yet; no token-expiry field exists. Connect cannot be completed without GitHub credentials on the deployment |
| Reports | **MISSING** | `frontend/src/App.tsx:87` renders `PlannedPage` | **G5** |
| Settings / Audit / members | **MISSING** | `frontend/src/App.tsx:88` renders `PlannedPage` | **G5** |
| Security | **POST-MVP** | `frontend/src/App.tsx:85` renders `PlannedPage`; PRD §6 marks Security as post-MVP / limited pilot | Not counted as an MVP gap |

---

## 5. Gap register

Each gap has a GitHub issue. The UI gaps are PARTIAL in the audit because the backend and tests exist; the missing part is the user-facing screen. The follow-up gaps are the items requested in addition to the audit.

| Gap | Status | Description | Issue |
| :---: | :---: | :--- | :--- |
| **G1** | PASS | Incident queue/detail UI: timeline, evidence, 7 states, owner/status, AI panel and feedback. Shipped in #38; see §4. | [#11](https://github.com/parottaaah/Operation-zero/issues/11) |
| **G2** | PARTIAL | UI shipped: granted scopes, connection test, revoke with an in-page confirm, deployment-event table with repository/event-type filters. The API now also links a service to a repository, accepts `service_id` on both deployment reads, filters `deployment-events` with a filter-bound cursor, and returns a typed `IntegrationConfigOut` plus `last_tested_at` — but the screen does not use the service filter or `last_tested_at` yet, and no incident-side deployment read exists. | [#12](https://github.com/parottaaah/Operation-zero/issues/12) |
| **G3** | PASS | Log explorer UI: filters, cursor pagination, event detail. Shipped in #35; see §4. | [#13](https://github.com/parottaaah/Operation-zero/issues/13) |
| **G4** | PARTIAL | Alerts queue/rules and notification centre UI | [#14](https://github.com/parottaaah/Operation-zero/issues/14) |
| **G5** | PARTIAL | Reports, audit search and settings/member-management UI | [#15](https://github.com/parottaaah/Operation-zero/issues/15) |
| **G6** | PASS | Service detail and health-history UI: header, availability/p95 window, health-result table, service-filtered alerts and incidents, RBAC-gated run/enable actions. Shipped; see §4. | [#16](https://github.com/parottaaah/Operation-zero/issues/16) |
| **G7** | PASS | Full suite runs on PostgreSQL in CI via `OZ_TEST_DATABASE_URL`; SQLite remains the fast default. Resolved in M1-2. | [#17](https://github.com/parottaaah/Operation-zero/issues/17) |
| **G8** | PASS | Real Redis login rate-limit integration test; PDF generation was already covered by `backend/tests/test_incidents.py:161`. Resolved in M1-2. | [#18](https://github.com/parottaaah/Operation-zero/issues/18) |
| **G9** | MISSING | Pin or lock backend Python dependencies for reproducible builds | [#19](https://github.com/parottaaah/Operation-zero/issues/19) |
| **G10** | MISSING | Pin GitHub Actions to commit SHAs | [#20](https://github.com/parottaaah/Operation-zero/issues/20) |
| **G11** | PASS | `frontend/Dockerfile` uses `npm ci`. Resolved in #42. | [#21](https://github.com/parottaaah/Operation-zero/issues/21) |
| **G12** | MISSING | Container start + health-check smoke test in CI (Docker Compose) | [#22](https://github.com/parottaaah/Operation-zero/issues/22) |
| **G13** | PARTIAL | Remaining MEDIUM/LOW Trivy findings: pip 25.0.1, passwd/login.defs, xz-libs, libxpm | [#23](https://github.com/parottaaah/Operation-zero/issues/23) |
| **G14** | MISSING | Frontend unit/smoke tests after the Vite 8 / React Router 7 upgrade | [#24](https://github.com/parottaaah/Operation-zero/issues/24) |
| **G15** | MISSING | Document in `AGENTS.md` that only the owner and Pi commit to branches | [#25](https://github.com/parottaaah/Operation-zero/issues/25) |
| **G16** | OPEN | Decide on Node 26 (Dependabot PR #3) after the frontend smoke test | [#26](https://github.com/parottaaah/Operation-zero/issues/26) |

---

## 5a. Post-audit coverage update (work package 4)

The following audit notes were completed in `test/backend-security-coverage`:

| Area | Updated evidence |
| :--- | :--- |
| Token encryption | `backend/app/services/github.py:165,182` encrypts before persistence; `backend/app/models/integration.py:65-66` stores `secret_encrypted`; `backend/tests/test_integrations.py:227` asserts the stored value is not the plaintext, decrypts back to it, and the API never returns it. `backend/tests/test_integrations.py:246` asserts production/staging reject an empty `OZ_ENCRYPTION_KEY`. |
| Webhook replay | `WebhookEvent` dedupe is workspace-scoped: unique `(workspace_id, provider, delivery_id)` and unique `(workspace_id, provider, body_sha256)` (`backend/app/models/integration.py:80-93`; migration `2d7e7c869f2d`). `backend/app/api/v1/webhooks.py:32-154` fans a signed delivery out to every connected workspace and rejects a new delivery ID carrying the same body within that workspace. `backend/tests/test_integrations.py:261` covers two workspaces sharing a repository (both receive the event, replay is duplicate, a new event reaches both); `:318` covers same delivery ID, new delivery ID with the same body, and a genuinely new event. No timestamp window is added: GitHub redeliveries carry the original payload. |
| `POST /workspaces` | Direct test added at `backend/tests/test_tenancy_rbac.py:139`. |
| `GET /workspaces/{id}` | Corrected: it was already directly tested at `backend/tests/test_tenancy_rbac.py:101,109`. The earlier “no direct test” note was wrong. |
| Worker retries + dead-letter | Health checks and alert rules retry per job with bounded attempts and exponential delay (`backend/app/workers/runner.py`; settings `worker_max_attempts`, `worker_retry_base_seconds`, `worker_retry_max_seconds`). Exhausted jobs persist to `worker_dead_letters` (`backend/app/models/platform.py`; migration `5ccac1b7640c`). Tests: `backend/tests/test_worker.py:test_health_check_retries_then_dead_letters`, `test_health_check_retry_succeeds_before_dead_letter`, `test_alert_rule_retries_then_dead_letters`. |
| Cursor pagination | `backend/tests/test_cursor_pagination.py` traverses services, logs, alerts, audit-events and deployment-events with more rows than the page limit, follows `next_cursor`, asserts no duplicates or gaps, asserts the last page has no cursor, and asserts malformed cursors return a 4xx (never 500). |
| OpenAPI path/method coverage | `backend/tests/test_auth.py::test_openapi_contract_contains_mvp_surface` asserts every core PRD path and method against the real `/openapi.json`. Request/response schema, status-code and auth contract coverage remains tracked by #30. |
| PostgreSQL test base | `backend/tests/conftest.py` reads `OZ_TEST_DATABASE_URL`; when set, every test creates and drops the schema on that PostgreSQL database. CI creates `operation_zero_test` and runs the full suite on SQLite and PostgreSQL. Resolves #17. |
| Redis rate-limit integration | `backend/tests/test_integration_redis.py` (marked `integration`) exhausts the login limit through real Redis and asserts `429 rate_limited`. It skips locally when `OZ_REDIS_URL` is absent; CI sets `OZ_REQUIRE_REDIS_TESTS=1` so a missing Redis service fails instead of skipping. Resolves #18. |

Additional follow-ups opened after this audit:

| Topic | Issue |
| :--- | :--- |
| Per-job worker retries + dead-letter table | [#28](https://github.com/parottaaah/Operation-zero/issues/28) — resolved in this PR |
| Cursor pagination for notifications, incident reports and AI analyses | [#29](https://github.com/parottaaah/Operation-zero/issues/29) |
| OpenAPI schema snapshot / contract tests | [#30](https://github.com/parottaaah/Operation-zero/issues/30) |
| MultiFernet rotation for GitHub token encryption | [#31](https://github.com/parottaaah/Operation-zero/issues/31) |

---

## 5b. UI completion update (post-#38)

Verified 2026-12-05 at `302bb8b` (integrations and deployments), on top of `ea78796` (service
detail) and `eb83aa3` (incident room).

| Area | Status | Evidence |
| :--- | :---: | :--- |
| Log explorer | **PASS** | `frontend/src/pages/LogsPage.tsx`, `frontend/src/hooks/useCursorPage.ts`; shipped in #35 |
| Alert queue + rule editor | **PASS** | `frontend/src/pages/AlertsPage.tsx`; shipped in #36 |
| Incident queue + incident room | **PASS** | `frontend/src/pages/IncidentsPage.tsx`, `frontend/src/pages/IncidentDetailPage.tsx`; shipped in #38 |
| Notification centre | **MISSING** | Endpoint exists; no route or screen |
| Service detail / health history | **PASS** | `frontend/src/pages/ServiceDetailPage.tsx`; route `services/:serviceId`; feeds on `GET /services/{id}/health`, `/alerts?service_id=`, `/incidents?service_id=` |
| Deployments | **PASS** | `frontend/src/pages/DeploymentsPage.tsx`; newest-50 window, repository + event-type filters in the URL |
| Integrations | **PASS** | `frontend/src/pages/IntegrationsPage.tsx`; connect/test/revoke gated by `INTEGRATIONS_WRITE`, webhook contract card |
| Security, Reports, Settings | **MISSING** | `frontend/src/App.tsx` renders `PlannedPage` |

Frontend build at `302bb8b`: `npm run build` passes with the stack in `frontend/package.json`
(TypeScript 7.0, Vite 8.4, React 19.3, React Router 7.18). Frontend unit tests exist since #48:
`npm test` runs Vitest + Testing Library over **8 files / 83 tests**. CI was green on `main` for
`CI` and `CodeQL` at `e3c9492` (the #50 squash); this branch's own run is reported on its PR.

**Remaining screens:** 3 planned views (security, reports, settings), plus the notification
centre.

---

## 6. What is already verified

- **125 passed, 1 skipped** (`cd backend && python -m pytest`, Python 3.12, 2026-12-05 at `d3c2ba9`), and **126 passed, 0 skipped** against PostgreSQL plus a real Redis; CI runs the full suite on both SQLite and PostgreSQL. The Redis integration test skips locally without `OZ_REDIS_URL`.
- **Ruff lint and format pass** on `app` and `tests`.
- **Frontend production build passes** (`npm ci && npm run build`) with Vite 8 / React Router 7.
- **CI on `main` is green** for the `CI` and `CodeQL` workflows at `eb83aa3`.
- **Trivy CRITICAL/HIGH gate:** the merged image scans report 0 open CRITICAL/HIGH. Remaining findings are MEDIUM/LOW/UNKNOWN (G13).
- **Token encryption and workspace-scoped webhook body replay/fan-out** now have direct tests (see §5a).
- **Worker per-job retries and dead-letter persistence** now have direct tests (see §5a and issue #28).
- **Cursor pagination and OpenAPI path/method coverage** now have direct tests (see §5a).
- **PostgreSQL full-suite and real Redis rate-limit tests** now run in CI (see §5a).

## 7. What this audit does not claim

- No SOC 2, ISO 27001 or GDPR compliance is claimed. The PRD explicitly requires policies, evidence, operational processes and independent assessment for those.
- No MVP acceptance criterion is marked PASS merely because a route exists. Where the PRD requires a user-visible surface, the missing screen is recorded as PARTIAL/MISSING.
- Post-MVP items (OpenTelemetry traces/metrics, Slack/Jira, Trivy/Semgrep ingestion, on-call schedules, multi-region, self-hosted retention controls, approval-gated runbooks) are out of scope.
- No PRD open question in section 12 is decided by this audit.

## 8. Reproduce

```bash
cd backend
ruff check app tests
ruff format --check app tests
python -m pytest

cd ../frontend
npm ci
npm run build

gh run list --branch main --limit 3
```

By default the suite uses in-memory SQLite. To run it against PostgreSQL:

```bash
createdb -h localhost -U oz operation_zero_test   # once
OZ_TEST_DATABASE_URL=postgresql+psycopg://oz:oz@localhost:5432/operation_zero_test \
  python -m pytest
```

To run the Redis integration test:

```bash
OZ_REDIS_URL=redis://localhost:6379/0 OZ_REQUIRE_REDIS_TESTS=1 \
  python -m pytest tests/test_integration_redis.py
```

CI sets both and runs the full suite on SQLite and PostgreSQL. The Redis test skips locally when `OZ_REDIS_URL` is unset and fails in CI when Redis is required but absent.
