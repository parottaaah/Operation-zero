"""API shape guardrails.

These tests enumerate ``app.openapi()`` rather than reading code. They fail on the
three shapes that have already bitten this API:

* a secret-like field reaching a response (an untyped config bag leaked ``oauth_state``
  in the integrations payload),
* an untyped ``dict`` pretending to be a contract, so the field names are whatever the
  handler happened to return that day,
* a collection endpoint that quietly skips pagination.

Each rule compares the **exact** set of live violations with an allowlist, so it fails
both when a new violation appears *and* when an allowlisted one is fixed and the entry
is left behind. Every allowlist entry carries the reason it is allowed; a bare entry is
a review failure, not a pass.
"""

from __future__ import annotations

import re

import pytest

#: Names that suggest credential material. ``ingestion_key_last4`` deliberately does
#: not match: it holds four characters of a key that is otherwise unrecoverable.
SECRET_LIKE = re.compile(
    r"(secret|token|password|passwd|credential|oauth_state|authorization|bearer|api_key|apikey|private_key)",
    re.IGNORECASE,
)

# ---------------------------------------------------------------------------
# Allowlists. Key format is documented per rule; every entry needs a reason.
# ---------------------------------------------------------------------------

#: ``Schema.property`` for response schemas that legitimately return credential
#: material. Sign-in must hand tokens to the client; nothing else may.
SECRET_FIELD_ALLOWLIST = {
    # The auth contract: the client has to receive the pair it will present back.
    "TokenPair.access_token": "sign-in/refresh response; the client must receive it",
    "TokenPair.refresh_token": "sign-in/refresh response; the client must receive it",
    "TokenPair.token_type": "type discriminator for the pair above, not a credential",
}

#: ``Schema.property`` for ``*Out`` schemas whose field is a free-form JSON document.
#: These are operator- or vendor-supplied payloads whose shape is not ours to pin.
DICT_FIELD_ALLOWLIST = {
    "AIAnalysisOut.output": "the model's 4-part payload is validated by the AI layer, not by a schema",
    "AuditEventOut.metadata_json": "per-action audit detail; the keys differ per event type",
    "EvidenceLinkOut.metadata_json": "evidence snippet captured from a log/health/deployment row",
    "IncidentEventOut.metadata_json": "per-event-type transition detail",
    "LogEventOut.attributes": "arbitrary ingested log attributes, redacted but not schema-bound",
    "IntegrationOut.config": (
        "TODO(#52): replaced by the typed IntegrationConfigOut; delete this entry when #52 merges"
    ),
}

#: ``METHOD path`` for operations whose 200/201 body is an untyped object. Each entry
#: is a contract gap, not a design choice, unless the reason says otherwise.
UNTYPED_RESPONSE_ALLOWLIST = {
    "GET /healthz": "liveness probe read by orchestrators, not by clients",
    "GET /api/v1/meta": "deployment feature flags; consumed by the SPA meta loader only",
    "GET /api/v1/workspaces/{workspace_id}/overview": (
        "TODO: aggregate dashboard payload; needs a typed OverviewOut"
    ),
    "POST /api/v1/workspaces/{workspace_id}/alerts/{alert_id}/to-incident": (
        "TODO: returns the created incident summary as a dict; should be IncidentSummaryOut"
    ),
    "GET /api/v1/workspaces/{workspace_id}/integrations/github/webhook-config": (
        "TODO: should be a WebhookConfigOut"
    ),
    "POST /api/v1/workspaces/{workspace_id}/integrations/{integration_id}/test": (
        "TODO: should be a typed IntegrationTestOut (ok/error/account)"
    ),
}

#: ``path`` for GET operations that return a bare JSON array. A bounded list is fine if
#: the reason says why it cannot grow without bound.
COLLECTION_ALLOWLIST = {
    "/api/v1/auth/sessions": "the caller's own memberships; one row per workspace they belong to",
    "/api/v1/workspaces": "the caller's own workspaces; bounded by membership",
    "/api/v1/workspaces/{workspace_id}/members": "workspace membership roster; bounded by invitation",
    "/api/v1/workspaces/{workspace_id}/integrations": ("one row per connected repository; a handful at most"),
    "/api/v1/workspaces/{workspace_id}/alert-rules": "rule catalogue, read wholesale by the editor",
    "/api/v1/workspaces/{workspace_id}/audit-events/actions": (
        "the distinct action vocabulary; a fixed enumeration of audit action names"
    ),
    "/api/v1/workspaces/{workspace_id}/incidents/{incident_id}/ai-analyses": (
        "analyses of one incident, server-capped at 5"
    ),
    "/api/v1/workspaces/{workspace_id}/incidents/{incident_id}/reports": (
        "artefacts of one incident, regenerated rather than accumulated"
    ),
    "/api/v1/workspaces/{workspace_id}/notifications": (
        "TODO(#29): unbounded inbox; must become CursorPage[NotificationOut]"
    ),
}

_HTTP_METHODS = ("get", "post", "put", "patch", "delete")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _spec(client) -> dict:
    response = client.get("/openapi.json")
    assert response.status_code == 200, response.text
    return response.json()


def _schemas(spec: dict) -> dict:
    return spec["components"]["schemas"]


def _resolve(spec: dict, schema: dict | None) -> dict:
    """Follow a single ``$ref`` so callers can inspect the actual shape."""
    if not isinstance(schema, dict):
        return {}
    ref = schema.get("$ref")
    if not ref:
        return schema
    return _schemas(spec).get(ref.rsplit("/", 1)[-1], {})


def _references(schema) -> set[str]:
    """Collect every component name referenced anywhere inside ``schema``."""
    found: set[str] = set()
    stack = [schema]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            ref = node.get("$ref")
            if isinstance(ref, str):
                found.add(ref.rsplit("/", 1)[-1])
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
    return found


def _response_component_names(spec: dict) -> set[str]:
    """Components reachable from any operation response (transitively).

    Request bodies are deliberately excluded: a sign-in payload is *supposed* to carry
    a password field, while a response is not supposed to hand one back.
    """
    reachable: set[str] = set()
    for operations in spec["paths"].values():
        for method, operation in operations.items():
            if method not in _HTTP_METHODS:
                continue
            for response in (operation.get("responses") or {}).values():
                for media in (response.get("content") or {}).values():
                    reachable |= _references(media.get("schema") or {})
    # Expand transitively: a referenced model can reference further models.
    expanded = set(reachable)
    while True:
        new = set()
        for name in expanded:
            new |= _references(_schemas(spec).get(name, {}))
        combined = expanded | new
        if combined == expanded:
            break
        expanded = combined
    return expanded


def _secret_fields(spec: dict) -> set[str]:
    findings = set()
    for name in _response_component_names(spec):
        schema = _schemas(spec).get(name) or {}
        for prop in schema.get("properties") or {}:
            if SECRET_LIKE.search(prop):
                findings.add(f"{name}.{prop}")
    return findings


def _untyped_dict_fields(spec: dict) -> set[str]:
    findings = set()
    for name, schema in _schemas(spec).items():
        if not name.endswith("Out"):
            continue
        for prop, sub in (schema.get("properties") or {}).items():
            resolved = _resolve(spec, sub)
            is_open_object = resolved.get("type") == "object" and (
                resolved.get("additionalProperties") is True
                or (not resolved.get("properties") and "$ref" not in (sub or {}))
            )
            if is_open_object:
                findings.add(f"{name}.{prop}")
    return findings


def _untyped_responses(spec: dict) -> set[str]:
    findings = set()
    for path, operations in spec["paths"].items():
        for method, operation in operations.items():
            if method not in _HTTP_METHODS:
                continue
            for code, response in (operation.get("responses") or {}).items():
                if not str(code).startswith("2"):
                    continue
                for media in (response.get("content") or {}).values():
                    resolved = _resolve(spec, media.get("schema") or {})
                    if resolved.get("type") == "object" and resolved.get("additionalProperties") is True:
                        findings.add(f"{method.upper()} {path}")
    return findings


def _plain_array_gets(spec: dict) -> set[str]:
    findings = set()
    for path, operations in spec["paths"].items():
        operation = operations.get("get")
        if not operation:
            continue
        for code, response in (operation.get("responses") or {}).items():
            if not str(code).startswith("2"):
                continue
            for media in (response.get("content") or {}).values():
                resolved = _resolve(spec, media.get("schema") or {})
                if resolved.get("type") == "array":
                    findings.add(path)
    return findings


def _diff(actual: set[str], allowed: dict[str, str]) -> tuple[set[str], set[str]]:
    """Return (new violations, stale allowlist entries)."""
    return actual - set(allowed), set(allowed) - actual


# ---------------------------------------------------------------------------
# Rules
# ---------------------------------------------------------------------------
def test_response_schemas_do_not_expose_secret_named_fields(client):
    spec = _spec(client)
    new, stale = _diff(_secret_fields(spec), SECRET_FIELD_ALLOWLIST)

    assert not new, (
        "A response schema exposes a secret-like field. Return a marker (e.g. last four "
        f"characters) or a boolean flag instead: {sorted(new)}"
    )
    assert not stale, f"Allowlist entries no longer needed, delete them: {sorted(stale)}"


def test_out_schemas_do_not_have_untyped_dict_fields(client):
    spec = _spec(client)
    new, stale = _diff(_untyped_dict_fields(spec), DICT_FIELD_ALLOWLIST)

    assert not new, (
        "An *Out schema declares a free-form dict, so its field names are not a contract. "
        f"Declare a typed model (see IntegrationConfigOut in #52): {sorted(new)}"
    )
    assert not stale, f"Allowlist entries no longer needed, delete them: {sorted(stale)}"


def test_operations_do_not_return_untyped_dicts(client):
    spec = _spec(client)
    new, stale = _diff(_untyped_responses(spec), UNTYPED_RESPONSE_ALLOWLIST)

    assert not new, (
        "An operation returns an untyped object; give it a response_model so the shape is "
        f"reviewable and the client can rely on it: {sorted(new)}"
    )
    assert not stale, f"Allowlist entries no longer needed, delete them: {sorted(stale)}"


def test_collection_get_endpoints_are_cursor_paginated(client):
    spec = _spec(client)
    new, stale = _diff(_plain_array_gets(spec), COLLECTION_ALLOWLIST)

    assert not new, (
        "A GET returns a bare array. Either return CursorPage[T] or add an allowlist entry "
        f"explaining why the list cannot grow: {sorted(new)}"
    )
    assert not stale, f"Allowlist entries no longer needed, delete them: {sorted(stale)}"


def test_allowlist_reasons_are_written_down():
    """A bare allowlist entry is how these guardrails rot into decoration."""
    for name, allowlist in (
        ("SECRET_FIELD_ALLOWLIST", SECRET_FIELD_ALLOWLIST),
        ("DICT_FIELD_ALLOWLIST", DICT_FIELD_ALLOWLIST),
        ("UNTYPED_RESPONSE_ALLOWLIST", UNTYPED_RESPONSE_ALLOWLIST),
        ("COLLECTION_ALLOWLIST", COLLECTION_ALLOWLIST),
    ):
        for entry, reason in allowlist.items():
            assert reason.strip(), f"{name}[{entry!r}] has no reason"
            assert len(reason) >= 20, f"{name}[{entry!r}] reason is too short to be useful"


@pytest.mark.parametrize("rule", ["secret", "dict", "untyped", "array"])
def test_guardrail_rules_actually_detect_violations(client, rule):
    """Guards the guards: a rule that matches nothing would silently always pass.

    The allowlists are non-empty today, which is exactly the evidence that each rule
    still fires against this spec.
    """
    spec = _spec(client)
    detectors = {
        "secret": _secret_fields,
        "dict": _untyped_dict_fields,
        "untyped": _untyped_responses,
        "array": _plain_array_gets,
    }
    assert detectors[rule](spec), f"the {rule!r} detector found nothing in this spec"
