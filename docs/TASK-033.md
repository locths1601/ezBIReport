# TASK-033 — UI language option: English and Vietnamese

- **Decision:** [ADR-033](adr/ADR-033-ui-localization.md), accepted by the owner 2026-11-27 (home-grown, two phases, loanword glossary, data formatting follows the language).
- **Request:** owner, 2026-11-27: "Tôi cần thêm option ngôn ngữ cho tool, hiện tại tiếng Anh rồi - thêm tiếng Việt nữa".
- **Priority / status:** P2, **Ready for Review**, phases 1 and 2 (2026-11-28). Owner: Frontend.
- **Size:** L if phased (phase 1); XL in one pass.
- **Depends on:** none. Must not run in parallel with other tickets that edit `packages/react-sdk/src` screen files. TASK-032's `platform-manager.tsx` is uncommitted on `main`; this ticket builds on it and does not revert it.
- **Definition of Ready:** scope, dependencies, existing code and contracts checked. ADR-033 is accepted.

## Goal & user impact

As a **Vietnamese-speaking report designer or admin**, I can switch Studio to Vietnamese and work in my language. Numbers and dates appear the way I expect.

As a **host developer**, I can pass `locale="vi"` to the SDK provider.

## In scope / Out of scope

**In (phase 1, if ADR-033 Q2 = b):**

- `packages/react-sdk/src/i18n/`:
  - `en.ts` and `vi.ts` catalogs;
  - `LocaleProvider` and `useI18n` (`t`, plurals, `Intl` formatters);
  - `describeError` (code → message);
  - `GLOSSARY.md`;
  - the tests.
- A `locale` prop on `ReportingProvider` and `DynamicReportProvider`, plus exports in `index.ts`.
- Strings moved into the catalogs in:
  - `shared.tsx`, `error-boundary.tsx`, `ui/*`, `parameter-bar.tsx`;
  - `library.tsx`, `viewer.tsx`, `report-table.tsx`, `visuals/dashboard-canvas.tsx`, `visuals/echart.tsx`, number formatting in `visuals/chart-model.ts`;
  - `data-source-manager.tsx`, `dataset-manager.tsx`, `excel-snapshot-importer.tsx`;
  - `user-access-manager.tsx`, `group-manager.tsx`, `access-grants.tsx`, `api-client-manager.tsx`, `public-links.tsx`, `platform-manager.tsx`;
  - `embed.tsx`, `embed-panel.tsx`, `onboarding.tsx`.
- **Studio** (`apps/studio/src/main.tsx`):
  - all shell copy;
  - the language switcher on the sign-in, change-password and picker pages and in the top bar;
  - `drp.locale` in `localStorage` inside try/catch;
  - `<html lang>`.
- `apps/studio/src/tours.ts` in both languages.
- **Optional:** a locale select in `apps/host-demo`.

**In (phase 2):**

- `studio.tsx`, `report-designer.tsx`, `visuals/visual-designer.tsx`, `visuals/registry.ts`, `visuals/analysis.tsx`;
- the remaining `chart-model.ts` labels.

**Out:**

- server messages, exports, e-mails;
- a per-account language on the server;
- customer content;
- contracts and migrations (none change).

## Context & Evidence

| Claim | Source | Status |
|---|---|---|
| UI copy is hard-coded English in JSX. About 1,250 candidate strings in the SDK and about 100 in Studio. | grep over `packages/react-sdk/src`, `apps/studio/src` | Observed |
| Onboarding defaults and tours are already Vietnamese. | `onboarding.tsx` `DEFAULT_LABELS`, `apps/studio/src/tours.ts` | Observed |
| `en-US` is hard-coded in the number and date formatters. | `shared.tsx:44`, `report-table.tsx:61-67`, `chart-model.ts:26-27` | Observed |
| Errors carry a stable `code` and `correlationId`. | `packages/client/src/index.ts` `ReportingError` | Observed |
| No i18n dependency exists. | `packages/react-sdk/package.json` | Observed |

## Acceptance Criteria (Given / When / Then)

- [x] **AC-01:** Given Studio on a fresh browser with English (or no stored choice), when it loads, then every screen is English exactly as today, and the existing Vitest suites pass unchanged.
- [x] **AC-02:** Given the sign-in page, when I choose "Tiếng Việt", then the page switches without a reload. After signing in, the shell, sidebar and every phase-1 screen are Vietnamese. After a reload, Vietnamese is kept (`drp.locale`).
- [x] **AC-03:** Given the top bar, when I switch the language, then the current page re-renders in that language and unsaved form input is kept.
- [x] **AC-04 (negative):** Given `localStorage` throws or holds an unknown value, when Studio loads, then it falls back to the default without a crash.
- [x] **AC-05 (negative):** Given a host passes `locale="xx"` or a partial `messages` override, then missing keys fall back to `en` and nothing renders a raw key.
- [x] **AC-06:** Given `vi`:
  - numbers show as `1.234,5` and dates as `27/11/2026` in UI metadata and (if Q4 = yes) in report tables and charts;
  - date-only values do not shift by time zone;
  - `DateField` still sends ISO dates.
- [x] **AC-07 (error state):** Given the API returns a known error `code`, then `vi` shows the Vietnamese sentence plus the correlation ID. Given an unknown code, the server's English message is shown as it is, plus the correlation ID.
- [x] **AC-08 (completeness):** A Vitest test fails if any `en` key is missing in `vi`, any `vi` value is empty, or the `{placeholders}` differ.
- [x] **AC-09 (layout):** In `vi`, phase-1 screens at 390 and 1440 px have no clipped or overlapping text. Screenshots are in `artifacts/screenshots/i18n-*`.
- [x] **AC-10 (SDK parity):** `EmbeddedReport` and the viewer render in `vi` when the host passes `locale="vi"`. The SDK writes neither `localStorage` nor `<html lang>`.

## Interfaces & impact

- **Files owned:** `packages/react-sdk/src/i18n/**`; the phase-1 files listed above; `apps/studio/src/main.tsx`, `tours.ts`, `shell.css`; `packages/react-sdk/src/styles.css` (overflow fixes only); optionally `apps/host-demo/src/main.tsx`.
- **Contracts and DB migrations:** none.
- **Public SDK API:** new optional props and exports only. Backward-compatible.
- **Behaviour change:** onboarding and tours now follow the language. They default to English for `en` users (today they are always Vietnamese).
- **Rollback:** revert the PR. No data or contract impact.

## Test plan / evidence

- **Unit:**
  - `i18n/i18n.test.tsx`: provider default, switching, fallback, plurals, `vi` formatting;
  - `i18n/catalog.test.ts`: completeness and placeholders;
  - `describeError`.
- **Studio:** a switcher test covering storage write, the broken-storage fallback and the sign-in toggle.
- **Regression:** all existing Vitest suites on `en`, plus `node scripts/verify.cjs`.
- **UI/UX:** a browser pane check on `api-sql` + `studio` at 1440 and 390 px in both languages, with a keyboard check of the switcher.

## Outcome (2026-11-27, phase 1)

**i18n layer** (`packages/react-sdk/src/i18n/`, no new dependency):

- `core.tsx`: `defineMessages`, `LocaleProvider`, `useT`, `useI18n`, `translate`, `t.rich`, plurals through `Intl.PluralRules` (`key_one` / `key_other`), memoized `Intl` formatters. Outside a provider everything is English, so nothing changes for a host that does nothing.
- `errors.ts`: `describeError` / `useErrorText` / `useErrorMessage`. A known server `code` gets a Vietnamese sentence with the English server text kept as "Chi tiết kỹ thuật"; an unknown code is shown exactly as the API returned it.
- `catalogs.ts`: `ALL_CATALOGS`, the 21 catalogs the completeness test walks.
- `GLOSSARY.md`: the Vietnamese terminology and button wording (loanwords as ADR-033 D6).

**SDK:** `locale` and `messages` props on `ReportingProvider` and `DynamicReportProvider`; `LanguageSwitcher` (`buttons` for sign-in pages, `select` for a top bar); `onboardingLabels(locale)`, with `DEFAULT_LABELS` now English. Converted: shared notices and tables, `ui/` primitives and `DateField` (Vietnamese month and weekday names), library, viewer, report table, parameter bar, dashboard canvas, ECharts wrapper, embed and embed panel, public links, snapshot, data sources, datasets, Excel importer, users and access, groups, access grants, API clients, platform manager, onboarding.

**Studio:** `locale.ts` (`drp.locale` in `localStorage`, every access in try/catch), `messages.ts` (69 shell keys), the switcher on the sign-in, change-password, token and picker pages and in both top bars, `<html lang>`, and `tours.ts` rewritten in both languages with the button names each language actually shows.

**Host demo:** a language select in the toolbar, passed to `ReportingProvider`.

**Numbers and dates** follow the locale (`en-US` / `vi-VN`) in UI metadata and in report tables, charts and KPIs. Date-only values keep `timeZone: 'UTC'`, so changing language never shifts a date. `DateField` still sends ISO.

**`scripts/check-i18n.cjs`** flags UI text outside the catalogs and runs inside `scripts/Verify.ps1` as a warning; the six phase-2 files are on its skip list.

**Evidence:**

- `node scripts/verify.cjs`: **exit 0** — Python contract tests, C# contract 115, smoke 246, typecheck, build, **Vitest 282/282** (226 before, 56 new).
- `node scripts/check-i18n.cjs`: 2 warnings, both intentional (`title="Report"` inside the iframe code sample, and the example name "Nguyễn Văn A" in a placeholder).
- Browser (Studio on `localhost:5173`, real workspace): English by default, switched to Vietnamese from the top bar; library, data sources, datasets and users and access checked at 1440 and 390 px. `scrollWidth === clientWidth` at 375 px, no clipped button, tab or table header, `<html lang="vi">`, `drp.locale = "vi"` kept after a reload. Screenshots: `artifacts/screenshots/i18n-*` (git-ignored).

**Not done / limitations:**

- **Phase 2** (ADR-033 Q2b): `studio.tsx`, `report-designer.tsx`, `visuals/visual-designer.tsx`, `visuals/registry.ts`, `visuals/analysis.tsx` and the chart notes in `chart-model.ts` are still English in both languages. Visual type names and field-well labels therefore stay English inside the viewer too.
- Server messages, exports (Excel, PDF) and e-mails stay English, as decided.
- No per-account language on the server; the choice is per browser.
- The sign-in and change-password switchers are covered by unit tests and CSS, not by a browser walkthrough, because that would have signed the owner out of their session.
- Date formats for "last signed in", "last used" and "created" now use `Intl` medium styles, so English reads "Nov 27, 2026, 3:04 PM" instead of the browser default.
- Blockers: none.
- Human acceptance: pending.

## Outcome (2026-11-28, phase 2)

Phase 2 removes the last English-only screens, so the whole tool follows the language.

**Converted:** `studio.tsx` (top bar, design progress, quick start, dataset picker, report tools,
canvas and paper toolbars, grouping and totals, dashboard ribbon, page tabs, all three editor panes,
visual cards, every toast), `report-designer.tsx` (columns, filters, sort, row limit, page setup,
header and footer, publish readiness), `visuals/visual-designer.tsx` (visual gallery, field wells,
format panel, suggestions), `visuals/analysis.tsx` (drill bar, filters, Top N, drill-down, time
grain) and the remaining notes in `visuals/chart-model.ts`.

**Visual registry (`visuals/registry.ts`):** its English text stays in place, because that text also
documents the structure. `visuals/visual-text.ts` (`useVisualText()` / `visualTextFor(locale)`) gives
the translated name, description, group and field-well labels, and `visual-text.test.ts` fails if the
catalog and the registry ever drift apart. The SDK exports both for hosts.

**Derived text** — the name of an aggregated measure ("Count of Revenue" / "Số lượng Revenue"), the
title a visual falls back to when its author gave none ("Revenue by Region" / "Doanh thu theo Vùng"),
the designer's hints and the KPI caption — now follows the language as well
(`i18n/messages/derived.ts`). None of it is stored: an author's own title always wins, so changing
language never rewrites a saved artifact. Every entry point takes an optional `locale` that defaults
to `en`, so existing callers are unchanged.

**The check is now strict.** `scripts/check-i18n.cjs` has an empty exemption list and runs as
`--strict` inside `scripts/Verify.ps1`, so new hard-coded UI text fails the gate. Two strings are
allowlisted with their reason: `title="Report"` inside the iframe code sample a host copies, and the
example person name in a placeholder.

**Evidence:**

- `node scripts/verify.cjs`: **exit 0** — Python contract tests, C# contract 115, smoke 246,
  `check-i18n --strict` clean, typecheck, build, **Vitest 314/314** (226 before TASK-033, 88 new).
- Browser (Studio on `localhost:5173`, real workspace, Vietnamese): the report designer, the
  dashboard designer, the visual gallery (every type name and group heading) and the derived visual
  titles all read Vietnamese; dates show as `01/01/2025`. Checked at 1440 and 390 px —
  `scrollWidth === clientWidth`, nothing clipped, `<html lang="vi">` kept across a reload.

**Catalogs:** 27 files, about 1,650 keys per language.

**Still English on purpose:**

- server messages, exports (Excel, PDF) and e-mails;
- customer content, IDs, aliases, SQL object names and codes;
- default page names (`Page 1`) and the `(copy)` suffix, because they are written into the saved
  artifact and must not depend on the language;
- aggregation codes, currency codes and developer code samples.

**Known nuance:** two timestamps that used to follow the browser's own locale now use the catalog's
`en-US` for English users, so an English user on an en-GB browser sees `3:04:05 PM` rather than
`15:04:05`.
