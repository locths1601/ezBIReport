# DRP React SDK — Host Integration Guide

This guide describes how to integrate the **Dynamic Reporting Platform (DRP)** into a host web application using `@drp/react-sdk` and `@drp/client`.

---

## 1. Core Principles & Security Constraints

- **No Client SQL or DB Credentials:** Host applications never generate, transmit, or inspect raw SQL queries or database connection strings. All query compilation, field validation, and data fetching execute on the server under strict tenant isolation.
- **No Token Storage in SDK:** The SDK never writes access tokens to `localStorage`, `sessionStorage`, or cookies. The host application supplies tokens on demand via an asynchronous `getAccessToken()` callback.
- **Fail-Closed Permissions:** The backend re-validates identity, tenant context, and dataset grants on every query, draft save, publication, and export. The client cannot bypass or spoof grants.
- **Scoped Styling:** All SDK styling is scoped under the `.drp` class namespace and does not alter global `html`, `body`, or `#root` styling.

---

## 2. Installation & Setup

Install the DRP packages into your React application:

```bash
npm install @drp/react-sdk @drp/client @drp/contracts
```

Import the stylesheet at your application entry point:

```tsx
import '@drp/react-sdk/styles.css';
```

---

## 3. Configuring the Reporting Client

Instantiate a `ReportingClient` with your host's authentication provider:

```tsx
import { ReportingClient } from '@drp/react-sdk';

export const reportingClient = new ReportingClient({
  baseUrl: '/api/reporting', // Proxy or gateway prefix to the Reporting API
  getAccessToken: async () => {
    // Acquire a fresh JWT from your host's OIDC / Auth provider
    const token = await authService.getValidToken();
    return token;
  },
});
```

---

## 4. Integration Patterns

### Pattern A: Provider-Based Embedding (Recommended)

Wrap your reporting subtree with `<ReportingProvider>` and `<ReportingErrorBoundary>`:

```tsx
import {
  ReportingProvider,
  ReportingErrorBoundary,
  ReportViewer,
  ReportStudio,
  ArtifactLibrary,
} from '@drp/react-sdk';
import { reportingClient } from './reporting-client';

export function AnalyticsDashboard({ artifactId, onBack }: { artifactId: string; onBack?: () => void }) {
  return (
    <ReportingProvider client={reportingClient}>
      <ReportingErrorBoundary
        fallback={(error, retry) => (
          <div className="host-error-card">
            <h3>Unable to load report</h3>
            <p>{error.message}</p>
            <button onClick={retry}>Retry</button>
          </div>
        )}
      >
        <ReportViewer artifactId={artifactId} onBack={onBack} />
      </ReportingErrorBoundary>
    </ReportingProvider>
  );
}
```

### Pattern B: Direct Prop-Based Embedding

You can also pass `client` directly to any SDK component without a provider:

```tsx
<ReportViewer client={reportingClient} artifactId="a-12345" />
<ReportStudio client={reportingClient} onSaved={(id) => navigateTo(id)} />
<ArtifactLibrary client={reportingClient} onOpen={(id) => openReport(id)} />
```

---

## 5. Components API Reference

### `<ReportViewer />`
Renders a published report or interactive BI dashboard with 12-column responsive layout, pure SVG visuals, and cross-filtering.

| Prop | Type | Description |
|---|---|---|
| `artifactId` | `string` (required) | ID of the published report or dashboard to render. |
| `client` | `ReportingClient` (optional) | Reporting client instance (defaults to context client). |
| `onBack` | `() => void` (optional) | Optional back navigation callback. |

### `<ReportStudio />`
Embedded report and dashboard builder allowing end users to design, configure visual types, adjust 12-column grid layouts, preview data, and save/publish drafts.

| Prop | Type | Description |
|---|---|---|
| `client` | `ReportingClient` (optional) | Reporting client instance (defaults to context client). |
| `onSaved` | `(artifactId: string) => void` (optional) | Invoked when a draft is created or saved. |

### `<ArtifactLibrary />`
Lists available published artifacts and in-progress drafts accessible to the current tenant and user.

| Prop | Type | Description |
|---|---|---|
| `onOpen` | `(id: string, kind: string, published: boolean) => void` | Invoked when an artifact card is clicked. |
| `allowEditDraft` | `boolean` (optional) | Shows "Edit draft" button for dual-state artifacts (default: `false`). |
| `refreshKey` | `number` (optional) | Key counter to trigger catalog re-fetch. |
| `client` | `ReportingClient` (optional) | Reporting client instance. |

### `<DatasetManager />`
Portal for Data Engineers to review discovered SQL views, configure grain and measure aggregations, upload Excel snapshots, and publish curated datasets.

| Prop | Type | Description |
|---|---|---|
| `client` | `ReportingClient` (optional) | Reporting client instance. |
| `onPublished` | `(datasetId: string, version: number) => void` | Invoked upon successful dataset publication. |

### `<ReportingErrorBoundary />`
React class component that catches rendering and lifecycle errors within embedded SDK components to protect the host container.

| Prop | Type | Description |
|---|---|---|
| `children` | `ReactNode` (required) | Embedded components to protect. |
| `fallback` | `ReactNode \| ((error: Error, retry: () => void) => ReactNode)` | Custom fallback UI or render function. Defaults to built-in `<ErrorNotice>`. |
| `onError` | `(error: Error, info: ErrorInfo) => void` | Diagnostic logging hook. |
| `onReset` | `() => void` | Invoked when user triggers retry. |

---

## 6. Deep Linking & URL Routing

The SDK components integrate cleanly with host routing solutions (e.g. React Router, TanStack Router, or native browser history):

```tsx
import { useState, useEffect } from 'react';
import { ReportViewer, ArtifactLibrary, ReportingProvider } from '@drp/react-sdk';

export function HostReportingPage({ client }) {
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    return new URLSearchParams(window.location.search).get('artifact');
  });

  const handleOpen = (id: string) => {
    setSelectedId(id);
    const url = new URL(window.location.href);
    url.searchParams.set('artifact', id);
    window.history.pushState(null, '', url.toString());
  };

  const handleBack = () => {
    setSelectedId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('artifact');
    window.history.pushState(null, '', url.toString());
  };

  return (
    <ReportingProvider client={client}>
      {selectedId ? (
        <ReportViewer artifactId={selectedId} onBack={handleBack} />
      ) : (
        <ArtifactLibrary onOpen={handleOpen} />
      )}
    </ReportingProvider>
  );
}
```
