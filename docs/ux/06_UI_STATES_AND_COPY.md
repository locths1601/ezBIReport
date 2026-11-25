# UI State Matrix, Error Model and Copy

## Dataset selector and preview

| State | Display | User action | Notes |
|---|---|---|---|
| Initial/loading | `Loading your datasets…` skeleton or spinner | No duplicate reload | Avoid false empty state |
| Loaded with data | Searchable published dataset list, description | Select | Current tenant/workspace scope implicit/authenticated |
| Empty (DE only) | `No published datasets yet` | `Create dataset` | CTA permission checked |
| Empty (customer) | `No datasets available to you` | `Ask for access` | Do not expose source list |
| Unauthorized 401 | `Your session has expired` | `Sign in again` | Clear cached business data |
| Forbidden 403 | `You don't have access to this dataset` | `Choose another dataset` | No sensitive ID details |
| Not found 404 | `This dataset is no longer available` | `Browse datasets` | Version/grants may have changed |
| Network timeout | `Dataset service isn't responding` | `Try again` | Safe retry only; correlation ID |
| Schema invalid | `A field used by this report has changed` | `Review bindings` | No silent rebinding |
| Data query empty | `There are no rows in this dataset` | `Check data with your team` | Distinguish from filter zero results |
| Filter zero results | `No results match your filters` | `Clear filters` | Keep user filter context |
| Query error | `We couldn't load the preview` | `Retry preview` | Preserve draft and filters |
| Saving | `Saving draft…` | Disable duplicate save | Version/conflict safeguards |
| Save conflict | `This draft changed elsewhere` | `Review differences` / `Reload` | Avoid silent overwrite |
| Publish blocked | Readiness panel with specific items | `Fix missing fields` | Do not publish incomplete artifact |

## Fix the generic error from screenshot — requirements

1. Determine actual failing request and root cause (401/403/missing catalog/grant/API failure/contract drift).
2. Replace global `Unable to complete this request` with **surface-specific** message, preserving unrelated functioning areas.
3. Error state includes: action attempted, next step, technical reference code if provided, optional `Details` for developer role only.
4. Retrying must not duplicate writes or revert user changes; for read requests use cancellation or request ID guard.
5. If current dataset request fails, do **not** silently use another dataset or stale cross-tenant cached rows.
6. Add regression test for root cause, plus empty/error/permission UI test.

## Error payload mapping (proposal, do not change existing contract silently)

```json
{
  "error": {
    "code": "DATASET_CATALOG_UNAVAILABLE",
    "message": "The dataset catalog is temporarily unavailable.",
    "correlationId": "request-scoped-opaque-id",
    "retryable": true
  }
}
```

Backend decides user-safe message/error code. Do not expose raw SQL, stack traces, credentials, filesystem paths or tenant DB details.

## Copy and typography rules

- Avoid vague: `Something went wrong`, `No data`, `Invalid`, `Please try again` without context.
- Prefer: `We couldn't load the dataset list. Your draft is safe. Try again or contact support with reference DRP-…`.
- Data labels and toolbar actions should remain visible without hover.
- Make empty state **useful**, not visually decorative; include one best next action.
- User-facing language should be localization-ready; the current visible product UI is English. Do not silently switch all copy to Vietnamese without PO direction.
