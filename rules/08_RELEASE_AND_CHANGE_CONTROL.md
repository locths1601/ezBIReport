# RULE-08 — Change Control, Compatibility & Release

## Public interface & data governance

- Breaking change trong Dataset/Query/Artifact JSON Schema, API hoặc SDK: cần ADR, versioning/migration strategy, compatibility tests và approval của owner; không “fix” bằng sửa cả client/server im lặng.
- Published dataset/artifact definitions immutable. Migrating data, retiring version hoặc deleting snapshots phải có impact report, backup/restore plan và phê duyệt.
- Revalidate authorization cho query, preview, publish, export enqueue và worker execution. Không giảm bớt để unblock demo.
- Open-source dependency upgrade phải xem license, transitive impact, security advisories và SBOM khi có hạ tầng. Không tự đổi license/IP policy.

## UI release review

- Chạy golden journeys với ít nhất 2 tenant, 1 SQL View, 1 Excel snapshot (khi implemented), standalone và embedded host.
- Screenshot và keyboard review: dataset catalog, designer, viewer; có error/revoked state.
- Không thông qua khi labels/controls khiến user hiểu nhầm metric, hoặc khi draft/publish/version khác nhau nhưng UI không biểu thị.

## Rollout protocol

1. Publish changelog & migration notes; phân loại breaking/nonbreaking.
2. Backup + dry-run migration trên test SQL Server với test fixture riêng (không dùng production customer DB để thử).
3. Contract tests, E2E, tenant negative, performance baseline, rollback exercise.
4. Deploy có quan sát (logs/traces, error rates), feature flags an toàn khi cần; không mở production demo auth.
5. Chỉ tuyên bố release khi có approval/captured evidence. AI không tự đưa vào production.

## Rule change control

Bất kỳ sửa đổi `rules/**` phải có lý do, người phê duyệt và ghi vào [`RULE_CHANGELOG.md`](RULE_CHANGELOG.md). Không để coding agent tự hạ quality gate vì build/test chưa qua.
