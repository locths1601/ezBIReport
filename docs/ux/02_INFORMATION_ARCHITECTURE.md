# Information Architecture & Personas

## Navigation (proposed, permission filtered)

```text
Workspace
  Overview / Getting started
  My Reports & Dashboards
  Dataset Catalog
  Create (Report | Dashboard)

Data Engineering [DE only]
  Data Sources
  Dataset Management
  Excel Imports
  Dataset Access / Grants

Settings [role-dependent]
  Preferences / Help
  Workspace members [administrator]
```

**Access rule:** hiding navigation is not authorization. Backend must protect every endpoint according to tenant/app/user/grants. Operator may manage infrastructure configuration without automatically seeing customer business rows.

## Roles and permitted entry points

| Role | First-run landing | Main outcome | Must never expose |
|---|---|---|---|
| Data Engineer | DE setup checklist | Published dataset granted to creator | Credentials in browser; cross-tenant DB selection |
| Customer Creator | My Reports / guided empty state | Saved & published report/dashboard | SQL editor, connection string, unpublished datasets |
| Customer Viewer | Published reports | View & export (if granted) | Designer/write actions without grant |
| Customer Admin | Catalog & permissions | Review grants | Implicit source/credential access |
| Demo user | Sample workspace | Complete guided sample path | Unlabeled demo data mixed with live |

## Journey A — first dataset (DE)

1. Open **Data Sources**: see tenant-scoped configured aliases and connection health *as permitted*, without passwords.
2. **Register Source** (if permission and backend support): choose SQL Server tenant alias; privileged connection setup is server-side. Alternatively import Excel into a tenant-scoped staging workflow.
3. In **Dataset Management**, choose approved SQL View or completed Excel snapshot.
4. Discover metadata; define friendly field labels, types, allowed aggregations, description and **grain**; validate.
5. Preview bounded sample; review warnings; publish immutable version; grant to customer roles/groups.
6. Verify visibility by signing in as scoped customer test identity; customer sees published dataset, not source configuration.

## Journey B — first report (customer)

1. First-run welcome: **Create a report** or **Explore datasets**.
2. Choose published dataset. Display description, fields, refresh date and access scope without sensitive server metadata.
3. Choose **Report**; add Table; select dimensions + measures; set one-level group and subtotal if applicable.
4. Preview; resolve missing fields/empty results; save draft; readiness review; publish.
5. Open Report Viewer, export PDF/XLSX if allowed, reopen draft to edit.

## Journey C — first dashboard (customer)

1. Choose published dataset, **Dashboard** template.
2. Add KPI and Bar chart from toolbox; bind measure and dimension; see validation tips inline.
3. Add Table and a category/date filter; preview and confirm labels/units.
4. Save draft, publish and view through Standalone or Embedded SDK (same permissions and data).

## Blank workspace decision tree

- No source aliases (DE): CTA **Configure a data source** / **Import an Excel file** when authorized.
- Source ready but no dataset (DE): CTA **Create dataset**.
- Datasets exist but none published (DE): CTA **Review drafts**.
- Customer has no granted datasets: explain **Ask your administrator to publish/share a dataset**; no fake Create Source CTA.
- Customer has datasets: show Catalog; offer **Use dataset**.
- API error: offer retry with accessible details and correlation ID; do not show 'none published'.

## Navigation and permission matrix

| Surface | DE | Creator | Viewer |
|---|---|---|---|
| Data Sources / Excel Import | permitted | hidden/forbidden | hidden/forbidden |
| Dataset Draft/Publish | permitted | hidden/forbidden | hidden/forbidden |
| Dataset Catalog | permitted | granted only | granted only |
| Report/Dashboard Designer | permitted subject to grants | permitted | hidden/forbidden |
| Viewer/Export | granted | granted | granted |

## Integration rules

- Standalone routing owns URL navigation; embedded mode takes `onNavigate` or host callback where SDK contract permits; no hardcoded `window.location` redirects in shared components.
- Components must work in constrained host container (~960px and ~390px) as well as desktop without breaking actions; do not assume full viewport.
- Source metadata remains internal to DE; customer sees business-friendly names and descriptions.
