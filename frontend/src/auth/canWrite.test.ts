import { describe, expect, it } from "vitest";
import { canReadRawTelemetry, canWrite } from "./AuthContext";
import type { Role } from "../lib/types";

/**
 * The client permission map must not drift from the server's RBAC, otherwise the
 * UI offers a button that always returns 403. These tables are transcribed from
 * backend/app/core/permissions.py (ROLE_PERMISSIONS) — if that file changes, this
 * test has to change with it.
 */

type Area = "services" | "alerts" | "incidents" | "integrations" | "ai";

const AREAS: Area[] = ["services", "alerts", "incidents", "integrations", "ai"];

const SERVER_WRITE_PERMISSION: Record<Area, string> = {
  services: "services:write",
  alerts: "alerts:write",
  incidents: "incidents:write",
  integrations: "integrations:write",
  ai: "ai:run",
};

const ROLES: Role[] = ["owner", "admin", "engineer", "security_analyst", "viewer"];

/** Write permissions granted per role on the server (read-only ones omitted). */
const SERVER_WRITES: Record<Role, string[]> = {
  owner: [
    "services:write",
    "alerts:write",
    "incidents:write",
    "integrations:write",
    "ai:run",
  ],
  admin: [
    "services:write",
    "alerts:write",
    "incidents:write",
    "integrations:write",
    "ai:run",
  ],
  engineer: ["services:write", "alerts:write", "incidents:write", "ai:run"],
  security_analyst: ["alerts:write", "incidents:write"],
  viewer: [],
};

/** ALERTS_WRITE holders on the server. */
const SERVER_ALERTS_WRITE: Role[] = ["owner", "admin", "engineer", "security_analyst"];
/** INCIDENTS_WRITE holders on the server. */
const SERVER_INCIDENTS_WRITE: Role[] = ["owner", "admin", "engineer", "security_analyst"];

describe("canWrite", () => {
  it.each(ROLES.flatMap((role) => AREAS.map((area) => [role, area] as const)))(
    "%s / %s matches the server permission table",
    (role, area) => {
      const expected = SERVER_WRITES[role].includes(SERVER_WRITE_PERMISSION[area]);
      expect(canWrite(role, area)).toBe(expected);
    },
  );

  it("mirrors ALERTS_WRITE for the alerts area", () => {
    for (const role of ROLES) {
      expect(canWrite(role, "alerts")).toBe(SERVER_ALERTS_WRITE.includes(role));
    }
  });

  it("mirrors INCIDENTS_WRITE for the incidents area", () => {
    for (const role of ROLES) {
      expect(canWrite(role, "incidents")).toBe(SERVER_INCIDENTS_WRITE.includes(role));
    }
  });

  it("denies every area when there is no workspace role", () => {
    for (const area of AREAS) {
      expect(canWrite(null, area)).toBe(false);
    }
  });

  it("keeps a security analyst out of service, integration and AI writes", () => {
    expect(canWrite("security_analyst", "services")).toBe(false);
    expect(canWrite("security_analyst", "integrations")).toBe(false);
    expect(canWrite("security_analyst", "ai")).toBe(false);
    expect(canWrite("security_analyst", "alerts")).toBe(true);
  });

  it("gives an engineer no integration write", () => {
    expect(canWrite("engineer", "integrations")).toBe(false);
    expect(canWrite("engineer", "incidents")).toBe(true);
  });

  it("gives a viewer no write at all", () => {
    for (const area of AREAS) {
      expect(canWrite("viewer", area)).toBe(false);
    }
  });
});

describe("canReadRawTelemetry", () => {
  it("matches TELEMETRY_READ_RAW: every role except viewer", () => {
    expect(canReadRawTelemetry(null)).toBe(false);
    expect(canReadRawTelemetry("viewer")).toBe(false);
    for (const role of ROLES.filter((candidate) => candidate !== "viewer")) {
      expect(canReadRawTelemetry(role)).toBe(true);
    }
  });
});
