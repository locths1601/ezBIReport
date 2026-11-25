# UPSTREAM AUDIT — Apache Superset Repository Evaluation

**Target Upstream Repository:** `https://github.com/apache/superset`  
**Upstream Commit SHA:** `5ab4dfc817a3b5474ec9f885adf2648145ed6534`  
**Upstream Commit Date:** Mon Nov 9 09:24:55 2026 -0800  
**Upstream Remote:** `origin https://github.com/apache/superset (fetch & push)`  
**Local Inspection Location:** `upstream/superset/`  
**License:** Apache License 2.0 (`upstream/superset/LICENSE.txt`)  
**Copyright / NOTICE:** Copyright 2016-2024 The Apache Software Foundation (`upstream/superset/NOTICE`)  
**Auditor:** Principal Software Architect & Tech Lead  

---

## 1. Executive Summary

This audit assesses the official upstream repository of **Apache Superset** to determine which components can be directly reused, configured, extended, or must be built independently for the **Dynamic Reporting Platform (DRP)**.

DRP requires:
1. **Separated Tenant Multi-Tenancy:** Hard tenant isolation with dedicated customer databases, independent credentials, and zero cross-tenant querying.
2. **No-SQL Business User Workflows:** Curated dataset management where business report authors never see, write, or execute raw SQL or connection strings.
3. **Microsoft SQL Server & Microsoft Excel Ingestion:** Server-side tenant connections, operator-approved views (no free schema browsing), and typed Excel snapshot materialization.
4. **Paginated Banded Reports & Interactive Dashboards:** A4 layout, headers/footers, grouping with subtotals and grand totals, true server-side PDF and XLSX export, combined with interactive BI charts (KPI, Table, Bar, Line, Pie) with cross-filtering.
5. **Native Embedded React SDK:** Direct component-level embedding (`<DynamicReportProvider>`, `<ReportViewer>`, `<DashboardViewer>`, `<ReportDesigner>`, `<DatasetDesigner>`) without relying solely on read-only iframes.

---

## 2. Upstream Architecture & Technology Stack

| Layer | Upstream Apache Superset Stack | DRP Implementation & Target | Assessment |
|---|---|---|---|
| **Backend Framework** | Python 3.11+, Flask, Flask-AppBuilder (FAB), Marshmallow | ASP.NET Core 10, C# 13, Native AOT / Minimal APIs | Superset backend is a monolithic Flask app built around FAB ORM and Flask sessions. DRP backend provides microsecond-level query validation and strong typing. |
| **Data Access / ORM** | SQLAlchemy 1.4/2.0, Alembic migrations | Microsoft.Data.SqlClient, Dapper / ADO.NET, Transactional SQL scripts | Superset relies on dynamic SQLAlchemy dialect drivers; DRP uses strictly parameterized, metadata-whitelisted SQL generation. |
| **Metadata Store** | SQLite, PostgreSQL, or MySQL via SQLAlchemy | Microsoft SQL Server (Central Metadata DB in schema `drp`) | Superset metadata assumes single-metastore multi-user RBAC. DRP uses versioned transactional migrations with triggers enforcing immutable lineage. |
| **Async Tasks & Caching** | Celery + Redis, Flask-Caching | In-memory concurrent pools / Background workers | Celery requires Redis/RabbitMQ infrastructure; DRP core executes synchronous bounded queries with cancellation tokens. |
| **Frontend Framework** | React 18, TypeScript, Webpack, Emotion, Ant Design 5 | React 19 / 18, TypeScript 5.9, Vite 7, CSS Variables | Both leverage modern React & TypeScript. |
| **Visualization Plugins** | Apache ECharts (`plugin-chart-echarts`), Table (`plugin-chart-table`), AG-Grid | Custom SVG / ECharts / HTML5 Canvas visual engine | High reusable value in ECharts chart configurations and visual conventions. |
| **Embedded Capabilities** | `superset-embedded-sdk` (iframe wrapper with guest token) | `@drp/react-sdk` (Native React component tree & token callbacks) | Upstream SDK is read-only iframe embedding; DRP requires embedded authoring and native component lifecycle. |

---

## 3. Detailed Component Deep-Dive

### 3.1 DataSource Management (Microsoft SQL Server)
- **Upstream Location:** `upstream/superset/superset/db_engine_specs/mssql.py`
- **Class:** `MssqlEngineSpec(BaseEngineSpec)`
- **Supported Drivers:** `pymssql` (recommended) and `pyodbc`.
- **Capabilities Verified in Source:**
  - SQL Server identifier quoting using square brackets `[` and `]` (lines 59-60).
  - Custom error regex patterns for Adaptive Server connection failed, hostname unavailable, and timeout (lines 40-51).
  - Time grain expressions using T-SQL `DATEADD` and `DATEDIFF` (lines 105-135).
  - T-SQL boolean filter conversion (T-SQL does not support `IS TRUE/FALSE`, requires equality `IS 1/0`, line 103).
- **Architectural Gap:**
  - In Superset, all database connections reside in a shared `dbs` table in the metadata database.
  - Credential management is global; Superset relies on FAB database permissions (`database access on [name]`).
  - There is no tenant-aware credential isolation where Tenant A's connection string is physically inaccessible to Tenant B.
  - **Verdict:** Reusable T-SQL dialect patterns and regex error parsers. Backend credential vault and per-tenant connection router must be custom-managed.

### 3.2 Excel Data Ingestion
- **Upstream Location:** `upstream/superset/superset/commands/database/uploaders/excel_reader.py` and `superset/databases/api.py:1819` (`POST /api/v1/database/<pk>/upload/`)
- **Capabilities Verified in Source:**
  - Uses pandas `pd.read_excel()` and `pd.ExcelFile(file)`.
  - Extracts sheet names and previews metadata (lines 96-116).
  - Writes data directly to target database table using `to_sql()` inside `UploadCommand.run()` (`base.py:222`).
- **Architectural Gap:**
  - Requires target database to have upload permissions explicitly enabled.
  - No tenant-partitioned staging schemas; if two tenants upload a file named `Sales`, they collide unless manually namespaced.
  - No business user review step for column type coercion, missing values, or formula security (formulas could execute macros or external links if not sanitized).
  - **Verdict:** DRP uses ClosedXML memory-safe parser with zero macro execution, quota checks (50 columns, 10,000 rows max in MVP), and stores snapshots in tenant-scoped schemas (`drp.ExcelImportSnapshots`).

### 3.3 Dataset Management & Semantic Modeling
- **Upstream Location:** `upstream/superset/superset/daos/dataset.py`, `superset/connectors/sqla/models.py` (`SqlaTable`)
- **Capabilities Verified in Source:**
  - Datasets can be physical tables or virtual datasets backed by SQL query strings (`SqlaTable.sql`).
  - Supports metrics (`SqlMetric`), calculated columns (`TableColumn`), and Jinja templating.
- **Critical Architectural Incompatibility:**
  - Superset **does not have a no-code visual multi-table join designer**.
  - To join multiple tables (e.g. `Orders` and `Customers`), Superset requires navigating to SQL Lab, writing raw SQL `SELECT ... JOIN ...`, and saving the result as a virtual dataset.
  - This directly violates DRP Requirement 3.2 ("Khách hàng không viết SQL. Không cho phép người dùng nhập raw SQL").
  - **Verdict:** Approved-view curation and the constrained Query DSL must be provided by DRP's dedicated Dataset Manager. (Visual join modeling and a free schema explorer were listed here originally; both are out of MVP scope per PROJECT §4.)

### 3.4 Report Designer vs. Visualization Dashboard
- **Upstream Location:** `upstream/superset/superset-frontend/src/explore/` and `superset-frontend/src/dashboard/`
- **Capabilities Verified in Source:**
  - "Explore": Chart designer for single visualizations (time-series, bar, pie, table).
  - "Dashboard": Interactive grid layout of charts with native filters and markdown components.
  - Chart export: CSV, Excel, or JSON dump of query data. Full dashboard export requires headless browser screenshot workers (Puppeteer/webdriver).
- **Critical Architectural Incompatibility:**
  - Superset has **no paginated report builder** (no concept of printable A4 pages, page headers/footers, margins, group subtotals, or grand totals in a banded layout).
  - **Verdict:** DRP bifurcates into two distinct design experiences:
    1. **Report Designer:** Banded paginated tabular reports with group subtotals, column formatters, and native TrueType PDF/XLSX generation.
    2. **Dashboard Designer:** Responsive grid layout with KPI cards, bar, line, and pie charts with interactive cross-filtering.

### 3.5 Embedded Reporting & React SDK
- **Upstream Location:** `upstream/superset/superset-embedded-sdk/src/index.ts`
- **Exported Function:** `embedDashboard(params: EmbedDashboardParams)`
- **Mechanism:**
  - Injects an `<iframe>` pointing to `/embedded/<id>?uiConfig=...`.
  - Establishes a postMessage handshake using Switchboard.
  - Authenticates via Guest Tokens issued by backend `/api/v1/security/guest_token/`.
- **Architectural Gap:**
  - Read-only dashboard viewer only; does not embed Report Designer, Chart Explorer, or Dataset Manager.
  - The iframe boundary prevents deep React host integration, theme token cascading, and native state management.
  - **Verdict:** Reusable postMessage guest token lifecycle patterns. DRP implements a native React SDK (`@drp/react-sdk`) with direct DOM component rendering and context provider hooks.

### 3.6 Multi-Tenancy & Authorization
- **Upstream Location:** `upstream/superset/superset/mcp_service/ARCHITECTURE.md` (lines 101-195)
- **Status in Superset:**
  - Open-source Superset is single-tenant by default.
  - Multi-tenant deployments rely on Row-Level Security (RLS) filters (`{{ get_guest_user_attribute('tenant') }}`) on shared tables.
  - Source documentation confirms: *"The current implementation does NOT use separate database schemas per tenant... `tenant_id` claim is for future use"*.
  - **Verdict:** Must be strictly built in DRP with tenant-scoped routing and zero client-specified connection strings.

---

## 4. Upstream License & Attribution Compliance

1. **License:** Apache License, Version 2.0 (`http://www.apache.org/licenses/LICENSE-2.0`).
2. **NOTICE & Copyright:** "Copyright 2016-2024 The Apache Software Foundation".
3. **Compliance Requirements for DRP:**
   - Any code adapted or ported from Superset retains original Apache 2.0 copyright headers.
   - The DRP distribution must include the `NOTICE` and `LICENSE` files.
   - Upstream commit `5ab4dfc817a3b5474ec9f885adf2648145ed6534` is tracked as the baseline source snapshot.
