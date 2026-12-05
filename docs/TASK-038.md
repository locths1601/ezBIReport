# TASK-038 — React Aria Components replace the Radix primitives

- **Decision:** [ADR-038](adr/ADR-038-react-aria-components.md), accepted by the owner 2026-12-05 ("sử dụng React Aria Components đi") after the deployed walkthrough ([UX-009](ux/UX-009_DEPLOYED_WALKTHROUGH_2026-12-05.md)).
- **Priority / status:** P2, **Ready for Review** (2026-12-05, browser check done). Size: M. Owner: Frontend.
- **Depends on:** nothing new; ships with the next SDK build.

## Goal & user impact

Controls keep their look and keyboard behaviour but now sit on an actively developed, strongly
accessible primitive library, opening a path to keyboard-accessible drag & drop and richer
date/table primitives later. No screen or wire contract changes.

## In scope / Out of scope

**In:**

- `react-aria-components` 1.23.0 (pinned) replaces `radix-ui` in `@drp/react-sdk`.
- Rewritten wrappers in `src/ui/index.tsx` (`Select`, `OptionSelect`, `Menu`, `MultiSelect`, `Popover`, `Toggle`, `IconButton`), the date-field popover, and the HelpMenu in `onboarding.tsx`; wrapper APIs unchanged, so screens are untouched.
- `styles.css` state selectors on React Aria data attributes; `--radix-*` variables replaced.
- Test driving through `ui/test-utils.ts` (`pressEnter`, `selectTrigger`, `closeMenu`); jsdom `CSS.escape` polyfill.
- `THIRD_PARTY_NOTICES.md` regenerated (Apache-2.0 react-aria tree; Radix removed).

**Out:** any visual redesign; drag & drop rework; UX-009 findings (labels, routing, shell) — separate tickets.

## Behaviour notes (deliberate changes)

- A select trigger is a `button` whose accessible name is "<shown value> <label>" (React Aria's
  pattern), no longer a bare `combobox` named only by the label; tests use `selectTrigger`.
- Open menus and multi-select lists are modal to assistive tech (the rest of the page is
  aria-hidden while open), matching React Aria's recommended behaviour; Radix was non-modal.
- The multi-select list still stays open while ticking items; menus still close on action.

## Acceptance criteria

- [x] **AC-01:** every wrapper keeps its exported API; no screen file changed. *Evidence: only `src/ui/*`, `onboarding.tsx`, `styles.css`, tests and docs in the diff.*
- [x] **AC-02:** full Vitest suite green. *384/384 (36 files).*
- [x] **AC-03:** keyboard paths still tested: select opens and picks from the keyboard, menu runs items, multi-select keeps the list open, calendar grid navigation. *ui.test.tsx, date-field.test.tsx.*
- [x] **AC-04:** no `radix-ui` left in dependencies or source. *package.json, grep clean; THIRD_PARTY_NOTICES regenerated.*
- [x] **AC-05:** visual walkthrough in local Studio (api-sql + studio, owner signed in): Help menu (header, separator, items), Zoom and Paper size selects (open, pick, check mark, focus ring), the KPI ⋯ menu (shortcut, red Remove), the + Add field picker (scrolling list), the Show title toggle (on/off) — at 1440×900; 390 px layout stacks correctly. Only console error: the pre-sign-in 401. *2026-12-05.*

## Rollback

Revert the commit; `radix-ui` returns via package.json and the old selectors in styles.css.
