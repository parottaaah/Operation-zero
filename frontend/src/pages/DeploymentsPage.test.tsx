import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DeploymentsPage from "./DeploymentsPage";
import { api, ApiError } from "../lib/api";
import type { DeploymentContext, WebhookEvent } from "../lib/types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: vi.fn() };
});

const authState = vi.hoisted(() => ({ role: "engineer" as string }));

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

const webhookConfig = {
  webhook_url: "http://localhost:8000/api/v1/webhooks/github",
  content_type: "application/json",
  events: ["push", "pull_request", "deployment", "deployment_status"],
  secret_configured: true,
};

const event = (overrides: Partial<WebhookEvent> = {}): WebhookEvent => ({
  id: "evt-1",
  provider: "github",
  event_type: "deployment_status",
  action: "created",
  status: "verified",
  signature_verified: true,
  repository_full_name: "example-org/checkout-api",
  commit_shas: ["9f2c1ab7d3ff"],
  pr_number: null,
  deployment_ref: "deploy-4821",
  actor_login: "meera.engineer",
  occurred_at: "2026-12-05T09:30:00Z",
  received_at: "2026-12-05T09:30:05Z",
  ...overrides,
});

const context = (events: WebhookEvent[]): DeploymentContext => ({ events, integrations: [] });

type Handlers = {
  deployments?: (path: string) => Promise<DeploymentContext>;
  webhook?: () => Promise<typeof webhookConfig>;
};

function installApi(handlers: Handlers = {}): void {
  apiMock.mockImplementation(
    ((path: string) => {
      if (path.endsWith("/integrations/github/webhook-config")) {
        return handlers.webhook ? handlers.webhook() : Promise.resolve(webhookConfig);
      }
      if (path.includes("/deployments?")) {
        return handlers.deployments
          ? handlers.deployments(path)
          : Promise.resolve(context([event()]));
      }
      return Promise.reject(new Error(`unexpected API path: ${path}`));
    }) as unknown as typeof api,
  );
}

/** Exposes the live query string so URL state is asserted, not inferred. */
function QueryProbe() {
  const [params] = useSearchParams();
  return <div data-testid="query">{params.toString()}</div>;
}

function renderPage(entry = "/deployments") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <DeploymentsPage />
      <QueryProbe />
    </MemoryRouter>,
  );
}

const deploymentCalls = () =>
  apiMock.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("/deployments?"));

/** Last deployment request, without `Array.prototype.at` (lib target is ES2020). */
const lastDeploymentCall = () => {
  const calls = deploymentCalls();
  return calls[calls.length - 1];
};

beforeEach(() => {
  authState.role = "engineer";
  apiMock.mockReset();
});

describe("DeploymentsPage", () => {
  it("shows a loading state while the window is in flight", () => {
    installApi({ deployments: () => new Promise<DeploymentContext>(() => {}) });

    const { container } = renderPage();

    expect(screen.getByRole("heading", { name: "Deployments", level: 1 })).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("deploy-4821")).not.toBeInTheDocument();
  });

  it("renders repository, ref, short sha, actor and status from the payload", async () => {
    installApi();

    renderPage();

    expect(await screen.findByText("example-org/checkout-api")).toBeInTheDocument();
    expect(screen.getByText("deploy-4821")).toBeInTheDocument();
    expect(screen.getByText("9f2c1ab")).toBeInTheDocument(); // 7-char display, full sha in title
    expect(screen.getByText("meera.engineer")).toBeInTheDocument();
    // Scoped to the table: "deployment_status" is also an <option> in the filter.
    const table = screen.getByRole("table");
    expect(within(table).getByText("deployment_status")).toBeInTheDocument();
    expect(within(table).getByText("created")).toBeInTheDocument();
    expect(screen.getByText("1 event in the newest 50 matching this filter")).toBeInTheDocument();
    // No filter supplied: only the window size is sent.
    expect(deploymentCalls()).toEqual([expect.stringContaining("/deployments?limit=50")]);
  });

  it("shows the empty state when the filter matches nothing", async () => {
    installApi({ deployments: () => Promise.resolve(context([])) });

    renderPage();

    expect(await screen.findByText("No deployment events match this filter")).toBeInTheDocument();
    expect(
      screen.getByText(/Only signature-verified push, pull-request and deployment deliveries/),
    ).toBeInTheDocument();
  });

  it("shows the error state and refetches when Try again is pressed", async () => {
    let attempt = 0;
    installApi({
      deployments: () => {
        attempt += 1;
        return attempt === 1
          ? Promise.reject(new ApiError(500, "Deployment query failed", "internal_error", null, "req-7"))
          : Promise.resolve(context([event()]));
      },
    });

    renderPage();

    expect(await screen.findByText("Could not load this view")).toBeInTheDocument();
    expect(screen.getByText("Deployment query failed (request req-7)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("deploy-4821")).toBeInTheDocument();
    expect(attempt).toBe(2);
  });

  it("turns a 404 into the not-in-this-workspace state", async () => {
    installApi({ deployments: () => Promise.reject(new ApiError(404, "workspace not found")) });

    renderPage();

    expect(await screen.findByText("Deployments not found in this workspace")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("stores the repository filter in the URL and drops the previous rows", async () => {
    installApi({
      deployments: (path) =>
        Promise.resolve(
          path.includes("repository=") ? context([]) : context([event()]),
        ),
    });

    renderPage();
    expect(await screen.findByText("deploy-4821")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Repository"), {
      target: { value: "example-org/payments-api" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() =>
      expect(screen.getByTestId("query").textContent).toContain(
        "repository=example-org%2Fpayments-api",
      ),
    );
    expect(await screen.findByText("No deployment events match this filter")).toBeInTheDocument();
    // The remount guard shipped: the unfiltered row must be gone, not merely dimmed.
    expect(screen.queryByText("deploy-4821")).not.toBeInTheDocument();
    expect(lastDeploymentCall()).toContain("repository=example-org%2Fpayments-api");
  });

  it("starts from the URL when a filtered view is pasted in", async () => {
    installApi({
      deployments: () => Promise.resolve(context([event({ id: "evt-2", deployment_ref: "deploy-9000" })])),
    });

    renderPage("/deployments?repository=example-org%2Fcheckout-api&event_type=pull_request");

    expect(await screen.findByText("deploy-9000")).toBeInTheDocument();
    expect(screen.getByLabelText("Repository")).toHaveValue("example-org/checkout-api");
    expect(screen.getByLabelText("Event type")).toHaveValue("pull_request");
    expect(deploymentCalls()[0]).toContain("repository=example-org%2Fcheckout-api");
    expect(deploymentCalls()[0]).toContain("event_type=pull_request");
  });

  it("offers only the event types the server's webhook contract emits", async () => {
    installApi();

    renderPage();
    await screen.findByText("deploy-4821");

    const select = screen.getByLabelText("Event type");
    const values = Array.from(select.querySelectorAll("option")).map((option) =>
      option.getAttribute("value"),
    );
    expect(values).toEqual(["", "push", "pull_request", "deployment", "deployment_status"]);
  });

  it("refetches with the event type when the select changes", async () => {
    installApi();

    renderPage();
    await screen.findByText("deploy-4821");

    fireEvent.change(screen.getByLabelText("Event type"), { target: { value: "pull_request" } });

    await waitFor(() =>
      expect(screen.getByTestId("query").textContent).toBe("event_type=pull_request"),
    );
    await waitFor(() => expect(lastDeploymentCall()).toContain("event_type=pull_request"));
  });

  it("clears both filters and restores the unfiltered window", async () => {
    installApi();

    renderPage("/deployments?repository=example-org%2Fcheckout-api&event_type=push");
    await screen.findByText("deploy-4821");

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => expect(screen.getByTestId("query").textContent).toBe(""));
    await waitFor(() => expect(lastDeploymentCall()).toContain("/deployments?limit=50"));
  });
});
