# TASK-013 — Typed React SDK, Studio & host integration, auth callback

**Status:** In Review (Implementation and full regression suite complete; pending PO/UX signoff).  
**Dependencies:** TASK-003, TASK-008, TASK-011, TASK-012.  
**Scope:** Public typed React SDK surface (`@drp/react-sdk` and `@drp/client`), host-configurable asynchronous authentication callback (`getAccessToken`), React context provider (`ReportingProvider`) and hook (`useReportingClient`), `ReportingErrorBoundary` for safe embedded failure recovery, deep-link routing in `apps/host-demo` (`?artifact=<id>`), Studio-to-Host cross-navigation, integration documentation with golden examples, and end-to-end verification.

## 1. Acceptance Criteria (from PRD US-EMBED-01)

- [x] **Public Typed API & Context Integration:**
  - `ReportingClient`, `ReportStudio`, `ReportViewer`, `ArtifactLibrary`, `DatasetManager`, and `ReportingErrorBoundary` expose a fully typed public TypeScript API.
  - Optional `ReportingProvider` context provider and `useReportingClient()` hook allow host applications to provide `client` once at the tree root or pass `client` as explicit props to individual components.
  - Re-export key types from `@drp/contracts` and `@drp/client` through `@drp/react-sdk` for a seamless host integration developer experience.

- [x] **Host-Configurable Auth Callback & Zero Client Token Storage:**
  - Host configures `ReportingClient` with dynamic async token callback `getAccessToken: () => string | Promise<string>`.
  - SDK invokes `getAccessToken()` on each request; never writes JWT or credentials to `localStorage`, `sessionStorage`, or cookies.
  - Host does not transmit raw SQL, database credentials, or connection strings; backend validates identity, tenant context, and grants.

- [x] **Same Artifact ID Across Studio & Host Application:**
  - Reports and dashboards published in Studio open seamlessly in Host Demo by artifact ID with identical layout, data formatting, and cross-filtering.
  - Host Demo supports URL search parameter routing (`?artifact=<id>`, `?mode=designer|library`) with browser history navigation (`pushState` / `popstate`).
  - Studio published view notification provides a direct deep link to preview the artifact inside the embedded host application.

- [x] **Error Boundary & Failure Recovery:**
  - `ReportingErrorBoundary` catches rendering and lifecycle errors within embedded SDK trees without crashing the host application.
  - Displays structured error guidance with a "Retry" action and optional custom host fallback.

- [x] **Documentation & Examples:**
  - Comprehensive integration guide with runnable examples covering provider-based embedding, host token acquisition callback, error boundaries, and deep-link routing in `docs/SDK-INTEGRATION-GUIDE.md`.

- [x] **Verification & Tests:**
  - Unit tests for `ReportingErrorBoundary`, `ReportingProvider`, `useReportingClient`, and prop vs context resolution in `packages/react-sdk/src/context.test.tsx`.
  - 53 Vitest frontend unit tests passing across 7 test files.
  - 12 Playwright E2E browser tests passing, verifying deep-linking to published artifacts, ErrorBoundary containment, and navigation parity.

## 2. Implementation Summary

1. **Context & Error Boundary Primitives:**
   - Implemented `ReportingProvider` and `useReportingClient` in [`packages/react-sdk/src/context.tsx`](file:///E:/MyProject/Self-ServiceReporting/packages/react-sdk/src/context.tsx). Components now resolve `client` from props if provided, fallback to context, or fail with a clear guidance message.
   - Implemented `ReportingErrorBoundary` in [`packages/react-sdk/src/error-boundary.tsx`](file:///E:/MyProject/Self-ServiceReporting/packages/react-sdk/src/error-boundary.tsx). It protects host containers from unhandled exceptions in embedded components, supporting custom fallback renderers and retry callbacks.

2. **Unified Typed Exports:**
   - Centralized all components, props, context hooks, error boundaries, visual registry items, and DTO contracts into [`packages/react-sdk/src/index.ts`](file:///E:/MyProject/Self-ServiceReporting/packages/react-sdk/src/index.ts).

3. **Host Demo Routing & Deep Linking (`apps/host-demo/src/main.tsx`):**
   - Wrapped embedded views in `<ReportingProvider>` and `<ReportingErrorBoundary>`.
   - Added two-way URL search parameter routing (`?artifact=<id>`, `?mode=designer|library`) with full `popstate` browser navigation support.
   - Demonstrated asynchronous dynamic token acquisition (`getAccessToken`) without any browser storage.

4. **Integration Guide:**
   - Created [`docs/SDK-INTEGRATION-GUIDE.md`](file:///E:/MyProject/Self-ServiceReporting/docs/SDK-INTEGRATION-GUIDE.md) providing end-to-end integration patterns, component API tables, and security requirements.

5. **Test Evidence:**
   - 15 Python contract tests passing.
   - 43 C# contract tests passing.
   - 148 smoke tests passing.
   - 210 auth tests passing.
   - 294 SQL tests passing against local SQL Server.
   - 53 Vitest tests passing in `@drp/react-sdk` and `@drp/client`.
   - 12 Playwright E2E browser tests passing.
   - `npm run verify` passing 100%.
