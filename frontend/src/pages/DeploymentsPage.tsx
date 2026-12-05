import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import {
  Badge,
  Card,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
} from "../components/ui";
import { useAsync } from "../hooks/useAsync";
import { api, ApiError } from "../lib/api";
import { formatRelative, formatTimestamp } from "../lib/format";
import type { DeploymentContext } from "../lib/types";

/**
 * Deployment context (PRD OZ6 / acceptance #7 / G2).
 *
 * One workspace-scoped read endpoint feeds the table:
 *   GET /workspaces/{id}/deployments?repository=&event_type=&limit=  (SERVICES_READ)
 *
 * That endpoint returns the newest `limit` matching events whose signature verified,
 * newest first, plus the workspace's GitHub integrations. It has **no cursor**, so
 * this screen shows a fixed newest-N window and says so instead of faking paging.
 * `GET /deployment-events` does have a cursor but accepts no filters (and includes
 * rejected deliveries), so the two cannot be combined without a backend change —
 * recorded as a gap rather than papered over.
 *
 * Commits are context, never proof of cause: nothing here claims an event caused an
 * incident, and webhook events carry no service or incident reference to link to.
 */

interface WebhookConfig {
  webhook_url: string;
  content_type: string;
  events: string[];
  secret_configured: boolean;
}

/** Newest-N window size. The endpoint caps `limit` at 200. */
const WINDOW_SIZE = 50;

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function shortSha(sha: string): string {
  return sha.length > 7 ? sha.slice(0, 7) : sha;
}

export default function DeploymentsPage() {
  const { workspace } = useAuth();
  const [params, setParams] = useSearchParams();
  const [refreshToken, setRefreshToken] = useState(0);

  const workspaceId = workspace?.id ?? "";
  const repository = params.get("repository") ?? "";
  const eventType = params.get("event_type") ?? "";

  // The server's own webhook contract supplies the event-type vocabulary, so the
  // filter never offers a value the backend does not emit.
  const webhookConfig = useAsync<WebhookConfig>(
    (signal) =>
      api<WebhookConfig>(`/workspaces/${workspaceId}/integrations/github/webhook-config`, { signal }),
    [workspaceId],
  );
  const eventTypes = webhookConfig.data?.events ?? [];

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const filterSignature = [workspaceId, repository, eventType, refreshToken].join("|");
  const activeFilters = Boolean(repository || eventType);

  return (
    <div className="page">
      <PageHeader
        title="Deployments"
        subtitle="Signature-verified push, pull-request and deployment events. This is release context, never proof of a root cause: a commit near an incident is not an explanation for it."
        actions={
          <div className="btn-group">
            <Link className="btn ghost" to="/integrations">
              Integrations
            </Link>
            <button
              type="button"
              className="btn"
              onClick={() => setRefreshToken((value) => value + 1)}
            >
              Refresh
            </button>
          </div>
        }
      />

      <Card>
        <form
          className="filter-bar"
          style={{ marginBottom: 12 }}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            update({
              repository: String(data.get("repository") ?? "").trim() || null,
            });
          }}
        >
          <Field label="Repository" hint="Exact owner/name match.">
            <input
              key={repository}
              className="input mono"
              name="repository"
              aria-label="Repository"
              defaultValue={repository}
              maxLength={200}
              placeholder="example-org/checkout-api"
            />
          </Field>
          <Field label="Event type">
            <select
              className="select"
              aria-label="Event type"
              value={eventType}
              onChange={(event) => update({ event_type: event.target.value || null })}
            >
              <option value="">All event types</option>
              {eventTypes.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
            <button type="submit" className="btn">
              Apply
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => update({ repository: null, event_type: null })}
              disabled={!activeFilters}
            >
              Clear filters
            </button>
          </div>
        </form>

        <DeploymentWindow
          key={filterSignature}
          workspaceId={workspaceId}
          repository={repository}
          eventType={eventType}
        />
      </Card>
    </div>
  );
}

/**
 * One fixed newest-N window for one exact filter pair.
 *
 * The parent remounts this component whenever a filter or the refresh token changes,
 * which is what keeps a previous filter's rows off the screen: `useAsync` would
 * otherwise keep the old payload while the new request is in flight.
 */
function DeploymentWindow({
  workspaceId,
  repository,
  eventType,
}: {
  workspaceId: string;
  repository: string;
  eventType: string;
}) {
  const deployments = useAsync<DeploymentContext>((signal) => {
    const query = new URLSearchParams({ limit: String(WINDOW_SIZE) });
    if (repository) query.set("repository", repository);
    if (eventType) query.set("event_type", eventType);
    return api<DeploymentContext>(`/workspaces/${workspaceId}/deployments?${query}`, { signal });
  }, [workspaceId, repository, eventType]);

  if (deployments.error && isNotFound(deployments.error)) {
    return (
      <EmptyState
        title="Deployments not found in this workspace"
        action={
          <Link className="btn" to="/">
            Back to overview
          </Link>
        }
      >
        The API returns 404 for a workspace your membership does not cover, so no cross-tenant
        event is revealed.
      </EmptyState>
    );
  }

  const events = deployments.data?.events ?? null;

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <span className="stat-label" aria-live="polite">
          {events === null
            ? "Loading deployment events…"
            : `${events.length} event${events.length === 1 ? "" : "s"} in the newest ${WINDOW_SIZE} matching this filter`}
        </span>
        <span className="stat-hint">verified deliveries only</span>
      </div>

      <DataTable
        columns={[
          {
            header: "Time",
            render: (row) => (
              <span
                className="mono"
                style={{ fontSize: 12 }}
                title={formatTimestamp(row.occurred_at ?? row.received_at)}
              >
                {formatRelative(row.occurred_at ?? row.received_at)}
              </span>
            ),
          },
          {
            header: "Event",
            render: (row) => (
              <div>
                <Badge value={row.event_type} className="plain" />
                {row.action && <div className="stat-hint">{row.action}</div>}
              </div>
            ),
          },
          {
            header: "Repository",
            render: (row) =>
              row.repository_full_name ? (
                <span className="mono" style={{ fontSize: 12 }}>
                  {row.repository_full_name}
                </span>
              ) : (
                <span className="stat-hint">unknown</span>
              ),
          },
          {
            header: "Ref",
            render: (row) =>
              row.deployment_ref ? (
                <span className="mono" style={{ fontSize: 12 }}>
                  {row.deployment_ref}
                </span>
              ) : row.pr_number !== null ? (
                <span className="mono" style={{ fontSize: 12 }}>
                  PR #{row.pr_number}
                </span>
              ) : (
                <span className="stat-hint">—</span>
              ),
          },
          {
            header: "Commits",
            hideSmall: true,
            render: (row) =>
              row.commit_shas.length === 0 ? (
                <span className="stat-hint">none</span>
              ) : (
                <span className="mono" style={{ fontSize: 12 }} title={row.commit_shas.join(", ")}>
                  {shortSha(row.commit_shas[0])}
                  {row.commit_shas.length > 1 ? ` +${row.commit_shas.length - 1}` : ""}
                </span>
              ),
          },
          {
            header: "Actor",
            render: (row) =>
              row.actor_login || <span className="stat-hint">unknown</span>,
          },
          { header: "Status", render: (row) => <Badge value={row.status} /> },
        ]}
        rows={events}
        rowKey={(row) => row.id}
        loading={deployments.loading}
        error={deployments.error}
        onRetry={deployments.reload}
        emptyTitle="No deployment events match this filter"
        emptyBody="Only signature-verified push, pull-request and deployment deliveries appear here. Clear the filters, or check the webhook delivery settings under Integrations."
      />

      <p className="stat-hint" style={{ marginBottom: 0 }}>
        The API returns the newest {WINDOW_SIZE} events for this filter and has no cursor on this
        endpoint, so there is no older page to fetch. Webhook events carry no service or incident
        reference, so no cross-link is offered here.
      </p>
    </>
  );
}
