import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { canWrite, useAuth } from "../auth/AuthContext";
import { Toasts } from "../components/Toasts";
import {
  Badge,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Notice,
  PageHeader,
  Spinner,
} from "../components/ui";
import { useAsync } from "../hooks/useAsync";
import { useToasts } from "../hooks/useToasts";
import { api, ApiError, describeError } from "../lib/api";
import { formatRelative, formatTimestamp } from "../lib/format";
import type { Integration } from "../lib/types";

/**
 * Integrations (PRD OZ6 / G2): least-privilege GitHub connections.
 *
 * Reads one workspace-scoped list, the OAuth start endpoint, a connection test and
 * the revoke endpoint:
 *   GET    /workspaces/{id}/integrations                    (INTEGRATIONS_READ)
 *   POST   /workspaces/{id}/integrations/github/connect     (INTEGRATIONS_WRITE)
 *   POST   /workspaces/{id}/integrations/{id}/test          (INTEGRATIONS_WRITE)
 *   DELETE /workspaces/{id}/integrations/{id}               (INTEGRATIONS_WRITE)
 *   GET    /workspaces/{id}/integrations/github/webhook-config (INTEGRATIONS_READ)
 *
 * What this screen deliberately never touches: `IntegrationOut.config`. It is an
 * untyped dict that can hold `oauth_state` (a live CSRF token) while an integration
 * is pending, and the model's encrypted token column is never serialised at all.
 * Only status, account, repository, scopes and timestamps are rendered; the
 * authorisation URL is offered as a link, never printed.
 */

interface GitHubConnectResponse {
  integration_id: string;
  authorize_url: string;
  scopes: string[];
  data_processing_notice: string;
}

interface TestIntegrationResponse {
  ok: boolean;
  account?: string;
  scopes?: string[];
  repository?: string;
  error?: string;
}

interface WebhookConfig {
  webhook_url: string;
  content_type: string;
  events: string[];
  secret_configured: boolean;
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export default function IntegrationsPage() {
  const { workspace, role } = useAuth();
  const { toasts, notify } = useToasts();
  const [params, setParams] = useSearchParams();

  const workspaceId = workspace?.id ?? "";
  const writable = canWrite(role, "integrations");

  const [repository, setRepository] = useState("");
  const [connectBusy, setConnectBusy] = useState(false);
  const [pendingConnect, setPendingConnect] = useState<GitHubConnectResponse | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Integration | null>(null);
  const [revoking, setRevoking] = useState(false);

  const integrations = useAsync<Integration[]>(
    (signal) => api<Integration[]>(`/workspaces/${workspaceId}/integrations`, { signal }),
    [workspaceId],
  );
  const webhookConfig = useAsync<WebhookConfig>(
    (signal) =>
      api<WebhookConfig>(`/workspaces/${workspaceId}/integrations/github/webhook-config`, { signal }),
    [workspaceId],
  );

  // GitHub redirects back to /integrations?status=connected|error&reason=….
  const callbackStatus = params.get("status");
  const callbackReason = params.get("reason");

  const startConnect = async (event: FormEvent) => {
    event.preventDefault();
    setConnectBusy(true);
    try {
      const result = await api<GitHubConnectResponse>(
        `/workspaces/${workspaceId}/integrations/github/connect`,
        { method: "POST", body: { repository_full_name: repository.trim() } },
      );
      setPendingConnect(result);
      notify("Authorisation started — continue to GitHub to grant access");
      integrations.reload();
    } catch (cause) {
      notify(describeError(cause), "error");
    } finally {
      setConnectBusy(false);
    }
  };

  const testConnection = async (integration: Integration) => {
    setBusyId(integration.id);
    try {
      const result = await api<TestIntegrationResponse>(
        `/workspaces/${workspaceId}/integrations/${integration.id}/test`,
        { method: "POST" },
      );
      if (result.ok) {
        notify(`Connection ok as ${result.account ?? "unknown account"}`);
      } else {
        notify(`Connection test failed: ${result.error ?? "unknown error"}`, "error");
      }
      integrations.reload();
    } catch (cause) {
      notify(describeError(cause), "error");
    } finally {
      setBusyId(null);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api(`/workspaces/${workspaceId}/integrations/${revokeTarget.id}`, { method: "DELETE" });
      notify("Integration revoked; stored credentials were cleared");
      setRevokeTarget(null);
      integrations.reload();
    } catch (cause) {
      // Keep the dialog open so the operator can retry after fixing the cause.
      notify(describeError(cause), "error");
    } finally {
      setRevoking(false);
    }
  };

  const header = (
    <PageHeader
      title="Integrations"
      subtitle="GitHub connections for this workspace. Access is read-only on the repository, tokens are stored encrypted, and revoking clears them."
      actions={
        <div className="btn-group">
          <Link className="btn ghost" to="/deployments">
            Deployment context
          </Link>
          <button type="button" className="btn" onClick={() => integrations.reload()}>
            Refresh
          </button>
        </div>
      }
    />
  );

  if (integrations.error && isNotFound(integrations.error)) {
    return (
      <div className="page">
        {header}
        <EmptyState
          title="Integrations not found in this workspace"
          action={
            <Link className="btn" to="/">
              Back to overview
            </Link>
          }
        >
          The API returns 404 for a workspace that does not exist or that your membership does not
          cover, so no cross-tenant data is revealed.
        </EmptyState>
        <Toasts toasts={toasts} />
      </div>
    );
  }

  if (integrations.error) {
    return (
      <div className="page">
        {header}
        <ErrorState error={integrations.error} onRetry={integrations.reload} />
        <Toasts toasts={toasts} />
      </div>
    );
  }

  if (!integrations.data) {
    return (
      <div className="page">
        {header}
        <LoadingBlock lines={6} />
        <Toasts toasts={toasts} />
      </div>
    );
  }

  return (
    <div className="page">
      {header}

      {callbackStatus && (
        <Notice tone={callbackStatus === "connected" ? "info" : "error"}>
          {callbackStatus === "connected"
            ? "GitHub authorisation completed. The connection below shows the granted scopes."
            : `GitHub authorisation did not complete (${callbackReason ?? "unknown reason"}).`}{" "}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete("status");
              next.delete("reason");
              setParams(next, { replace: true });
            }}
          >
            Dismiss
          </button>
        </Notice>
      )}

      <div className="row" style={{ gap: 8, marginBottom: 14, flexWrap: "wrap" }} aria-live="polite">
        <Badge value={`${integrations.data.length} connection${integrations.data.length === 1 ? "" : "s"}`} className="plain" />
        {!writable && <Badge value="read-only role" className="plain" />}
      </div>

      {writable && (
        <Card title="Connect a repository">
          <form className="filter-bar" onSubmit={startConnect}>
            <Field
              label="Repository"
              hint="owner/name. Leave empty to grant access to the account and choose later."
              full
            >
              <input
                className="input mono"
                aria-label="Repository to connect"
                value={repository}
                onChange={(event) => setRepository(event.target.value)}
                placeholder="example-org/checkout-api"
                maxLength={200}
              />
            </Field>
            <button type="submit" className="btn primary" disabled={connectBusy}>
              {connectBusy ? <Spinner /> : null}
              Start GitHub authorisation
            </button>
          </form>

          {pendingConnect && (
            <div className="stack" style={{ gap: 10, marginTop: 12 }}>
              <Notice tone="info">{pendingConnect.data_processing_notice}</Notice>
              <div className="stat-hint">
                Requested scopes:{" "}
                {pendingConnect.scopes.length === 0
                  ? "none returned"
                  : pendingConnect.scopes.join(", ")}
              </div>
              <div className="row">
                {/* The URL carries the OAuth state, so it is linked, never printed. */}
                <a className="btn primary" href={pendingConnect.authorize_url} rel="noreferrer">
                  Continue to GitHub
                </a>
                <span className="stat-hint">
                  The connection stays <span className="mono">pending</span> until GitHub returns to
                  this page.
                </span>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card
        title="GitHub connections"
        action={
          <span className="stat-hint">
            {integrations.data.length === 0
              ? "none"
              : `${integrations.data.filter((row) => row.status === "connected").length} connected`}
          </span>
        }
      >
        <DataTable
          columns={[
            { header: "Provider", render: (row) => <Badge value={row.provider} className="plain" /> },
            { header: "Status", render: (row) => <Badge value={row.status} /> },
            {
              header: "Account",
              render: (row) => row.external_account || <span className="stat-hint">unknown</span>,
            },
            {
              header: "Repository",
              render: (row) =>
                row.repository_full_name ? (
                  <span className="mono" style={{ fontSize: 12 }}>
                    {row.repository_full_name}
                  </span>
                ) : (
                  <span className="stat-hint">not selected</span>
                ),
            },
            {
              header: "Granted scopes",
              render: (row) =>
                row.scopes.length === 0 ? (
                  <span className="stat-hint">none</span>
                ) : (
                  <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>
                    {row.scopes.map((scope) => (
                      <Badge key={scope} value={scope} className="plain" />
                    ))}
                  </span>
                ),
            },
            {
              header: "Connected",
              render: (row) =>
                row.revoked_at ? (
                  <span className="stat-hint" title={formatTimestamp(row.revoked_at)}>
                    revoked {formatRelative(row.revoked_at)}
                  </span>
                ) : row.connected_at ? (
                  <span title={formatTimestamp(row.connected_at)}>
                    {formatRelative(row.connected_at)}
                  </span>
                ) : (
                  <span className="stat-hint">awaiting authorisation</span>
                ),
            },
            {
              header: "Last event",
              hideSmall: true,
              render: (row) =>
                row.last_event_at ? (
                  <span title={formatTimestamp(row.last_event_at)}>
                    {formatRelative(row.last_event_at)}
                  </span>
                ) : (
                  <span className="stat-hint">never</span>
                ),
            },
            {
              header: "Last error",
              hideSmall: true,
              render: (row) =>
                row.last_error ? (
                  <span className="mono" style={{ fontSize: 11.5 }}>
                    {row.last_error}
                  </span>
                ) : (
                  <span className="stat-hint">none</span>
                ),
            },
            {
              header: "",
              render: (row) => (
                <div className="actions-cell">
                  {busyId === row.id ? (
                    <Spinner />
                  ) : writable ? (
                    <>
                      {row.status === "connected" && (
                        <button
                          type="button"
                          className="btn ghost small"
                          onClick={() => testConnection(row)}
                        >
                          Test connection
                        </button>
                      )}
                      {row.status !== "revoked" && (
                        <button
                          type="button"
                          className="btn ghost small"
                          onClick={() => setRevokeTarget(row)}
                        >
                          Revoke
                        </button>
                      )}
                    </>
                  ) : null}
                </div>
              ),
            },
          ]}
          rows={integrations.data}
          rowKey={(row) => row.id}
          loading={false}
          error={null}
          emptyTitle="No integrations connected"
          emptyBody="A GitHub connection lets this workspace attach signature-verified push, pull-request and deployment events as context. Connect a repository above."
        />
      </Card>

      <Card title="Webhook endpoint">
        {webhookConfig.data ? (
          <div className="stack" style={{ gap: 8 }}>
            <div className="mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
              {webhookConfig.data.webhook_url}
            </div>
            <div className="stat-hint">Content type: {webhookConfig.data.content_type}</div>
            <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
              {webhookConfig.data.events.map((name) => (
                <Badge key={name} value={name} className="plain" />
              ))}
            </div>
            <div>
              <Badge
                value={
                  webhookConfig.data.secret_configured ? "secret configured" : "secret not configured"
                }
                className="plain"
              />
            </div>
          </div>
        ) : webhookConfig.error ? (
          <Notice tone="warn">
            The webhook configuration could not be read: {describeError(webhookConfig.error)}
          </Notice>
        ) : (
          <LoadingBlock lines={2} />
        )}
      </Card>

      {revokeTarget && (
        <ConfirmDialog
          title="Revoke this integration?"
          confirmLabel="Revoke"
          danger
          busy={revoking}
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => void confirmRevoke()}
        >
          <p style={{ marginTop: 0 }}>
            {revokeTarget.repository_full_name || revokeTarget.external_account || "This connection"}{" "}
            will stop receiving events, and the stored token is cleared immediately. Past events stay
            in this workspace as context.
          </p>
        </ConfirmDialog>
      )}

      <Toasts toasts={toasts} />
    </div>
  );
}
