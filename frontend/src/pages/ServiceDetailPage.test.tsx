import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ServiceDetailPage from "./ServiceDetailPage";
import { api, ApiError } from "../lib/api";
import type {
  Alert,
  CursorPage,
  HealthCheck,
  HealthResult,
  IncidentSummary,
  Service,
  ServiceHealth,
} from "../lib/types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: vi.fn() };
});

// Only `useAuth` is replaced. `canWrite` stays the real implementation so the
// gating tests exercise the shipped role matrix, not a stand-in.
const authState = vi.hoisted(() => ({ role: "owner" as string }));

vi.mock("../auth/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      workspace: { id: "ws-1", name: "Acme", role: authState.role },
      role: authState.role,
    }),
  };
});

const apiMock = vi.mocked(api);

const healthCheck = (overrides: Partial<HealthCheck> = {}): HealthCheck => ({
  id: "hc-1",
  service_id: "svc-a",
  url: "https://checkout.example.com/health",
  method: "GET",
  expected_status_codes: [200],
  interval_seconds: 60,
  timeout_seconds: 5,
  failure_threshold: 2,
  recovery_threshold: 1,
  enabled: true,
  consecutive_failures: 0,
  consecutive_successes: 12,
  last_error: "",
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-05T09:00:00Z",
  ...overrides,
});

const service = (overrides: Partial<Service> = {}): Service => ({
  id: "svc-a",
  workspace_id: "ws-1",
  name: "checkout-api",
  slug: "checkout-api",
  environment: "production",
  description: "Card payments and order capture.",
  owner_team: "platform",
  status: "healthy",
  last_checked_at: "2026-12-05T10:00:00Z",
  ingestion_key_last4: "ab12",
  health_check: healthCheck(),
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-05T09:00:00Z",
  ...overrides,
});

const result = (overrides: Partial<HealthResult> = {}): HealthResult => ({
  id: "res-1",
  service_id: "svc-a",
  status: "pass",
  effective_status: "healthy",
  status_code: 200,
  latency_ms: 120,
  error_kind: "",
  error_message: "",
  checked_at: "2026-12-05T10:00:00Z",
  ...overrides,
});

const summary = (overrides: Partial<ServiceHealth> = {}): ServiceHealth => ({
  service: service(),
  results: [result()],
  availability: 0.985,
  p95_latency_ms: 812.4,
  ...overrides,
});

const alert = (overrides: Partial<Alert> = {}): Alert => ({
  id: "alert-1",
  workspace_id: "ws-1",
  rule_id: "rule-1",
  rule_name: "Checkout availability",
  service_id: "svc-a",
  service_name: "checkout-api",
  incident_id: null,
  status: "firing",
  severity: "critical",
  title: "Checkout availability below 99%",
  description: "",
  trigger_value: 0.94,
  threshold: 0.99,
  window_seconds: 600,
  occurrence_count: 1,
  first_seen_at: "2026-12-05T09:30:00Z",
  last_seen_at: "2026-12-05T09:58:00Z",
  acknowledged_at: null,
  muted_until: null,
  resolved_at: null,
  notified_at: null,
  notified_channels: [],
  created_at: "2026-12-05T09:30:00Z",
  ...overrides,
});

const incident = (overrides: Partial<IncidentSummary> = {}): IncidentSummary => ({
  id: "inc-1",
  workspace_id: "ws-1",
  title: "Checkout degradation",
  status: "investigating",
  severity: "critical",
  service_id: "svc-a",
  service_name: "checkout-api",
  owner_id: null,
  owner_label: null,
  detected_at: "2026-12-05T09:35:00Z",
  resolved_at: null,
  closed_at: null,
  created_at: "2026-12-05T09:35:00Z",
  updated_at: "2026-12-05T09:40:00Z",
  ...overrides,
});

const emptyPage = <T,>(): CursorPage<T> => ({ items: [], next_cursor: null, has_more: false });

type Handlers = {
  health?: (path: string) => Promise<ServiceHealth>;
  alerts?: () => Promise<CursorPage<Alert>>;
  incidents?: () => Promise<CursorPage<IncidentSummary>>;
};

function installApi(handlers: Handlers = {}): void {
  apiMock.mockImplementation(
    ((path: string) => {
      if (path.includes("/health?")) {
        return handlers.health ? handlers.health(path) : Promise.resolve(summary());
      }
      if (path.includes("/alerts?")) {
        return handlers.alerts ? handlers.alerts() : Promise.resolve(emptyPage<Alert>());
      }
      if (path.includes("/incidents?")) {
        return handlers.incidents
          ? handlers.incidents()
          : Promise.resolve(emptyPage<IncidentSummary>());
      }
      return Promise.reject(new Error(`unexpected API path: ${path}`));
    }) as unknown as typeof api,
  );
}

function renderAt(serviceId: string) {
  return render(
    <MemoryRouter initialEntries={[`/services/${serviceId}`]}>
      <Routes>
        <Route path="services/:serviceId" element={<ServiceDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  authState.role = "owner";
  apiMock.mockReset();
});

describe("ServiceDetailPage", () => {
  it("shows a loading state instead of an empty page while the window loads", () => {
    installApi({ health: () => new Promise<ServiceHealth>(() => {}) });

    const { container } = renderAt("svc-a");

    expect(screen.getByRole("heading", { name: "Service", level: 1 })).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("checkout-api")).not.toBeInTheDocument();
  });

  it("renders the header, the health stats and the history rows the API returned", async () => {
    installApi({
      health: () =>
        Promise.resolve(
          summary({
            results: [
              result(),
              result({
                id: "res-2",
                status: "timeout",
                effective_status: "down",
                status_code: null,
                latency_ms: null,
                error_kind: "timeout",
                error_message: "request exceeded 5000ms timeout",
                checked_at: "2026-12-05T09:55:00Z",
              }),
            ],
          }),
        ),
      alerts: () => Promise.resolve({ items: [alert()], next_cursor: null, has_more: false }),
      incidents: () => Promise.resolve({ items: [incident()], next_cursor: null, has_more: false }),
    });

    renderAt("svc-a");

    expect(await screen.findByRole("heading", { name: "checkout-api", level: 1 })).toBeInTheDocument();
    // Header facts, all straight from ServiceOut.
    expect(screen.getByText(/production · platform · ingestion key …ab12/)).toBeInTheDocument();
    expect(screen.getAllByText("healthy").length).toBeGreaterThan(0);
    expect(screen.getByText("health check enabled")).toBeInTheDocument();
    // Server-computed window facts.
    expect(screen.getByText("98.5%")).toBeInTheDocument();
    expect(screen.getByText("812.4 ms")).toBeInTheDocument();
    // One pass and one timeout, with the server's message verbatim.
    expect(screen.getByText("120 ms")).toBeInTheDocument();
    expect(screen.getAllByText("timeout").length).toBeGreaterThan(0);
    expect(screen.getByText(/request exceeded 5000ms timeout/)).toBeInTheDocument();
    // Related context, each filtered server-side by service_id.
    expect(await screen.findByText("Checkout availability below 99%")).toBeInTheDocument();
    expect(screen.getByText("Checkout degradation")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Checkout degradation" })).toHaveAttribute(
      "href",
      "/incidents/inc-1",
    );
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringContaining("/workspaces/ws-1/alerts?limit=10&service_id=svc-a"),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringContaining("/workspaces/ws-1/services/svc-a/health?hours=24&limit=50"),
      expect.anything(),
    );
  });

  it("shows an empty-history state and dashes for the stats when nothing was measured", async () => {
    installApi({ health: () => Promise.resolve(summary({ results: [], availability: null, p95_latency_ms: null })) });

    renderAt("svc-a");

    expect(await screen.findByText("No health results in this window")).toBeInTheDocument();
    expect(screen.getByText(/Nothing was measured in the last 24h/)).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("shows the error state with the server message and retries on demand", async () => {
    let attempt = 0;
    installApi({
      health: () => {
        attempt += 1;
        return attempt === 1
          ? Promise.reject(new ApiError(500, "Health query failed", "internal_error", null, "req-9"))
          : Promise.resolve(summary());
      },
    });

    renderAt("svc-a");

    expect(await screen.findByText("Could not load this view")).toBeInTheDocument();
    expect(screen.getByText("Health query failed (request req-9)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "checkout-api", level: 1 })).toBeInTheDocument();
    expect(attempt).toBe(2);
  });

  it("turns a 404 into an explicit not-in-this-workspace state, not an error", async () => {
    installApi({ health: () => Promise.reject(new ApiError(404, "service not found")) });

    renderAt("svc-missing");

    expect(await screen.findByText("Service not found in this workspace")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to services" })).toHaveAttribute("href", "/services");
    // A missing id will not fix itself on retry, so the failure copy must not appear.
    expect(screen.queryByText("Could not load this view")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("never shows the previous service's data while the next one is loading", async () => {
    installApi({
      health: (path) =>
        path.includes("/services/svc-a/")
          ? Promise.resolve(summary())
          : new Promise<ServiceHealth>(() => {}),
      alerts: () => Promise.resolve({ items: [alert()], next_cursor: null, has_more: false }),
    });

    render(
      <MemoryRouter initialEntries={["/services/svc-a"]}>
        <Routes>
          <Route
            path="services/:serviceId"
            element={
              <>
                <Link to="/services/svc-b">switch-service</Link>
                <ServiceDetailPage />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "checkout-api", level: 1 })).toBeInTheDocument();
    expect(await screen.findByText("Checkout availability below 99%")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "switch-service" }));

    // Service A's header, alerts and history must be gone immediately, not after
    // the new response lands.
    await waitFor(() => expect(screen.queryByText("checkout-api")).not.toBeInTheDocument());
    expect(screen.queryByText("Checkout availability below 99%")).not.toBeInTheDocument();
    expect(screen.queryByText("120 ms")).not.toBeInTheDocument();
    expect(screen.getByText(/Loading the service health window/)).toBeInTheDocument();
  });

  it("hides write actions from a role without SERVICES_WRITE and shows them to one with it", async () => {
    authState.role = "security_analyst";
    installApi();
    const { unmount } = renderAt("svc-a");

    expect(await screen.findByRole("heading", { name: "checkout-api", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Run check now/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Disable health check/ })).not.toBeInTheDocument();
    expect(screen.getByText("read-only role")).toBeInTheDocument();
    unmount();

    authState.role = "engineer";
    renderAt("svc-a");

    expect(await screen.findByRole("heading", { name: "checkout-api", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run check now/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Disable health check/ })).toBeInTheDocument();
    expect(screen.queryByText("read-only role")).not.toBeInTheDocument();
  });

  it("offers no write action when the service has no health check configured", async () => {
    installApi({
      health: () => Promise.resolve(summary({ service: service({ health_check: null, status: "unknown" }) })),
    });

    renderAt("svc-a");

    expect(await screen.findByText("No health check configured")).toBeInTheDocument();
    // The API rejects run/toggle for a service without a check, so the buttons are absent.
    expect(screen.queryByRole("button", { name: /Run check now/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /health check/ })).not.toBeInTheDocument();
  });
});
