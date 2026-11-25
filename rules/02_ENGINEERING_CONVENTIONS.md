# RULE-02 — Engineering & Code Conventions

**Applies: .NET, TypeScript, React, SQL, SDK**

## General

- **Smallest safe change:** một ticket, một bounded diff. Cấm rewrite rộng, đổi tech stack, thêm dependency, format cả repo, đổi tên public symbols khi ticket không yêu cầu.
- **Readability > cleverness:** đơn giản, tách pure logic khỏi IO; tên rõ; tránh abstraction chỉ có một implementation nếu không phục vụ boundary đã chốt.
- Không che lỗi bằng generic `catch`/fallback empty array; log có correlation ID, trả typed error đã sanitize. Không swallow cancellation.
- Bất cứ dữ liệu nghiệp vụ hiển thị phải có provenance: dataset ID/version, filter context, date/time zone khi có liên quan.
- Không thêm TODO giả làm feature đã xong. TODO cần `ticket ID`, người phụ trách và behavior fallback.

## .NET/backend

- `Reporting.Core` không reference API/Infrastructure/UI. API xác thực, authorize và gọi use case. Infrastructure triển khai ports và DB IO.
- API DTO ≠ persistence model ≠ internal source bindings; không trả source schema/object/secret cho customer DTO.
- `async` + `CancellationToken` cho DB/network/export; cancellation/timeout phân biệt với lỗi nghiệp vụ.
- Validation hai lớp: JSON/schema/shape trước, semantic/permission/type/grain sau.
- Http error có `code`, `message` an toàn, `correlationId`; không trả raw SQL exception, token, business rows.
- DB migrations theo file versioned, review rollback/backfill, không đổi migration đã deploy.
- Với query compiler: generated SQL phải stable/deterministic, test assertions check approved identifiers/parameters.

## React/TypeScript & SDK

- Public component props và client types có contract test; SDK không giả định React Router, auth provider hay CSS của ứng dụng host.
- State local rõ nguồn: server data vs editing draft vs unsaved changes; không dùng mutable module singleton giữ dữ liệu giữa tenants.
- Async requests phải được cancel/ignore stale khi dataset, tenant, filter, artifact thay đổi.
- Không giấu lỗi trong console, dùng UI error states có hành động phục hồi; không auto-retry mutation thiếu idempotency.
- Forms có validation inline, unsaved changes warning, keyboard navigation và focus đúng.
- Không global CSS selector hay style leak sang host; styles namespaced + semantic tokens; tránh dependencies UI nặng chỉ cho một control.

## Naming / style

- C#/TS public identifiers, code, API fields, comments kỹ thuật: English; product UI copy tùy localization policy của host; tài liệu handoff Vietnamese.
- Types dùng `DatasetId`, `DatasetVersion`, `TenantContext`, `ArtifactVersion` thay string mơ hồ khi có thể.
- Dates/time/currency/decimals không được chuyển sang float/locale mặc định bất cẩn; dữ liệu định lượng cần tests exactness.

## Review triggers đặc biệt

Bắt buộc Architect + QA review nếu sửa: `contracts/**`, `backend/Reporting.Contracts/**`, dataset versioning, SQL compiler, tenant resolver, metadata schema, authorization middleware, export job/ACL, React SDK public API, dependency upgrades. Không cùng lúc nhiều agents sửa một contract/migration.
