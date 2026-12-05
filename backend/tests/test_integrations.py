"""GitHub integration: OAuth connect, webhook verification and deployment context."""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid

import pytest

from app.core.config import Settings, settings
from app.core.security import decrypt_secret
from app.models.integration import Integration, WebhookEvent, WebhookStatus

WEBHOOK_SECRET = "test-webhook-secret"


@pytest.fixture()
def fake_github(monkeypatch):
    async def exchange_code(code, state, **kwargs):
        return {
            "access_token": "ghs_fake_token_value",
            "scope": "repo:status",
            "token_type": "bearer",
        }

    async def fetch_account(token, **kwargs):
        return {"login": "acme-bot", "id": 4242}

    async def fetch_repository(token, full_name, **kwargs):
        if full_name != "acme/payments":
            return None
        return {"full_name": "acme/payments", "id": 99, "default_branch": "main", "private": True}

    monkeypatch.setattr("app.services.github.exchange_code", exchange_code)
    monkeypatch.setattr("app.services.github.fetch_account", fetch_account)
    monkeypatch.setattr("app.services.github.fetch_repository", fetch_repository)


def connect(client, tenant, repository="acme/payments"):
    response = client.post(
        tenant.url("/integrations/github/connect"),
        headers=tenant.headers,
        json={"repository_full_name": repository},
    )
    assert response.status_code == 201, response.text
    return response.json()


def do_callback(client, authorize_url):
    state = authorize_url.split("state=")[1].split("&")[0]
    return client.get(
        f"/api/v1/integrations/github/callback?code=test-code&state={state}",
        follow_redirects=False,
    )


def signed_headers(body: bytes, delivery="delivery-1", event="push"):
    signature = "sha256=" + hmac.new(WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    return {
        "X-Hub-Signature-256": signature,
        "X-GitHub-Event": event,
        "X-GitHub-Delivery": delivery,
        "Content-Type": "application/json",
    }


def test_connect_returns_scopes_and_data_notice(client, owner, fake_github):
    body = connect(client, owner)
    assert "authorize_url" in body
    assert "state=" in body["authorize_url"]
    assert body["scopes"] == ["read:user", "repo:status"]
    assert "encrypted at rest" in body["data_processing_notice"]

    integrations = client.get(owner.url("/integrations"), headers=owner.headers).json()
    assert len(integrations) == 1
    assert integrations[0]["status"] == "pending"
    assert "secret" not in json.dumps(integrations[0]).lower()


def test_connect_unavailable_when_not_configured(client, owner, monkeypatch):
    monkeypatch.setattr(settings, "github_client_id", "")
    response = client.post(
        owner.url("/integrations/github/connect"),
        headers=owner.headers,
        json={"repository_full_name": "acme/payments"},
    )
    assert response.status_code == 503


def test_oauth_callback_completes_integration(client, owner, fake_github):
    body = connect(client, owner)
    response = do_callback(client, body["authorize_url"])
    assert response.status_code in (302, 307)
    assert "status=connected" in response.headers["location"]

    integrations = client.get(owner.url("/integrations"), headers=owner.headers).json()
    integration = integrations[0]
    assert integration["status"] == "connected"
    assert integration["external_account"] == "acme-bot"
    assert integration["repository_full_name"] == "acme/payments"
    assert integration["config"]["webhook_url"].endswith("/api/v1/webhooks/github")
    assert "secret" not in json.dumps(integration).lower()

    audit = client.get(owner.url("/audit-events?action=integration.github.connected"), headers=owner.headers)
    assert audit.json()["items"]


def test_oauth_callback_rejects_replayed_state(client, owner, fake_github):
    body = connect(client, owner)
    first = do_callback(client, body["authorize_url"])
    assert "status=connected" in first.headers["location"]
    second = do_callback(client, body["authorize_url"])
    assert "status=error" in second.headers["location"]


def test_integration_test_endpoint(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    integration_id = client.get(owner.url("/integrations"), headers=owner.headers).json()[0]["id"]
    result = client.post(f"{owner.url('/integrations')}/{integration_id}/test", headers=owner.headers)
    assert result.status_code == 200
    assert result.json()["ok"] is True
    assert result.json()["account"] == "acme-bot"


def test_webhook_requires_valid_signature(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    payload = json.dumps(
        {"ref": "refs/heads/main", "after": "abc123", "repository": {"full_name": "acme/payments"}}
    ).encode()

    missing = client.post("/api/v1/webhooks/github", content=payload)
    assert missing.status_code == 401

    bad_signature = client.post(
        "/api/v1/webhooks/github",
        content=payload,
        headers={
            "X-Hub-Signature-256": "sha256=deadbeef",
            "X-GitHub-Event": "push",
            "X-GitHub-Delivery": "delivery-x",
            "Content-Type": "application/json",
        },
    )
    assert bad_signature.status_code == 401

    # No persisted events for rejected requests.
    deployments = client.get(owner.url("/deployments"), headers=owner.headers).json()
    assert deployments["events"] == []


def test_verified_webhook_is_stored_and_deduplicated(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    payload = {
        "ref": "refs/heads/main",
        "after": "abc123def456",
        "commits": [{"id": "abc123def456", "timestamp": "2026-11-26T10:00:00Z"}],
        "repository": {"full_name": "acme/payments"},
        "sender": {"login": "dev-acme"},
        "head_commit": {"timestamp": "2026-11-26T10:00:00Z"},
    }
    raw = json.dumps(payload).encode()

    first = client.post("/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-1"))
    assert first.status_code == 202
    assert first.json()["status"] == "verified"

    duplicate = client.post("/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-1"))
    assert duplicate.status_code == 202
    assert duplicate.json()["status"] == "duplicate"
    assert duplicate.json()["event_id"] == first.json()["event_id"]

    deployments = client.get(owner.url("/deployments"), headers=owner.headers).json()
    assert len(deployments["events"]) == 1
    event = deployments["events"][0]
    assert event["event_type"] == "push"
    assert event["signature_verified"] is True
    assert event["commit_shas"] == ["abc123def456"]
    assert event["repository_full_name"] == "acme/payments"

    integration = client.get(owner.url("/integrations"), headers=owner.headers).json()[0]
    assert integration["last_event_at"] is not None


def test_webhook_for_unknown_repository_is_ignored(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    raw = json.dumps({"repository": {"full_name": "other/repo"}}).encode()
    response = client.post("/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-2"))
    assert response.status_code == 202
    assert response.json()["status"] == "ignored"
    assert client.get(owner.url("/deployments"), headers=owner.headers).json()["events"] == []


def test_webhook_config_endpoint(client, owner):
    response = client.get(owner.url("/integrations/github/webhook-config"), headers=owner.headers)
    assert response.status_code == 200
    body = response.json()
    assert body["webhook_url"].endswith("/api/v1/webhooks/github")
    assert body["secret_configured"] is True


def test_revoke_integration(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    integration_id = client.get(owner.url("/integrations"), headers=owner.headers).json()[0]["id"]
    revoked = client.delete(f"{owner.url('/integrations')}/{integration_id}", headers=owner.headers)
    assert revoked.status_code == 200
    integrations = client.get(owner.url("/integrations"), headers=owner.headers).json()
    assert integrations[0]["status"] == "revoked"
    assert integrations[0]["revoked_at"] is not None


def test_engineer_cannot_connect_integration(client, owner, make_tenant, fake_github):
    engineer = make_tenant(owner=owner, role="engineer")
    response = client.post(
        engineer.url("/integrations/github/connect"),
        headers=engineer.headers,
        json={"repository_full_name": "acme/payments"},
    )
    assert response.status_code == 403


def test_github_token_is_encrypted_at_rest_and_never_returned(client, owner, fake_github, session_factory):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])

    integrations = client.get(owner.url("/integrations"), headers=owner.headers)
    assert integrations.status_code == 200
    assert "ghs_fake_token_value" not in integrations.text
    assert "secret_encrypted" not in integrations.text.lower()

    with session_factory() as db:
        integration = db.query(Integration).first()
        assert integration is not None
        assert integration.secret_encrypted
        assert integration.secret_encrypted != "ghs_fake_token_value"
        assert "ghs_fake_token_value" not in integration.secret_encrypted
        assert decrypt_secret(integration.secret_encrypted) == "ghs_fake_token_value"


@pytest.mark.parametrize("env", ["production", "staging"])
def test_production_requires_encryption_key(env):
    candidate = Settings(
        env=env,
        encryption_key="",
        jwt_secret="x" * 32,
        debug=False,
        cors_origins=["https://example.com"],
        database_url="postgresql+psycopg://oz:oz@localhost:5432/operation_zero",
    )
    problems = candidate.production_problems()
    assert any("OZ_ENCRYPTION_KEY" in problem for problem in problems)
    with pytest.raises(RuntimeError, match="OZ_ENCRYPTION_KEY"):
        candidate.validate_startup()


def test_webhook_fans_out_to_each_connected_workspace(client, owner, make_tenant, fake_github):
    second = make_tenant(workspace_name="Second Workspace")
    for tenant in (owner, second):
        body = connect(client, tenant)
        do_callback(client, body["authorize_url"])

    payload = {
        "ref": "refs/heads/main",
        "after": "shared123sha",
        "commits": [{"id": "shared123sha", "timestamp": "2026-11-26T10:00:00Z"}],
        "repository": {"full_name": "acme/payments"},
        "sender": {"login": "dev-acme"},
        "head_commit": {"timestamp": "2026-11-26T10:00:00Z"},
    }
    raw = json.dumps(payload).encode()

    first = client.post(
        "/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-shared-1")
    )
    assert first.status_code == 202
    assert first.json()["status"] == "verified"
    assert len(first.json()["event_ids"]) == 2

    for tenant in (owner, second):
        events = client.get(tenant.url("/deployments"), headers=tenant.headers).json()["events"]
        assert len(events) == 1
        assert events[0]["commit_shas"] == ["shared123sha"]

    replay = client.post(
        "/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-shared-1")
    )
    assert replay.status_code == 202
    assert replay.json()["status"] == "duplicate"
    assert len(replay.json()["duplicate_event_ids"]) == 2

    for tenant in (owner, second):
        events = client.get(tenant.url("/deployments"), headers=tenant.headers).json()["events"]
        assert len(events) == 1

    new_payload = {
        **payload,
        "after": "shared456sha",
        "commits": [{"id": "shared456sha", "timestamp": "2026-11-26T11:00:00Z"}],
    }
    new_raw = json.dumps(new_payload).encode()
    new_event = client.post(
        "/api/v1/webhooks/github", content=new_raw, headers=signed_headers(new_raw, "delivery-shared-2")
    )
    assert new_event.status_code == 202
    assert new_event.json()["status"] == "verified"
    assert len(new_event.json()["event_ids"]) == 2

    for tenant in (owner, second):
        events = client.get(tenant.url("/deployments"), headers=tenant.headers).json()["events"]
        assert len(events) == 2


def test_webhook_replay_fingerprints_signed_body(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])

    payload = {
        "ref": "refs/heads/main",
        "after": "abc123def456",
        "commits": [{"id": "abc123def456", "timestamp": "2026-11-26T10:00:00Z"}],
        "repository": {"full_name": "acme/payments"},
        "sender": {"login": "dev-acme"},
        "head_commit": {"timestamp": "2026-11-26T10:00:00Z"},
    }
    raw = json.dumps(payload).encode()

    first = client.post(
        "/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-replay-1")
    )
    assert first.status_code == 202
    assert first.json()["status"] == "verified"

    # Same delivery id: rejected as a duplicate.
    same_delivery = client.post(
        "/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-replay-1")
    )
    assert same_delivery.status_code == 202
    assert same_delivery.json()["status"] == "duplicate"
    assert same_delivery.json()["event_id"] == first.json()["event_id"]

    # New delivery id, byte-identical signed body: also a duplicate.
    same_body = client.post(
        "/api/v1/webhooks/github", content=raw, headers=signed_headers(raw, "delivery-replay-2")
    )
    assert same_body.status_code == 202
    assert same_body.json()["status"] == "duplicate"
    assert same_body.json()["event_id"] == first.json()["event_id"]

    events = client.get(owner.url("/deployments"), headers=owner.headers).json()["events"]
    assert len(events) == 1

    # A genuinely different signed event with a new delivery id is stored.
    new_payload = {
        **payload,
        "after": "def456abc789",
        "commits": [{"id": "def456abc789", "timestamp": "2026-11-26T11:00:00Z"}],
    }
    new_raw = json.dumps(new_payload).encode()
    new_event = client.post(
        "/api/v1/webhooks/github", content=new_raw, headers=signed_headers(new_raw, "delivery-replay-3")
    )
    assert new_event.status_code == 202
    assert new_event.json()["status"] == "verified"
    assert new_event.json()["event_id"] != first.json()["event_id"]

    events = client.get(owner.url("/deployments"), headers=owner.headers).json()["events"]
    assert len(events) == 2


CONFIG_ALLOWLIST = {"requested_repository", "default_branch", "private", "webhook_url"}


def test_integration_config_never_serialises_oauth_state(client, owner, fake_github, db):
    """The untyped config column must never reach a response, in any state.

    The whole serialised JSON is checked rather than one field, and the fixture first
    proves the column really does hold a live OAuth state — otherwise this test would
    pass for the wrong reason.
    """
    body = connect(client, owner)

    db.expire_all()
    stored = db.query(Integration).one()
    state_value = (stored.config or {}).get("oauth_state")
    assert state_value, "expected a live oauth_state in the config column while pending"

    pending_text = client.get(owner.url("/integrations"), headers=owner.headers).text
    assert "oauth_state" not in pending_text
    assert state_value not in pending_text
    pending = json.loads(pending_text)
    assert set(pending[0]["config"]) == CONFIG_ALLOWLIST

    do_callback(client, body["authorize_url"])
    connected_text = client.get(owner.url("/integrations"), headers=owner.headers).text
    assert "oauth_state" not in connected_text
    assert state_value not in connected_text
    connected = json.loads(connected_text)
    assert set(connected[0]["config"]) == CONFIG_ALLOWLIST
    assert connected[0]["config"]["webhook_url"].endswith("/api/v1/webhooks/github")
    assert connected[0]["config"]["default_branch"] == "main"

    revoke = client.delete(f"{owner.url('/integrations')}/{connected[0]['id']}", headers=owner.headers)
    assert revoke.status_code == 200, revoke.text
    revoked_text = client.get(owner.url("/integrations"), headers=owner.headers).text
    assert "oauth_state" not in revoked_text
    assert state_value not in revoked_text
    assert set(json.loads(revoked_text)[0]["config"]) == CONFIG_ALLOWLIST


def _integration_id(client, tenant) -> str:
    return client.get(tenant.url("/integrations"), headers=tenant.headers).json()[0]["id"]


def test_integration_test_records_last_tested_at_on_success(client, owner, fake_github):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    integration_id = _integration_id(client, owner)

    before = client.get(owner.url("/integrations"), headers=owner.headers).json()[0]
    assert before["last_tested_at"] is None

    result = client.post(f"{owner.url('/integrations')}/{integration_id}/test", headers=owner.headers)
    assert result.status_code == 200
    assert result.json()["ok"] is True

    after = client.get(owner.url("/integrations"), headers=owner.headers).json()[0]
    assert after["last_tested_at"] is not None
    assert after["status"] == "connected"
    assert after["last_error"] == ""


def test_integration_test_records_last_tested_at_on_failure(client, owner, fake_github, monkeypatch):
    body = connect(client, owner)
    do_callback(client, body["authorize_url"])
    integration_id = _integration_id(client, owner)

    async def boom(token, **kwargs):
        raise RuntimeError("upstream rejected the token")

    monkeypatch.setattr("app.services.github.fetch_account", boom)

    result = client.post(f"{owner.url('/integrations')}/{integration_id}/test", headers=owner.headers)
    assert result.status_code == 200
    assert result.json()["ok"] is False

    after = client.get(owner.url("/integrations"), headers=owner.headers).json()[0]
    # A failed test still stamps the time, and moves the connection to error.
    assert after["last_tested_at"] is not None
    assert after["status"] == "error"
    assert after["last_error"] == "RuntimeError"


def _seed_events(session_factory, workspace_id: str, specs: list[tuple[str, str, str]]) -> list[str]:
    """Insert webhook events directly: (delivery_id, repository, event_type)."""
    from datetime import timedelta

    from app.models.base import utcnow

    base = utcnow()
    ids: list[str] = []
    with session_factory() as session:
        for index, (delivery, repository, event_type) in enumerate(specs):
            event = WebhookEvent(
                workspace_id=uuid.UUID(workspace_id),
                provider="github",
                delivery_id=delivery,
                body_sha256=None,
                event_type=event_type,
                action="",
                status=WebhookStatus.VERIFIED,
                signature_verified=True,
                reject_reason="",
                repository_full_name=repository,
                commit_shas=[],
                pr_number=None,
                deployment_ref="",
                actor_login="",
                occurred_at=base - timedelta(minutes=index),
                received_at=base - timedelta(minutes=index),
                payload={},
            )
            session.add(event)
            session.flush()
            ids.append(str(event.id))
        session.commit()
    return ids


def _walk_pages(client, url: str, headers: dict, params: dict, limit: int):
    """Collect every id across pages, returning (ids, pages)."""
    ids: list[str] = []
    cursor = None
    pages = 0
    while True:
        query = {**params, "limit": limit}
        if cursor is not None:
            query["cursor"] = cursor
        response = client.get(url, headers=headers, params=query)
        assert response.status_code == 200, response.text
        body = response.json()
        ids.extend(item["id"] for item in body["items"])
        pages += 1
        assert pages < 20, "pagination did not terminate"
        cursor = body["next_cursor"]
        if cursor is None:
            return ids, pages


def test_deployment_events_filters_and_pagination_stay_consistent(client, owner, session_factory):
    """A filtered listing paginates without repeating a row or leaking another filter."""
    payments = _seed_events(
        session_factory,
        owner.workspace_id,
        [(f"pay-push-{n}", "acme/payments", "push") for n in range(3)],
    )
    other = _seed_events(
        session_factory,
        owner.workspace_id,
        [
            ("pay-deploy-0", "acme/payments", "deployment_status"),
            ("search-push-0", "acme/search", "push"),
        ],
    )

    ids, pages = _walk_pages(
        client,
        owner.url("/deployment-events"),
        owner.headers,
        {"repository": "acme/payments", "event_type": "push"},
        limit=2,
    )

    assert pages > 1, "the fixture must span more than one page"
    assert len(ids) == len(set(ids)), "a row was returned twice"
    assert set(ids) == set(payments)
    assert set(ids).isdisjoint(other)


def test_deployment_events_without_filters_is_unchanged(client, owner, session_factory):
    """Additive: the unfiltered call still returns every workspace event."""
    every = _seed_events(
        session_factory,
        owner.workspace_id,
        [
            ("d-0", "acme/payments", "push"),
            ("d-1", "acme/search", "pull_request"),
            ("d-2", "acme/search", "push"),
        ],
    )

    ids, _ = _walk_pages(client, owner.url("/deployment-events"), owner.headers, {}, limit=2)
    assert set(ids) == set(every)


def test_deployment_events_rejects_a_cursor_from_another_filter(client, owner, session_factory):
    """A cursor is only valid for the filter set that minted it."""
    _seed_events(
        session_factory,
        owner.workspace_id,
        [(f"p-{n}", "acme/payments", "push") for n in range(3)],
    )

    first = client.get(
        owner.url("/deployment-events"),
        headers=owner.headers,
        params={"repository": "acme/payments", "limit": 2},
    )
    assert first.status_code == 200, first.text
    cursor = first.json()["next_cursor"]
    assert cursor

    same_filter = client.get(
        owner.url("/deployment-events"),
        headers=owner.headers,
        params={"repository": "acme/payments", "limit": 2, "cursor": cursor},
    )
    assert same_filter.status_code == 200, same_filter.text

    other_filter = client.get(
        owner.url("/deployment-events"),
        headers=owner.headers,
        params={"repository": "acme/search", "limit": 2, "cursor": cursor},
    )
    assert other_filter.status_code == 422, other_filter.text
    assert other_filter.json()["error"]["code"] == "validation_failed"

    unfiltered = client.get(
        owner.url("/deployment-events"),
        headers=owner.headers,
        params={"limit": 2, "cursor": cursor},
    )
    assert unfiltered.status_code == 422, unfiltered.text


def test_deployment_context_accepts_the_same_filters(client, owner, session_factory):
    payments = _seed_events(
        session_factory,
        owner.workspace_id,
        [("ctx-0", "acme/payments", "push"), ("ctx-1", "acme/search", "push")],
    )

    response = client.get(
        owner.url("/deployments"),
        headers=owner.headers,
        params={"repository": "acme/payments"},
    )
    assert response.status_code == 200, response.text
    returned = [event["id"] for event in response.json()["events"]]
    assert returned == [payments[0]]


def _create_service(client, tenant, name, repository=None):
    payload = {"name": name, "environment": "production", "owner_team": "platform"}
    if repository is not None:
        payload["repository_full_name"] = repository
    response = client.post(tenant.url("/services"), headers=tenant.headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_service_repository_link_round_trips(client, owner):
    service = _create_service(client, owner, "payments-api", "acme/payments")
    assert service["repository_full_name"] == "acme/payments"

    updated = client.patch(
        owner.url(f"/services/{service['id']}"),
        headers=owner.headers,
        json={"repository_full_name": "acme/payments-v2"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["repository_full_name"] == "acme/payments-v2"

    cleared = client.patch(
        owner.url(f"/services/{service['id']}"),
        headers=owner.headers,
        json={"repository_full_name": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["repository_full_name"] is None

    # Unlinked by default, and the field is always present in the payload.
    bare = _create_service(client, owner, "no-repo-api")
    assert bare["repository_full_name"] is None


def test_service_repository_link_validates_the_format(client, owner):
    bad = client.post(
        owner.url("/services"),
        headers=owner.headers,
        json={"name": "bad-repo-api", "repository_full_name": "not a repository"},
    )
    assert bad.status_code == 422, bad.text

    service = _create_service(client, owner, "validated-api")
    for value in ["acme", "acme/payments/extra", " acme payments "]:
        response = client.patch(
            owner.url(f"/services/{service['id']}"),
            headers=owner.headers,
            json={"repository_full_name": value},
        )
        assert response.status_code == 422, (value, response.text)


def test_deployment_events_filter_by_service_id(client, owner, session_factory):
    payments = _create_service(client, owner, "payments-api", "acme/payments")
    _create_service(client, owner, "search-api", "acme/search")
    linked = _seed_events(
        session_factory,
        owner.workspace_id,
        [("svc-0", "acme/payments", "push"), ("svc-1", "acme/search", "push")],
    )

    response = client.get(
        owner.url("/deployment-events"),
        headers=owner.headers,
        params={"service_id": payments["id"]},
    )
    assert response.status_code == 200, response.text
    assert [item["id"] for item in response.json()["items"]] == [linked[0]]

    context = client.get(
        owner.url("/deployments"),
        headers=owner.headers,
        params={"service_id": payments["id"]},
    )
    assert context.status_code == 200, context.text
    assert [event["id"] for event in context.json()["events"]] == [linked[0]]


def test_service_without_repository_matches_no_deployments(client, owner, session_factory):
    unlinked = _create_service(client, owner, "unlinked-api")
    _seed_events(session_factory, owner.workspace_id, [("unlinked-0", "acme/payments", "push")])

    events = client.get(
        owner.url("/deployment-events"),
        headers=owner.headers,
        params={"service_id": unlinked["id"]},
    )
    assert events.status_code == 200, events.text
    assert events.json()["items"] == []
    assert events.json()["has_more"] is False

    context = client.get(
        owner.url("/deployments"),
        headers=owner.headers,
        params={"service_id": unlinked["id"]},
    )
    assert context.status_code == 200, context.text
    assert context.json()["events"] == []
