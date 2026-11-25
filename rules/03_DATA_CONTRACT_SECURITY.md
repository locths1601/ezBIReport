# RULE-03 — Dataset, Query, Tenant & Security Guardrails

**Critical severity | Owner: Architect + Backend + Security**

## SQL Server / dataset

1. Chỉ DE được bind dataset vào server-approved SQL View hoặc Excel snapshot. End user chỉ nhận curated field IDs và metadata được grant.
2. Published `DatasetVersion` bất biến, có `grain`, types, aggregation flags, source lineage. Thay schema → version mới; never mutate published in-place.
3. Query DSL không có raw SQL; server bind field ID → internal approved column, quote identifiers, parameterize **values**, kiểm tra operator/type/aggregation/sort và giới hạn page/row/timeout.
4. Không join tự do trong MVP; không SUM nếu chưa chứng minh grain/aggregation. Với currency, totals, nulls, time zones → golden fixture so với SQL baseline.
5. SQL read-only credentials trên reporting views; Excel import writer là identity riêng. Không connect SQL Server trực tiếp từ frontend.

## Separate database per tenant

1. `tenantId/appId/userId` lấy từ validated authentication **và** server-side enrollment/grants.
2. Tenant router chỉ chấp nhận trusted tenant context và trusted source alias; không nhận database name, arbitrary host hoặc connection string từ request/definition.
3. Không có default tenant fallback khi thiếu/invalid identity; fail closed.
4. Cache key, background jobs, exports, artifact storage, trace phải bao gồm effective tenant/permissions. Revalidate on background execution, not just enqueue.
5. Integration tests tối thiểu Tenant A + Tenant B: guessed IDs, swapped tokens/headers, parallel requests, artifact access, revoked grant, export job, async stale response.

## Excel

- `.xlsx` upload DE-only; validate MIME/content/zip-bomb/formula/external links, file/row/sheet quotas; không execute macros/formulas.
- Preview type inference cho DE duyệt, normalize và transactional import vào tenant-controlled staging, publish snapshot immutable cùng hash/lineage.
- Không xuất raw Excel formula vô tình khi export user strings: neutralize formula injection theo export policy (ví dụ prefixed cell handling), có tests.

## Artifact / export

- `Draft` có optimistic concurrency; `Published` immutable + **dataset version pins**.
- View/preview/export đi qua authorization cùng ngữ cảnh; worker reauthorize, file link TTL/ACL, không log row data/secrets.
- Export PDF/Excel phải kiểm chứng row count, sums, types, pagination và authorized effective filters bằng golden test.

## Required negative tests (không được bỏ để pass CI)

| Test | Expected |
|---|---|
| User B biết DatasetId của A | Bị từ chối, không lộ tên/schema nội bộ |
| Fake `X-Tenant-Id` / custom header | Không chọn được DB khác |
| Unpublished/revoked DatasetVersion | Không query/view/export được |
| Query có field/operator/identifier tùy ý | 4xx typed error, không thực thi SQL |
| Cancellation/timeout | Dừng, response an toàn, không leaked connection |
| Excel unsafe formula / huge file | Không import/publish, có audit/error rõ |
| Export job quyền bị thu hồi trước khi chạy | Không chạy hoặc không cấp file |
| Query B hoàn thành sau query A trong cùng UI | Không đè kết quả mới hay lộ dữ liệu |

## P0 release blockers

Bất kỳ cross-tenant leak, unauthorized export, data correctness violation nghiêm trọng, SQL injection, production demo auth bypass, credentials leak hoặc failed dataset pinning đều chặn release. Không downgrade severity vì “demo chạy tốt”.
