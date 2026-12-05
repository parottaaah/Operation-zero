import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationsPage from "./IntegrationsPage";
import { api, ApiError } from "../lib/api";
import type { Integration } from "../lib/types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: vi.fn() };
});

// Only `useAuth` is stubbed; `canWrite` stays real so the gating tests exercise the
// shipped role matrix.
const authState = vi.hoisted(() => ({ role: "admin" as string }));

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

/**
 * Markers, not credentials: the test asserts the UI never renders the encrypted
 * token column or the pending-flow state, so the values must be findable in the
 * payload and absent from the DOM.
 */
const SECRET_MARKER = "SECRET_MARKER_MUST_NOT_RENDER";
const STATE_MARKER = "STATE_MARKER_MUST_NOT_RENDER";

const integration = (overrides: Partial<Integration> = {}): Integration => ({
  id: "int-1",
  provider: "github",
  status: "connected",
  external_account: "meera-engineer",
  external_account_id: "4242",
  repository_full_name: "example-org/checkout-api",
  repository_id: "9001",
  scopes: ["read:user", "repo:status"],
  config: { default_branch: "main", private: true },
  connected_at: "2026-12-04T10:00:00Z",
  revoked_at: null,
  last_event_at: "2026-12-05T09:00:00Z",
  last_error: "",
  created_at: "2026-12-04T09:59:00Z",
  ...overrides,
});

const webhookConfig = {
  webhook_url: "http://localhost:8000/api/v1/webhooks/github",
  content_type: "application/json",
  events: ["push", "pull_request", "deployment", "deployment_status"],
  secret_configured: true,
};

const connectResponse = {
  integration_id: "int-2",
  authorize_url: "https://github.example.test/login/oauth/authorize?client_id=test-client",
  scopes: ["read:user", "repo:status"],
  data_processing_notice: "OPERATION ZERO reads repository metadata only.",
};

type Handlers = {
  list?: () => Promise<Integration[]>;
  webhook?: () => Promise<typeof webhookConfig>;
  connect?: () => Promise<typeof connectResponse>;
  test?: () => Promise<Record<string, unknown>>;
  revoke?: () => Promise<{ message: string }>;
};

function installApi(handlers: Handlers = {}): void {
  apiMock.mockImplementation(
    ((path: string, options?: { method?: string }) => {
      const method = options?.method ?? "GET";
      if (path.endsWith("/integrations/github/webhook-config")) {
        return handlers.webhook ? handlers.webhook() : Promise.resolve(webhookConfig);
      }
      if (path.endsWith("/integrations/github/connect")) {
        return handlers.connect ? handlers.connect() : Promise.resolve(connectResponse);
      }
      if (path.endsWith("/test")) {
        return handlers.test ? handlers.test() : Promise.resolve({ ok: true, account: "meera-engineer" });
      }
      if (method === "DELETE") {
        return handlers.revoke ? handlers.revoke() : Promise.resolve({ message: "integration revoked" });
      }
      if (path.endsWith("/integrations")) {
        return handlers.list ? handlers.list() : Promise.resolve([integration()]);
      }
      return Promise.reject(new Error(`unexpected API path: ${path}`));
    }) as unknown as typeof api,
  );
}

function renderPage(entry = "/integrations") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <IntegrationsPage />
    </MemoryRouter>,
  );
}

const deleteCalls = () => apiMock.mock.calls.filter(([, options]) => options?.method === "DELETE");

beforeEach(() => {
  authState.role = "admin";
  apiMock.mockReset();
});

describe("IntegrationsPage", () => {
  it("shows a loading state while the list is in flight", () => {
    installApi({ list: () => new Promise<Integration[]>(() => {}) });

    const { container } = renderPage();

    expect(screen.getByRole("heading", { name: "Integrations", level: 1 })).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("example-org/checkout-api")).not.toBeInTheDocument();
  });

  it("renders provider, status, repository, granted scopes and the webhook contract", async () => {
    installApi();

    renderPage();

    expect(await screen.findByText("example-org/checkout-api")).toBeInTheDocument();
    expect(screen.getByText("meera-engineer")).toBeInTheDocument();
    // Granted scopes come from IntegrationOut.scopes and are shown one per badge.
    expect(screen.getByText("read:user")).toBeInTheDocument();
    expect(screen.getByText("repo:status")).toBeInTheDocument();
    expect(screen.getAllByText("connected").length).toBeGreaterThan(0);
    // Webhook contract from the dedicated read endpoint.
    expect(
      await screen.findByText("http://localhost:8000/api/v1/webhooks/github"),
    ).toBeInTheDocument();
    expect(screen.getByText("deployment_status")).toBeInTheDocument();
    expect(screen.getByText("secret configured")).toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringContaining("/workspaces/ws-1/integrations"),
      expect.anything(),
    );
  });

  it("never renders the encrypted token column or the untyped config dict", async () => {
    installApi({
      list: () =>
        Promise.resolve([
          integration({
            status: "pending",
            connected_at: null,
            // Both of these exist in real payloads; neither may reach the DOM.
            secret_encrypted: SECRET_MARKER,
            config: { oauth_state: STATE_MARKER, requested_repository: "example-org/checkout-api" },
          } as Partial<Integration>),
        ]),
    });

    const { container } = renderPage();

    expect(await screen.findByText("example-org/checkout-api")).toBeInTheDocument();
    expect(container.innerHTML).not.toContain(SECRET_MARKER);
    expect(container.innerHTML).not.toContain(STATE_MARKER);
    expect(screen.queryByText(SECRET_MARKER)).not.toBeInTheDocument();
    expect(screen.queryByText(STATE_MARKER)).not.toBeInTheDocument();
  });

  it("shows the empty state when no integration exists", async () => {
    installApi({ list: () => Promise.resolve([]) });

    renderPage();

    expect(await screen.findByText("No integrations connected")).toBeInTheDocument();
    expect(screen.getByText(/Connect a repository above/)).toBeInTheDocument();
  });

  it("shows the error state and refetches when Try again is pressed", async () => {
    let attempt = 0;
    installApi({
      list: () => {
        attempt += 1;
        return attempt === 1
          ? Promise.reject(new ApiError(500, "Integrations query failed", "internal_error", null, "req-4"))
          : Promise.resolve([integration()]);
      },
    });

    renderPage();

    expect(await screen.findByText("Could not load this view")).toBeInTheDocument();
    expect(screen.getByText("Integrations query failed (request req-4)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("example-org/checkout-api")).toBeInTheDocument();
    expect(attempt).toBe(2);
  });

  it("turns a 404 into the not-in-this-workspace state", async () => {
    installApi({ list: () => Promise.reject(new ApiError(404, "workspace not found")) });

    renderPage();

    expect(await screen.findByText("Integrations not found in this workspace")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("requires an explicit confirm before revoking, and does nothing on cancel", async () => {
    installApi();
    renderPage();
    await screen.findByText("example-org/checkout-api");

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this integration?" });
    expect(within(dialog).getByText(/stored token is cleared immediately/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(deleteCalls()).toHaveLength(0);
  });

  it("calls the revoke endpoint once and toasts on success", async () => {
    installApi();
    renderPage();
    await screen.findByText("example-org/checkout-api");

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this integration?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    expect(
      await screen.findByText("Integration revoked; stored credentials were cleared"),
    ).toBeInTheDocument();
    expect(deleteCalls()).toHaveLength(1);
    expect(deleteCalls()[0][0]).toContain("/workspaces/ws-1/integrations/int-1");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the confirm dialog open and toasts when revoke fails", async () => {
    installApi({
      revoke: () => Promise.reject(new ApiError(503, "Revoke backend unavailable")),
    });
    renderPage();
    await screen.findByText("example-org/checkout-api");

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this integration?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    expect(await screen.findByText("Revoke backend unavailable")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Revoke this integration?" })).toBeInTheDocument();
  });

  it("hides connect, test and revoke from a role without INTEGRATIONS_WRITE", async () => {
    authState.role = "engineer"; // INTEGRATIONS_READ only
    installApi();

    renderPage();

    expect(await screen.findByText("example-org/checkout-api")).toBeInTheDocument();
    expect(screen.getByText("read-only role")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start GitHub authorisation/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Test connection" })).not.toBeInTheDocument();
  });

  it("offers connect, test and revoke to a role with INTEGRATIONS_WRITE", async () => {
    authState.role = "admin";
    installApi();

    renderPage();

    expect(await screen.findByText("example-org/checkout-api")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Start GitHub authorisation/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test connection" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
    expect(screen.queryByText("read-only role")).not.toBeInTheDocument();
  });

  it("starts the OAuth flow with the typed repository and links to GitHub", async () => {
    installApi();
    renderPage();
    await screen.findByText("example-org/checkout-api");

    fireEvent.change(screen.getByLabelText("Repository to connect"), {
      target: { value: "example-org/payments-api" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Start GitHub authorisation/ }));

    expect(
      await screen.findByText("OPERATION ZERO reads repository metadata only."),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Continue to GitHub" });
    expect(link).toHaveAttribute("href", connectResponse.authorize_url);

    const connectCall = apiMock.mock.calls.find(([path]) =>
      String(path).endsWith("/integrations/github/connect"),
    );
    expect(connectCall?.[1]).toMatchObject({
      method: "POST",
      body: { repository_full_name: "example-org/payments-api" },
    });
  });

  it("reports the GitHub callback outcome that the redirect carries", async () => {
    installApi();

    const { unmount } = renderPage("/integrations?status=connected");
    expect(await screen.findByText(/GitHub authorisation completed/)).toBeInTheDocument();
    unmount();

    renderPage("/integrations?status=error&reason=denied");
    expect(await screen.findByText(/did not complete \(denied\)/)).toBeInTheDocument();
  });
});
