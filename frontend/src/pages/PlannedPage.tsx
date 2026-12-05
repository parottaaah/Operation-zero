import { Link } from "react-router-dom";
import { Card, Notice, PageHeader } from "../components/ui";

/**
 * Screens whose backend endpoints already exist but whose UI is not built yet.
 *
 * These pages are deliberately explicit rather than empty: the control room should
 * never imply it is showing data it is not showing. Delete an entry from `SCREENS`
 * and add a real page the moment that view lands.
 */
type ScreenKey = "security" | "reports" | "settings";

interface ScreenSpec {
  title: string;
  subtitle: string;
  api: string[];
  planned: string[];
}

const SCREENS: Record<ScreenKey, ScreenSpec> = {
  security: {
    title: "Security",
    subtitle: "Security-relevant signals alongside reliability signals.",
    api: [
      "Audit trail at GET /workspaces/{id}/audit-events",
      "Redaction reporting on every stored log event",
      "Role-based access control per workspace",
    ],
    planned: [
      "Audit explorer with actor, action and outcome filters",
      "Redaction volume trend per service",
      "Suspicious-ingestion and auth-failure views",
    ],
  },
  reports: {
    title: "Reports",
    subtitle: "Post-incident reports generated from stored evidence.",
    api: [
      "POST /incidents/{id}/reports (Markdown and PDF)",
      "GET /incidents/{id}/reports for the generated artefacts",
      "Redaction level recorded per report",
    ],
    planned: [
      "Report list per incident with generated-at and size",
      "Download and share links",
      "Follow-up action tracking carried into the next incident",
    ],
  },
  settings: {
    title: "Settings",
    subtitle: "Workspace membership, roles and data-retention policy.",
    api: [
      "GET/PATCH /workspaces/{id} for name, timezone and retention windows",
      "GET/POST/PATCH members with role ranking enforced server-side",
      "Audit retention, telemetry retention and AI retention configured separately",
    ],
    planned: [
      "Member management UI with invitation state",
      "Retention controls with an explicit data-processing acknowledgement",
      "Ingestion key rotation with a single-view plaintext reveal",
    ],
  },
};

export default function PlannedPage({ screen }: { screen: ScreenKey }) {
  const spec = SCREENS[screen];

  return (
    <div className="page">
      <PageHeader title={spec.title} subtitle={spec.subtitle} />
      <Notice tone="info">
        This screen is not built yet. The endpoints behind it are implemented and tested; only the
        interface is missing. Nothing on this page is mocked data.
      </Notice>
      <div className="grid cols-2">
        <Card title="Already available over the API">
          <ul className="plain-list">
            {spec.api.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Card>
        <Card title="Planned for this screen">
          <ul className="plain-list">
            {spec.planned.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="Working views today">
        <p style={{ margin: 0 }}>
          <Link to="/">Overview</Link>, <Link to="/services">Services</Link>,{" "}
          <Link to="/logs">Logs</Link>, <Link to="/alerts">Alerts</Link>,{" "}
          <Link to="/incidents">Incidents</Link>, <Link to="/integrations">Integrations</Link> and{" "}
          <Link to="/deployments">Deployments</Link> are implemented end to end, including the
          service detail and health history, the ingestion-key reveal, the log explorer, the alert
          queue, the incident room with its timeline, evidence and AI panel, the GitHub connection
          flow and the deployment-context table.
        </p>
      </Card>
    </div>
  );
}

export type { ScreenKey };
