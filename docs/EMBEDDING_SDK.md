# EMBEDDED REPORTING SDK — API & Architecture

**Package:** `@drp/react-sdk` & `@drp/client` (private, unlicensed, not published to npm yet)
**Framework:** React 19 (the version the workspace is built and tested with), TypeScript 5.9+
**Target Applications:** ERP, CRM, HRM, and internal enterprise portal software
**Last synchronized:** 2026-11-15 against `packages/react-sdk/src`. The 2026-11-10 example used props that do not exist (`onExport`, `filters`, `tenantId` scoping); it is corrected below. Integration guide: [SDK-INTEGRATION-GUIDE.md](SDK-INTEGRATION-GUIDE.md).

---

## 1. Upstream Superset vs. DRP SDK Comparison

| Dimension | Upstream `superset-embedded-sdk` | DRP `@drp/react-sdk` |
|---|---|---|
| **Embedding Mechanism** | `<iframe>` injection into DOM container | Native React component tree rendered directly in host DOM |
| **Supported Embed Views** | Dashboard viewing ONLY | Reports, Dashboards, Studio (designer), Artifact Library and Dataset Manager |
| **Token Acquisition** | `fetchGuestToken: () => Promise<string>` | `getAccessToken: () => string \| Promise<string>`, called before every request |
| **Token Storage** | Guest token passed into iframe query params | Kept in memory only; nothing written to `localStorage`, `sessionStorage` or cookies |
| **Styling & Theming** | Blocked by iframe cross-origin boundary | Host can override the SDK CSS variables (§4) |
| **Failure Containment** | Iframe crash affects only iframe | `<ReportingErrorBoundary>` prevents a host application crash |
| **Event Callbacks** | Restricted postMessage messages via Switchboard | React props: `onSaved` (ReportStudio), `onSave` (ReportDesigner), `onPublished` (DatasetManager / DatasetDesigner), `onOpen` (ArtifactLibrary), `onBack` (viewers) |

---

## 2. Current Public API

```tsx
import { useCallback } from 'react';
import {
  DynamicReportProvider,
  ReportViewer,
  DashboardViewer,
  ReportDesigner,
  DatasetDesigner,
  ReportingErrorBoundary
} from '@drp/react-sdk';
import '@drp/react-sdk/styles.css';

export function AnalyticsPage({ auth, currentArtifactId }: Props) {
  // Keep the token callback stable. A new function on every render
  // makes DynamicReportProvider create a new client and reset SDK state.
  const getToken = useCallback(() => auth.getFreshToken(), [auth]);

  return (
    <ReportingErrorBoundary fallback={<div>Reporting is temporarily unavailable.</div>}>
      <DynamicReportProvider token={getToken} apiUrl="https://reporting.yourcompany.com">
        {/* Published report: viewer with PDF/XLSX export */}
        <ReportViewer artifactId={currentArtifactId} />

        {/* Published dashboard: widgets with cross-filtering */}
        <DashboardViewer dashboardId={currentArtifactId} />

        {/* Report and dashboard designer (opens the Studio) */}
        <ReportDesigner onSave={(id) => console.log(`Saved draft ${id}`)} />

        {/* Data Engineer dataset curation (SQL metadata mode only) */}
        <DatasetDesigner onPublished={(id, version) => console.log(`Published ${id} v${version}`)} />
      </DynamicReportProvider>
    </ReportingErrorBoundary>
  );
}
```

Notes on current behaviour:
- **Tenant comes only from the token** on the server. `DynamicReportProvider` accepts a `tenantId` prop but ignores it, and the client never sends a tenant header. Do not rely on it to scope data.
- `ReportViewer` accepts `artifactId` (or the alias `reportId`). `DashboardViewer` accepts `dashboardId` (or `artifactId`) and is a thin alias of the viewer.
- `ReportDesigner` and `DatasetDesigner` wrap `ReportStudio` and `DatasetManager`. Their `reportId`, `artifactId` and `datasetId` props are accepted but not used yet. To reopen a draft, use `ArtifactLibrary` inside `ReportStudio`.
- **Report designer behaviour in a host app** (since 2026-11-15):
  - Ctrl/Cmd+S, Ctrl/Cmd+Z and Ctrl/Cmd+Y are handled only when focus is inside the Studio, so host shortcuts elsewhere are unaffected.
  - While a report has unsaved edits, the Studio registers a `beforeunload` warning.
  - The publish confirmation is a fixed overlay (`.drp-dialog-backdrop`, `z-index: 1000`).
  - The preview refreshes automatically, so `ReportStudio` issues more query requests while someone edits. Each query is still bounded by the per-tenant concurrency limit and cancelled when superseded.
- **Dashboard charts** (since 2026-11-15, [ADR-017](adr/ADR-017-dashboard-chart-library.md)):
  - Bar, line and pie charts use Apache ECharts with the SVG renderer. ECharts is a separate chunk that loads the first time a chart is shown (about 206 KB gzip).
  - Hosts that bundle the SDK need nothing extra.
  - Hosts with a strict Content Security Policy should test charts. ECharts sets inline styles through the DOM for tooltips.
  - `ResultVisual` also accepts these props: `query`, `encoding` (dashboard v2 field wells), `view` (`'visual' | 'table'`), `height`, `columnLabels` and `onSelectValues` (slicer selection).
  - `DashboardViewer` and `ReportViewer` render dashboard definitions v1 and v2 ([ADR-018](adr/ADR-018-dashboard-v2-contract.md)); Studio saves v2.
- **Controls** (since 2026-11-19, [ADR-020](adr/ADR-020-ui-primitives-and-theme.md)): dropdowns, menus, popovers, switches and tooltips use Radix UI primitives with the DRP theme. Popups render in a portal at the end of `document.body` with the `drp` class and `z-index` 2000, so they appear above host content and the editor's full-screen mode. Theme colours are CSS variables on `.drp` (`--drp-accent`, `--drp-line`, `--drp-ink`, …) that hosts can override.
- `DatasetManager` returns a "not available" state in Demo mode (the admin API returns 501 there). It accepts `initialApprovedViewId` to start a draft from a chosen view.
- `DataSourceManager` (since 2026-11-19, [ADR-021](adr/ADR-021-data-source-catalog-ui.md)) lists the tenant's data sources, their approved views and the datasets on each view, tests connections, enables or disables them, registers connections by alias and an operator-assigned credential reference, and approves views, tables or stored procedures (with fixed parameter values; [ADR-023](adr/ADR-023-source-object-types.md)). `onCreateDataset(approvedViewId)` lets the host open `DatasetManager` with that view. In Demo mode it shows the read-only fixture source and explains that changes need a SQL-backed workspace.
- `ReportingProvider` (with an existing `ReportingClient`) and `useReportingClient()` are also exported.

---

## 3. Dynamic Authentication Callback & Zero Client Storage

To prevent token leakage and support token rotation:
```typescript
const client = new ReportingClient({
  baseUrl: 'https://reporting.yourcompany.com',
  getAccessToken: async () => {
    // Acquire a fresh JWT from the host application IdP (e.g. MSAL, Auth0, Keycloak)
    return authService.getFreshToken();
  }
});
```
- The SDK calls `getAccessToken()` before each HTTP request.
- The token is sent as an `Authorization: Bearer <token>` header.
- The SDK **never writes tokens to `localStorage`, `sessionStorage` or cookies**.
- The client does not retry on `401` and sets no request timeout of its own. The host owns token refresh.

---

## 4. Theme & Design System Customization

The SDK styles are scoped to `.drp` / `.drp-app` and use these CSS variables, which a host can override:

```css
.drp, .drp-app {
  --drp-ink: #182e32;    /* main text */
  --drp-muted: #718185;  /* secondary text */
  --drp-teal: #11766b;   /* primary accent */
  --drp-line: #e1e8e7;   /* borders */
  --drp-bg: #f5f7f6;     /* page background */
}
```

The font is set on the same selector. There are no separate hover, surface or radius tokens yet. Note that `styles.css` currently also contains app-shell classes such as `.drp-app-sidebar`.

---

## 5. Embedded Authoring Roadmap

1. **Phase 1 (implemented, in review):** viewer embedding for reports and dashboards with cross-filtering, host deep linking and dynamic token callbacks (TASK-011..013).
2. **Phase 2 (partly implemented):** embedded Studio and Dataset Manager with optimistic concurrency saves. Opening a specific artifact or dataset through designer props is not implemented.
3. **Phase 3 (planned, TASK-018, P2):** Web Components / Custom Elements wrapper (`<drp-report-viewer>`) for Angular, Vue and vanilla JS hosts.
