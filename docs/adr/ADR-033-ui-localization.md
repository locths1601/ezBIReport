# ADR-033 — UI language: English and Vietnamese

- Status: **Accepted by the owner on 2026-11-27** (questions 1–4, recorded in [Owner's answers](#owners-answers-2026-11-27)). Both phases implemented in [TASK-033](../TASK-033.md), Ready for Review 2026-11-28.
- Request (owner, 2026-11-27): "Tôi cần thêm option ngôn ngữ cho tool, hiện tại tiếng Anh rồi - thêm tiếng Việt nữa".
- Related:
  - [ADR-020](ADR-020-ui-primitives-and-theme.md): UI primitives in `packages/react-sdk/src/ui`, embeddable SDK with no global side effects.
  - [ADR-026](ADR-026-identity-sso-open-api.md): sign-in, change password and workspace picker in `apps/studio`.
  - `docs/ux/06_UI_STATES_AND_COPY.md`: copy rules (sentence case, plain words, surface-specific errors with correlation ID).

## Context

### Observed in code (2026-11-27)

- All UI copy is hard-coded English inside JSX and template strings. About 1,250 candidate strings in `packages/react-sdk/src` and about 100 in `apps/studio/src`. The largest files are `studio.tsx` (2,225 lines), `report-designer.tsx`, `visuals/registry.ts` (visual names, field wells, hints), `visuals/visual-designer.tsx` and `data-source-manager.tsx`.
- **Exception:** onboarding is already Vietnamese.
  - `onboarding.tsx` `DEFAULT_LABELS` is Vietnamese and overridable through an `OnboardingLabels` prop.
  - The tours in `apps/studio/src/tours.ts` are Vietnamese and quote the English button names ("bấm Apply", "Export PDF").
- No i18n library or locale prop exists. `@drp/react-sdk` depends only on `@drp/client`, `@drp/contracts`, `echarts` and `radix-ui`.
- Number and date formatting is mixed:
  - `Intl.NumberFormat('en-US')` is hard-coded in `shared.tsx`, `report-table.tsx` and `visuals/chart-model.ts`;
  - `report-table.tsx` formats dates with `Intl.DateTimeFormat('en-US', { timeZone: 'UTC' })`;
  - `toLocaleString()` with the browser default is used in `api-client-manager.tsx`, `user-access-manager.tsx`, `platform-manager.tsx`, `studio.tsx` and the importers.
- Server errors arrive as `ReportingError { status, code, message, correlationId }`. `message` is English text written by the API; `code` is a stable snake_case value (`login_name_taken`, `last_admin`, `account_not_found`, …).
- SDK components are embedded in host apps. There is one React context today (`ReportingProvider` / `DynamicReportProvider` for the client).

## Decision drivers

1. **English stays the default** so existing hosts and the ~20 Vitest suites keep working unchanged.
2. **Embeddable SDK:** no globals, no `document.documentElement.lang` writes from the SDK, no network fetch for catalogs, small bundle.
3. **Type safety:** a missing or misspelled key fails `tsc`, not at runtime; a missing `vi` key fails a test.
4. **Two languages, maybe a third later.** Plurals are simple in both (Vietnamese has one plural form).
5. Translators are the team, not an external service. Catalogs are plain TypeScript files reviewed in PRs.

## Decision (proposed)

### D1. A home-grown i18n layer in the SDK (no new dependency)

The new folder `packages/react-sdk/src/i18n/` holds about 150 lines:

- `en.ts`: the source catalog, a nested `as const` object. Its key type is `MessageKey`.
- `vi.ts`: typed `Catalog<typeof en>`. A missing key fails `tsc`.
- `LocaleProvider({ locale, messages?, children })` plus the `useI18n()` hook. The hook returns:
  - `t(key, params?)` for interpolation with `{name}` placeholders;
  - plurals through `Intl.PluralRules` with an `{ one, other }` shape, where `vi` uses only `other`;
  - `locale`;
  - `formatNumber`, `formatDate`, `formatDateTime`, `formatTime` (memoized `Intl` formatters).
- **Fallback:**
  - a key missing in a host-supplied catalog falls back to `en`;
  - an unknown locale falls back to `en`;
  - outside any provider the hook returns `en`, so components rendered without a provider behave exactly as today.
- **Rich text** (a `<strong>` inside a sentence) uses `tx(key, { strong: chunk => <strong>{chunk}</strong> })`, never HTML strings.

**Alternatives considered:**

- **i18next + react-i18next** (about 45 kB min): widely known, but runtime-typed keys unless you configure module augmentation. Its plugins and backend loading are not needed. It adds two runtime dependencies to an embeddable SDK.
- **FormatJS / react-intl** (about 60 kB): full ICU MessageFormat, which is more than two languages need. It is heavier.
- **Lingui:** needs a build macro and an extraction step in each host's toolchain.

Home-grown wins on bundle size, zero setup for hosts and compile-time keys. If DRP later needs ICU features such as select or gender, or many languages, the `t()` signature can be kept and backed by FormatJS.

### D2. Locale API for hosts

- `ReportingProvider` and `DynamicReportProvider` get an optional `locale?: 'en' | 'vi'` prop (default `'en'`). They wrap children in `LocaleProvider`.
- `LocaleProvider` is exported for hosts that render SDK components without `ReportingProvider`.
- Optional `messages?: Partial<Catalog>` lets a host override wording, such as its own product name.
- `OnboardingLabels` stays supported. Labels passed explicitly win over the catalog.
- `DrpLocale` and the `SUPPORTED_LOCALES` list are exported.
- The SDK never touches `localStorage` or `<html lang>`. That belongs to the host. Each SDK root gets a `lang` attribute (`<div className="drp" lang="vi">`) for screen readers and hyphenation.

### D3. Studio language switcher

- Studio owns the choice:
  - `localStorage` key `drp.locale`, read and written inside try/catch;
  - with no stored value it uses `navigator.language` starting with `vi` → `vi`, else `en`;
  - it sets `document.documentElement.lang`.
- **Placement:**
  - the sign-in, change-password and workspace-picker pages show a compact `English | Tiếng Việt` toggle in the page corner;
  - the top bar shows a language item next to Help, built with the `ui/` `Menu` primitive (globe icon with the accessible name "Language" / "Ngôn ngữ").
- Each language name is written in its own language, so a person who cannot read the current language can still find their own.
- The host demo gets the same `locale` select in its toolbar (optional, small).

### D4. What is translated, and what is not

**Translated:**

- every string a person reads in Studio and the SDK: headings, buttons, labels, placeholders, hints, empty, loading and error states, confirms, toasts, `aria-label`s, tooltips;
- visual type names and field wells from `visuals/registry.ts`;
- tours and onboarding (both languages).

**Not translated:**

- **customer content:** report, dashboard, dataset, field and data source names, and parameter labels defined by designers;
- **server error messages:** shown as the API returns them (English).
- **identifiers and codes:** IDs, login names, SQL object names, file names, JSON;
- `console` and developer errors (`useReportingClient` throw).

**Server errors in Vietnamese** are handled client-side by code. `describeError(error)` looks up `errors.<code>` in the catalog:

- a hit shows the translated sentence, the correlation ID and, in a collapsed "Technical details" / "Chi tiết kỹ thuật" line, the original server message;
- a miss shows the server message as it is, plus the correlation ID.

The first pass maps the codes the UI already branches on, plus the common auth and validation codes (about 30). The API contract does not change.

### D5. Numbers and dates follow the UI locale

- `en` → `en-US`; `vi` → `vi-VN`. In `vi-VN`, 1234.5 is shown as `1.234,5` and dates as `27/11/2026`.
- This covers both UI metadata (last signed in, created, updated at) and **report data** (tables, chart axes and labels, KPI cards, compact notation such as "1,2 N" / "1,2 Tr").
- `report-table.tsx` keeps `timeZone: 'UTC'` for date-only values, so changing the language never shifts a date.
- Currency codes come from the report definition. Only the separators and symbol placement follow the locale.
- **Exports** (Excel, PDF) are out of scope here. They are built on the server and stay as they are today; a follow-up can add `locale` to the export request.
- `DateField` input and parse: the displayed format follows the locale (`dd/MM/yyyy` for `vi`). The value sent to the API stays ISO `yyyy-MM-dd`.

### D6. Vietnamese glossary

A glossary lives in `packages/react-sdk/src/i18n/GLOSSARY.md` and is reviewed with the catalog. The proposal follows the convention the existing tours already use: well-known product terms stay as English loanwords, and everyday words are translated.

| English | Vietnamese | Note |
|---|---|---|
| report | báo cáo | |
| dashboard | dashboard | loanword, as in the tours |
| dataset | dataset | loanword; "tập dữ liệu" in explanations |
| data source | nguồn dữ liệu | |
| workspace | workspace | loanword, as in the tours |
| visual | visual | loanword (chart, table, KPI card…) |
| field / measure / dimension | trường / chỉ số / chiều | |
| filter / slicer | bộ lọc / slicer | |
| parameter | tham số | |
| draft / published | bản nháp / đã xuất bản | |
| publish / unpublish | xuất bản / gỡ xuất bản | tours currently say "publish" |
| preview | xem trước | |
| export | xuất file | |
| sign in / sign out | đăng nhập / đăng xuất | |
| user / group / role | người dùng / nhóm / vai trò | |
| API client | API client | loanword |
| public link | liên kết công khai | |
| embed | nhúng | |

The tours (`tours.ts`) are rewritten to quote the **translated** button names in `vi` (for example "bấm Áp dụng" instead of "bấm Apply"), since buttons are now translated too.

### D7. Quality gates

- **Vitest:**
  - **catalog completeness:** every `en` key exists in `vi`, no extra `vi` keys, no empty strings, and the same `{placeholders}` on both sides;
  - **provider:** default `en`, switching `en → vi` re-renders text, a host `messages` override works, an unknown locale falls back to `en`;
  - **formatting:** `vi` number and date formatting;
  - **errors:** `describeError` with a known and an unknown code;
  - **Studio:** the switcher writes `drp.locale`, and broken storage falls back without a crash.
- **Existing tests** stay on `en` and must pass unchanged, which proves the default.
- **Copy and layout:** every screen is checked in `vi` at 390 and 1440 px for overflow. Vietnamese runs about 20–30 % longer.
  - Buttons may wrap, but they must not clip.
  - Fixed-width controls (sidebar, tabs, toolbar buttons) get `min-width: 0` and `overflow-wrap` fixes where needed.
- **Hard-coded English check:** a small script, `scripts/check-i18n.cjs`, is wired into `verify.cjs`. It flags JSX text nodes and `aria-label="…"` literals outside the catalogs in `packages/react-sdk/src` and `apps/studio/src`, with an allowlist. *(Optional; see question 5.)*

## Consequences

- **Positive:**
  - Vietnamese users get a fully Vietnamese tool.
  - Hosts can set the language per embed.
  - Keys are type-checked.
  - No new dependency.
- **Negative:**
  - A large mechanical diff that touches every SDK screen file and conflicts with any parallel UI work. It should land when no other ticket edits `packages/react-sdk/src` screens, or be phased (question 2).
  - Every future UI string needs an `en` and a `vi` entry. The completeness test enforces this.
  - The tours change from Vietnamese-only to following the language. An `en` user now sees English tours.
- **Neutral:** server, contracts and migrations are unchanged.

## Out of scope

- server-side localization of error messages, e-mails or exports;
- per-account language stored on the server (it could follow later via `AuthSession`);
- right-to-left languages;
- translating customer content.

## Questions for the owner

1. **Library or home-grown (D1)?** *Recommended: home-grown, about 150 lines, no dependency, type-checked keys.* Alternative: i18next.
2. **First-pass scope:**
   - (a) everything in one ticket: Studio shell, all SDK screens, designers, visuals, tours;
   - (b) phase 1 is the Studio shell, library, viewer, managers (sources, datasets, users, groups, API clients, links, platform), shared and `ui/`, tours; phase 2 is the Report/Dashboard Designer, visual designer and visual registry.

   *Recommended: (b).* Phase 1 is still useful on its own, and the riskiest large files (`studio.tsx`, designers) get their own review. Note that until phase 2 lands, the designer stays English while in `vi`.
3. **Glossary (D6):** keep dashboard, dataset, workspace, visual and API client as English loanwords (as the current tours do), or translate them fully ("bảng điều khiển", "tập dữ liệu", "không gian làm việc")? *Recommended: loanwords, as in the table.*
4. **Report data formatting (D5):** should numbers and dates inside reports and charts follow the UI language (`1.234,5` in `vi`)? Or stay `en-US` everywhere and follow the language only for UI metadata? *Recommended: follow the UI language.*
5. **Hard-coded English check script (D7):** add it to `verify.cjs` now? *Recommended: yes, as a warning in phase 1 and a failure after phase 2.* **Done:** `scripts/check-i18n.cjs`, warning in phase 1 and `--strict` in the gate since phase 2.
6. **Default when nothing is stored:** use the browser language (`vi-*` → Vietnamese), or always English? *Recommended: browser language.*

## Owner's answers (2026-11-27)

1. Home-grown layer, no dependency.
2. Two phases: (b).
3. Loanwords as in the D6 table.
4. Report data follows the UI language.

Questions 5 and 6 were not asked. The agent took the conservative choice for each:

- (5) the check script is a warning only;
- (6) the default with nothing stored is **always English**, as the request said "English (current, default)". Browser-language detection can be added later.

## Addendum (2026-11-30): language of embed and public-link pages

The owner asked for Vietnamese on the iframe page used by embed links (ADR-028) and public links. That page has no
switcher and no stored preference, because the host page decides.

- **Source:** a `lang` query parameter, for example `/embed/{id}?lang=vi#token=…` or `/p/{secret}?lang=vi`. It is not
  part of the token or the fragment, so the server never sees a language in a credential. The query string is kept
  when the token fragment is cleared, so a reload stays in the same language.
- **Values:** `vi`, in any case and with a region tag (`vi-VN`, `vi_VN`), selects Vietnamese. Anything else, or no
  parameter, keeps English, the default (answer 6 above). Nothing is written to `localStorage`.
- **Scope:** the same catalogs, `Intl` formatting and `describeError` mapping as the SDK. `<html lang>` follows the
  choice. Report content (names, captions) is never translated.
- **Code:** `apps/studio/src/embed-locale.ts` and its test; `apps/studio/src/embed.tsx` wraps `EmbeddedReport` in
  `LocaleProvider`. Documented for partners in the partner guide, sections 4.8 and 7.
