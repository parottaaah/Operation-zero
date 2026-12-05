import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { canWrite, useAuth } from "../auth/AuthContext";
import { Toasts } from "../components/Toasts";
import {
  Badge,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Notice,
  PageHeader,
  Spinner,
  Stat,
} from "../components/ui";
import { useAsync } from "../hooks/useAsync";
import { useCursorPage } from "../hooks/useCursorPage";
import { useToasts } from "../hooks/useToasts";
import { api, ApiError, describeError } from "../lib/api";
import { formatNumber, formatPercent, formatRelative, formatTimestamp } from "../lib/format";
import type {
  Alert,
  CursorPage,
  HealthResult,
  IncidentSummary,
  Service,
  ServiceHealth,
} from "../lib/types";

/**
 * Service detail and health history (PRD OZ2).
 *
 * Everything here comes from three read endpoints plus the two existing cursor
 * queues, all scoped to one workspace:
 *   GET /workspaces/{id}/services/{serviceId}/health?hours=&limit=
 *   GET /workspaces/{id}/alerts?service_id=…&cursor=…
 *   GET /workspaces/{id}/incidents?service_id=…&cursor=…
 *
 * The health endpoint has no cursor: it returns a bounded window (`hours`) capped
 * by `limit`, plus the availability and p95 computed server-side over that window.
 * The screen offers those controls instead of inventing client-side paging.
 *
 * A cross-tenant id deliberately returns 404 rather than 403, so a 404 here is the
 * "not in this workspace" state, not a transient failure.
 */

/** Window sizes accepted by `hours` (backend clamps to 1..168). */
const WINDOWS = [6, 24, 72, 168];
/** Page sizes accepted by `limit` (backend clamps to 1..500). */
const PAGE_SIZES = [25, 50, 100, 200];

interface RunCheckResponse {
  result: HealthResult;
  service_status: Service["status"];
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export default function ServiceDetailPage() {
  const { serviceId = "" } = useParams<{ serviceId: string }>();
  const { workspace, role } = useAuth();
  const { toasts, notify } = useToasts();

  const workspaceId = workspace?.id ?? "";
  const writable = canWrite(role, "services");

  const [hours, setHours] = useState(24);
  const [limit, setLimit] = useState(50);
  const [busy, setBusy] = useState<"run" | "toggle" | null>(null);

  const health = useAsync<ServiceHealth>(
    (signal) =>
      api<ServiceHealth>(
        `/workspaces/${workspaceId}/services/${serviceId}/health?hours=${hours}&limit=${limit}`,
        { signal },
      ),
    [workspaceId, serviceId, hours, limit],
  );

  // useAsync keeps the previous payload while the next request is in flight, so an
  // in-progress navigation must be able to tell whose data it is holding.
  const summary = health.data && health.data.service.id === serviceId ? health.data : null;
  const service = summary?.service ?? null;

  const runCheck = async () => {
    setBusy("run");
    try {
      const outcome = await api<RunCheckResponse>(
        `/workspaces/${workspaceId}/services/${serviceId}/health-check/run`,
        { method: "POST" },
      );
      notify(
        `Check finished: ${outcome.result.status} · service ${outcome.service_status}`,
      );
      health.reload();
    } catch (cause) {
      notify(describeError(cause), "error");
    } finally {
      setBusy(null);
    }
  };

  const toggleHealthCheck = async () => {
    const config = service?.health_check;
    if (!config) return;
    setBusy("toggle");
    try {
      await api(`/workspaces/${workspaceId}/services/${serviceId}/health-check`, {
        method: "PUT",
        body: {
          url: config.url,
          method: config.method,
          expected_status_codes: config.expected_status_codes,
          interval_seconds: config.interval_seconds,
          timeout_seconds: config.timeout_seconds,
          failure_threshold: config.failure_threshold,
          recovery_threshold: config.recovery_threshold,
          enabled: !config.enabled,
        },
      });
      notify(config.enabled ? "Health check disabled" : "Health check enabled");
      health.reload();
    } catch (cause) {
      notify(describeError(cause), "error");
    } finally {
      setBusy(null);
    }
  };

  if (health.error && isNotFound(health.error)) {
    return (
      <div className="page">
        <PageHeader title="Service" subtitle="This service is not available here." />
        <EmptyState
          title="Service not found in this workspace"
          action={
            <Link className="btn" to="/services">
              Back to services
            </Link>
          }
        >
          The API returns 404 for a service that does not exist or belongs to another workspace, so
          no cross-tenant data is revealed. Check the id, or that your account is a member of the
          right workspace.
        </EmptyState>
      </div>
    );
  }

  if (health.error) {
    return (
      <div className="page">
        <PageHeader title="Service" subtitle="This service could not be loaded." />
        <ErrorState error={health.error} onRetry={health.reload} />
        <p className="stat-hint">
          <Link to="/services">Back to services</Link>
        </p>
      </div>
    );
  }

  if (!summary || !service) {
    return (
      <div className="page">
        <PageHeader title="Service" subtitle="Loading the service health window…" />
        <LoadingBlock lines={8} />
      </div>
    );
  }

  const config = service.health_check;
  const results = summary.results;

  return (
    <div className="page">
      <PageHeader
        title={service.name}
        subtitle={`${service.environment} · ${service.owner_team || "no owner team"} · ingestion key …${service.ingestion_key_last4}`}
        actions={
          <div className="btn-group">
            <Link className="btn ghost" to="/services">
              ← Services
            </Link>
            <button type="button" className="btn" onClick={health.reload}>
              Refresh
            </button>
            {writable && config && (
              <button
                type="button"
                className="btn"
                onClick={toggleHealthCheck}
                disabled={busy !== null}
              >
                {busy === "toggle" ? <Spinner /> : null}
                {config.enabled ? "Disable health check" : "Enable health check"}
              </button>
            )}
            {writable && config && (
              <button
                type="button"
                className="btn primary"
                onClick={runCheck}
                disabled={busy !== null}
              >
                {busy === "run" ? <Spinner /> : null}
                Run check now
              </button>
            )}
          </div>
        }
      />

      <div className="row" style={{ gap: 8, marginBottom: 14, flexWrap: "wrap" }} aria-live="polite">
        <Badge value={service.status} />
        <Badge value={service.environment} className="plain" />
        <Badge
          value={config ? (config.enabled ? "health check enabled" : "health check disabled") : "no health check"}
          className="plain"
        />
        {!writable && <Badge value="read-only role" className="plain" />}
      </div>

      {service.description && (
        <p className="stat-hint" style={{ marginTop: 0, marginBottom: 14 }}>
          {service.description}
        </p>
      )}

      <div className="grid cols-4" style={{ marginBottom: 14 }}>
        <Stat
          label={`Availability · ${hours}h`}
          value={summary.availability === null ? "—" : formatPercent(summary.availability)}
          hint={`${results.length} result${results.length === 1 ? "" : "s"} in the returned window`}
        />
        <Stat
          label="p95 latency"
          value={summary.p95_latency_ms === null ? "—" : `${formatNumber(summary.p95_latency_ms)} ms`}
          hint="Computed by the API over the same window"
        />
        <Stat
          label="Last checked"
          value={formatRelative(service.last_checked_at)}
          hint={formatTimestamp(service.last_checked_at)}
        />
        <Stat
          label="Consecutive failures"
          value={config ? config.consecutive_failures : "—"}
          hint={
            config
              ? `Recovers after ${config.recovery_threshold} pass${config.recovery_threshold === 1 ? "" : "es"}`
              : "Not configured for this service"
          }
        />
      </div>

      <div className="split">
        <div className="stack">
          <Card
            title="Health history"
            action={
              <span className="stat-hint">
                {results.length} of at most {limit} results · newest first
              </span>
            }
          >
            <div className="filter-bar" style={{ marginBottom: 12 }}>
              <Field label="Window" hint="The API accepts 1–168 hours.">
                <select
                  className="select"
                  value={hours}
                  onChange={(event) => setHours(Number(event.target.value))}
                >
                  {WINDOWS.map((option) => (
                    <option key={option} value={option}>
                      last {option}h
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Max results" hint="The API returns a single bounded page.">
                <select
                  className="select"
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                >
                  {PAGE_SIZES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <DataTable
              columns={[
                { header: "Result", render: (row) => <Badge value={row.status} /> },
                {
                  // The API field is `effective_status`: the service status that this
                  // result produced once thresholds were applied. It can differ from
                  // the result itself, so it is named after the field, not "status".
                  header: "Effective status",
                  render: (row) => <Badge value={row.effective_status} className="plain" />,
                },
                {
                  header: "Code",
                  numeric: true,
                  render: (row) => (row.status_code === null ? "—" : row.status_code),
                },
                {
                  header: "Latency",
                  numeric: true,
                  render: (row) =>
                    row.latency_ms === null ? "—" : `${formatNumber(row.latency_ms)} ms`,
                },
                {
                  header: "Error",
                  hideSmall: true,
                  render: (row) =>
                    row.error_kind || row.error_message ? (
                      <span className="mono" style={{ fontSize: 11.5 }}>
                        {row.error_kind || "error"}
                        {row.error_message ? ` · ${row.error_message}` : ""}
                      </span>
                    ) : (
                      <span className="stat-hint">none</span>
                    ),
                },
                {
                  header: "Checked at",
                  render: (row) => (
                    <span title={formatTimestamp(row.checked_at)}>
                      {formatRelative(row.checked_at)}
                    </span>
                  ),
                },
              ]}
              rows={results}
              rowKey={(row) => row.id}
              loading={health.loading}
              error={null}
              emptyTitle="No health results in this window"
              emptyBody={`Nothing was measured in the last ${hours}h. Widen the window, or run a check now if this service has a health check configured.`}
            />
          </Card>
        </div>

        <div className="stack">
          <Card title="Health check">
            {config ? (
              <div className="stack" style={{ gap: 8 }}>
                <div className="mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                  {config.method} {config.url}
                </div>
                <div className="stat-hint">
                  every {config.interval_seconds}s · timeout {config.timeout_seconds}s · expects{" "}
                  {config.expected_status_codes.join(", ")}
                </div>
                <div className="stat-hint">
                  fails after {config.failure_threshold} consecutive failure
                  {config.failure_threshold === 1 ? "" : "s"} · recovers after{" "}
                  {config.recovery_threshold} pass{config.recovery_threshold === 1 ? "" : "es"}
                </div>
                <div className="stat-hint">
                  {config.consecutive_successes} consecutive passes · {config.consecutive_failures}{" "}
                  consecutive failures
                </div>
                {config.last_error && <Notice tone="warn">{config.last_error}</Notice>}
                <div>
                  <Badge value={config.enabled ? "enabled" : "disabled"} className="plain" />
                </div>
              </div>
            ) : (
              <EmptyState title="No health check configured">
                This service has no HTTP health check, so there is no history to show and the API
                rejects <span className="mono">run</span> for it. Configure one from the services
                list when you are ready to monitor it.
              </EmptyState>
            )}
          </Card>

          <Card title="Ingestion">
            <div className="stat-hint">
              Key ending …{service.ingestion_key_last4} · created {formatTimestamp(service.created_at)}
            </div>
            <p className="stat-hint" style={{ marginBottom: 0 }}>
              Log events for this service are queried from the log explorer, which filters by
              service server-side.
            </p>
          </Card>
        </div>
      </div>

      <ServiceActivity
        key={`${workspaceId}|${serviceId}`}
        workspaceId={workspaceId}
        serviceId={serviceId}
      />

      <Toasts toasts={toasts} />
    </div>
  );
}

/**
 * Alerts and incidents raised for this service, each filtered server-side by
 * `service_id` and walked with the shared cursor hook.
 *
 * Keyed by workspace + service in the parent: `useCursorPage` caches pages by index
 * and must be remounted when the filter changes, otherwise the previous service's
 * rows would be reused from cache.
 */
function ServiceActivity({ workspaceId, serviceId }: { workspaceId: string; serviceId: string }) {
  const alerts = useCursorPage<Alert>((cursor, signal) => {
    const query = new URLSearchParams({ limit: "10", service_id: serviceId });
    if (cursor) query.set("cursor", cursor);
    return api<CursorPage<Alert>>(`/workspaces/${workspaceId}/alerts?${query}`, { signal });
  });

  const incidents = useCursorPage<IncidentSummary>((cursor, signal) => {
    const query = new URLSearchParams({ limit: "10", service_id: serviceId });
    if (cursor) query.set("cursor", cursor);
    return api<CursorPage<IncidentSummary>>(
      `/workspaces/${workspaceId}/incidents?${query}`,
      { signal },
    );
  });

  return (
    <div className="grid cols-2" style={{ marginTop: 14 }}>
      <Card
        title="Recent alerts"
        action={
          <span className="stat-hint">
            {alerts.items ? `${alerts.items.length} shown` : ""}
            {alerts.hasOlder ? " · more available" : ""}
          </span>
        }
      >
        <DataTable
          columns={[
            {
              header: "Alert",
              render: (row) => (
                <div>
                  <strong>{row.title}</strong>
                  <div className="stat-hint">{row.rule_name ?? "rule removed"}</div>
                </div>
              ),
            },
            { header: "Severity", render: (row) => <Badge value={row.severity} /> },
            { header: "Status", render: (row) => <Badge value={row.status} /> },
            {
              header: "Last seen",
              render: (row) => (
                <span title={formatTimestamp(row.last_seen_at)}>
                  {formatRelative(row.last_seen_at)}
                </span>
              ),
            },
          ]}
          rows={alerts.items}
          rowKey={(row) => row.id}
          loading={alerts.loading}
          error={alerts.error}
          onRetry={alerts.reload}
          emptyTitle="No alerts for this service"
          emptyBody="Rules only fire when their metric breaches, so an empty queue is a real result."
        />
        <div className="pagination">
          <div className="btn-group">
            <button
              type="button"
              className="btn ghost small"
              onClick={alerts.goNewer}
              disabled={!alerts.hasNewer || alerts.loading}
            >
              ← Newer
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={alerts.goOlder}
              disabled={!alerts.hasOlder || alerts.loading}
            >
              Older →
            </button>
            <Link className="btn ghost small" to="/alerts">
              Alert queue
            </Link>
          </div>
        </div>
      </Card>

      <Card
        title="Recent incidents"
        action={
          <span className="stat-hint">
            {incidents.items ? `${incidents.items.length} shown` : ""}
            {incidents.hasOlder ? " · more available" : ""}
          </span>
        }
      >
        <DataTable
          columns={[
            {
              header: "Incident",
              render: (row) => <Link to={`/incidents/${row.id}`}>{row.title}</Link>,
            },
            { header: "Severity", render: (row) => <Badge value={row.severity} /> },
            { header: "Status", render: (row) => <Badge value={row.status} /> },
            {
              header: "Detected",
              render: (row) => (
                <span title={formatTimestamp(row.detected_at)}>
                  {formatRelative(row.detected_at)}
                </span>
              ),
            },
          ]}
          rows={incidents.items}
          rowKey={(row) => row.id}
          loading={incidents.loading}
          error={incidents.error}
          onRetry={incidents.reload}
          emptyTitle="No incidents for this service"
          emptyBody="Incidents are opened from alerts or by hand; none reference this service yet."
        />
        <div className="pagination">
          <div className="btn-group">
            <button
              type="button"
              className="btn ghost small"
              onClick={incidents.goNewer}
              disabled={!incidents.hasNewer || incidents.loading}
            >
              ← Newer
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={incidents.goOlder}
              disabled={!incidents.hasOlder || incidents.loading}
            >
              Older →
            </button>
            <Link className="btn ghost small" to="/incidents">
              Incident queue
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}
