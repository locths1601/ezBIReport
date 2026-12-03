# DRP React SDK — development baseline

This private workspace package is used by both Studio and the host demo. It is
not yet a published npm package. Its current package exports target TypeScript
source for workspace development; package distribution is a later release gate.

```tsx
import { ReportingClient } from '@drp/client';
import { ReportStudio, ReportViewer } from '@drp/react-sdk';
import '@drp/react-sdk/styles.css';

const client = new ReportingClient({
  baseUrl: '/reporting-api',
  getAccessToken: () => hostAuth.getAccessToken(),
});

<ReportStudio client={client} onSaved={id => hostRouter.onReportSaved(id)} />;
<ReportViewer client={client} artifactId={reportId} />;
```

The base URL is the API mount prefix, before `/v1`. In the local Studio and host demo it is an
empty string and Vite proxies `/v1` to port 5050. The host owns routing and auth.
The client requests a token for every call; it never stores tokens in browser
storage. Use a stable client instance per authenticated session. On session or
tenant changes, unmount the SDK and create a new client to clear local state.
The server must independently validate identity, tenant, application and grants;
the SDK does not establish those permissions. There are no demo tokens: every
call needs a real DRP or identity-provider access token. Check the backend
authentication documentation and test evidence before integrating a real
identity provider or customer data.

`ReportStudio` supports a dataset/field picker, table preview, report or dashboard
preset, draft save and publish. Dashboard presets contain KPI, bar and table.
`ArtifactLibrary` lists saved artifacts and opens published views. The published
report viewer can export PDF and XLSX. Export is a synchronous authenticated
download; the server rechecks the published version and executes every component
through its current artifact and dataset grants. Responses are marked `private,
no-store`; no shared download URL or server-side export file is created.

Export currently accepts only complete query results up to the query service's
500-row limit. If a query reports more rows, export fails and asks the user to
filter rather than silently produce an incomplete file. PDF generation needs an
embeddable TrueType font available on the server; use `DRP_PDF_FONT_FILE` to
select one or install a supported system font. The isolated job worker and
short-lived private file storage from the target architecture are not implemented.

`ReportViewer` loads a published artifact and executes its stored components
through `/v1/artifacts/{id}/query`. It sends component IDs and the expected
published artifact version from the metadata response; dataset version resolution
stays on the server. If another publication occurs during loading, the server
rejects execution with `409 publication_conflict`. The viewer offers an explicit
retry to load the new snapshot rather than mixing versions. Pending requests are aborted and old responses
ignored when the artifact/client changes. The SDK does not automatically retry
mutations. Structured errors preserve safe messages and correlation IDs.

The stylesheet scopes SDK UI selectors under `.drp`. Demo shell styles use
`.drp-app`; the stylesheet does not reset the host's `body`, `html` or `#root`.
