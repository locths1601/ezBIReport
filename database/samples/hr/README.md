# HR records sample ("Quản lý hồ sơ nhân sự")

Synthetic data: 60 employee records identified by codes `NV001`–`NV060`, with no names or other personal data. The same rows feed this SQL script, the dashboard definition and the expected totals used by the contract tests. Regenerate everything with:

```bash
python scripts/generate-hr-sample.py      # 01_hr_records_tenant.sql, tests/fixtures/hr-expected.json
python scripts/generate-hr-dashboard.py   # hr-records-dashboard.json
```

## Set up on SQL Server

Use a **dedicated, disposable** tenant database. Never use the DRP metadata database or a production database. Steps 1, 2, 3 and 5 are for the platform operator; step 4 is for a Data Engineer in the UI.

1. **Create the tenant database and objects.**
   ```bash
   sqlcmd -S <server> -d <HrSampleDb> -i database/samples/hr/01_hr_records_tenant.sql
   ```
   This creates:
   - the table `hr.EmployeeRecords`;
   - the view `reporting.v_EmployeeRecords`, created `WITH SCHEMABINDING`;
   - the role `drp_query_reader`, with `SELECT` on that view.

   The script ends by printing 60 employees, 51 of them active.
2. **Give DRP read access and add the connection** to `connections.json` next to the API ([ADR-022](../../../docs/adr/ADR-022-connections-file.md)). The file is git-ignored; never put it in the browser or in Git.
   - Add the login the API runs as (Windows authentication), or a read-only SQL login, to `drp_query_reader`.
   - Add the entry:
   ```json
   {
     "connections": [
       { "name": "HR_SAMPLE", "tenantId": "<tenant id>",
         "connectionString": "Server=<server>;Database=<HrSampleDb>;Integrated Security=True;Encrypt=True;" }
     ]
   }
   ```
   Also set `CanManageSources = 1` for the Data Engineer in `drp.DatasetAuthorPermissions` (migration 008).
3. **No restart needed.** The reference `env:DRP_SOURCE_HR_SAMPLE` appears in Studio within seconds.
4. **Register the source and build the dataset in Studio** (Data Engineer):
   - **Data sources** → **+ Register connection**: alias `hr-records`, reader credential `env:DRP_SOURCE_HR_SAMPLE` → **Test connection**.
   - **Approve a view**: `reporting.v_EmployeeRecords`, display name `Hồ sơ nhân sự`.
   - **New dataset from this view**: dataset ID `hr.employees`, business grain `Một dòng cho mỗi nhân sự`. Set the field IDs, roles and calculations from the table below, then **Validate** and **Publish**.
5. **Grant the dataset** to report users in `drp.DatasetGrants`. Then build the dashboard in Studio. You can also create it through `POST /v1/artifacts` with the definition in [`hr-records-dashboard.json`](hr-records-dashboard.json) (this folder), which uses the same field IDs, and then publish it.

| View column | Field ID | Label | Role | Calculations |
|---|---|---|---|---|
| EmployeeId | employeeId | Mã nhân sự | dimension | count, countDistinct |
| Department | department | Phòng ban | dimension | count, countDistinct |
| JobLevel | jobLevel | Cấp bậc | dimension | count, countDistinct |
| Gender | gender | Giới tính | dimension | count, countDistinct |
| AgeGroup | ageGroup | Nhóm tuổi | dimension | count, countDistinct |
| ContractType | contractType | Loại hợp đồng | dimension | count, countDistinct |
| EmploymentStatus | employmentStatus | Trạng thái làm việc | dimension | count, countDistinct |
| RecordStatus | recordStatus | Tình trạng hồ sơ | dimension | count, countDistinct |
| HireDate | hireDate | Ngày vào làm | dimension | count |
| Headcount | headcount | Số nhân sự | measure | sum, count |
| MissingDocuments | missingDocuments | Số giấy tờ còn thiếu | measure | sum, avg, min, max, count |
| SeniorityYears | seniorityYears | Thâm niên (năm) | measure | sum, avg, min, max |

Status: this path has **not been run** in this repository's test environment (no disposable SQL Server). The in-memory demo path and its automated HTTP and browser tests were removed with Demo mode on 2026-11-25; only the dashboard definition and expected totals are still checked automatically. See [TC-HR-DASHBOARD](../../../docs/test-cases/TC-HR-DASHBOARD.md).
