import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import AlertsPage from "./AlertsPage";
import { api, ApiError } from "../lib/api";
import type { Alert, CursorPage } from "../lib/types";

// The page is only interesting with a real network mocked out; keep the real
// ApiError/describeError so the error copy is produced by production code.
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: vi.fn() };
});

// A signed-in engineer in one workspace, without standing up AuthProvider.
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    workspace: { id: "ws-1", name: "Acme", role: "engineer" },
    role: "engineer",
  }),
  canWrite: () => true,
}));

const apiMock = vi.mocked(api);

type AlertsResponder = () => Promise<CursorPage<Alert>>;

/** Answers the rules/services/members lookups and delegates the alert queue. */
function installApi(alerts: AlertsResponder): void {
  apiMock.mockImplementation(
    ((path: string) => {
      if (path.includes("/alert-rules")) return Promise.resolve([]);
      if (path.includes("/members")) return Promise.resolve([]);
      if (path.includes("/services")) {
        return Promise.resolve({ items: [], next_cursor: null, has_more: false });
      }
      if (path.includes("/alerts?")) return alerts();
      return Promise.reject(new Error(`unexpected API path: ${path}`));
    }) as unknown as typeof api,
  );
}

const emptyQueue: CursorPage<Alert> = { items: [], next_cursor: null, has_more: false };

const alert = (overrides: Partial<Alert> = {}): Alert => ({
  id: "alert-1",
  workspace_id: "ws-1",
  rule_id: "rule-1",
  rule_name: "Checkout error rate",
  service_id: "svc-1",
  service_name: "checkout-api",
  incident_id: null,
  status: "firing",
  severity: "critical",
  title: "Checkout error rate above 2%",
  description: "Error rate has breached the rule for 10 minutes.",
  trigger_value: 0.071,
  threshold: 0.02,
  window_seconds: 600,
  occurrence_count: 3,
  first_seen_at: "2026-12-05T10:00:00Z",
  last_seen_at: "2026-12-05T10:10:00Z",
  acknowledged_at: null,
  muted_until: null,
  resolved_at: null,
  notified_at: null,
  notified_channels: [],
  created_at: "2026-12-05T10:00:00Z",
  ...overrides,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <AlertsPage />
    </MemoryRouter>,
  );
}

describe("AlertsPage", () => {
  it("shows the queue skeleton while the first page is in flight", () => {
    installApi(() => new Promise<CursorPage<Alert>>(() => {}));

    const { container } = renderPage();

    expect(screen.getByRole("heading", { name: "Alerts", level: 1 })).toBeInTheDocument();
    const loading = container.querySelector(".table-loading");
    expect(loading).not.toBeNull();
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No alerts in this view")).not.toBeInTheDocument();
  });

  it("shows the empty state with filter guidance when the queue is empty", async () => {
    installApi(() => Promise.resolve(emptyQueue));

    renderPage();

    expect(await screen.findByText("No alerts in this view")).toBeInTheDocument();
    expect(screen.getByText(/Adjust the status or severity filter/)).toBeInTheDocument();
    expect(screen.queryByText("Could not load this view")).not.toBeInTheDocument();
  });

  it("shows the error state, the server message and a retry action when the queue fails", async () => {
    installApi(() =>
      Promise.reject(new ApiError(500, "Queue exploded", "internal_error", null, "req-123")),
    );

    renderPage();

    const failures = await screen.findAllByText("Could not load this view");
    // Only the alert queue failed; the rules table loaded fine.
    expect(failures).toHaveLength(1);
    expect(screen.getByText("Queue exploded (request req-123)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("renders a firing alert with its deduplicated occurrence count", async () => {
    installApi(() => Promise.resolve({ items: [alert()], next_cursor: null, has_more: false }));

    renderPage();

    expect(await screen.findByText("Checkout error rate above 2%")).toBeInTheDocument();
    expect(screen.getByText("×3")).toBeInTheDocument();
    expect(screen.getByText("checkout-api")).toBeInTheDocument();
    expect(screen.queryByText("No alerts in this view")).not.toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringContaining("/workspaces/ws-1/alerts?limit=25"),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});
