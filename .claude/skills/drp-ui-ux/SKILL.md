---
name: drp-ui-ux
description: Build or review DRP frontend UI (Studio, Report/Dashboard Designer, Viewer, DE screens, embedded SDK) to the repo's UX bar. Use when editing packages/react-sdk, apps/studio or apps/host-demo, adding a screen, component, visual or style, or reviewing UI/UX.
---

# DRP UI/UX

The user is a report designer, not a SQL author. Every screen earns its place by helping them finish a journey and **trust the numbers**. Full bar: `rules/05_UI_UX_QUALITY.md`; design and copy proposals: `docs/ux/` (`08_DESIGN_SYSTEM_AND_ACCESSIBILITY.md`, `06_UI_STATES_AND_COPY.md`, per-screen `UX-00N_*.md`).

## Stack facts

- React 19 in `packages/react-sdk/src`; Studio and host demo are thin shells in `apps/`. Plain CSS in `packages/react-sdk/src/styles.css`, scoped under `.drp` / `.drp-app`; no CSS framework, no global selectors (the SDK is embedded in other apps).
- Controls are Radix primitives wrapped in `src/ui/` (`Select`, `OptionSelect`, `Menu`, `Popover`, `Toggle`, `IconButton`, date field) per ADR-020. Reuse them; a new primitive goes there, wrapped the same way. Portalled content carries the `drp` class so tokens apply outside the root.
- Colours and spacing come from `--drp-*` tokens (`--drp-ink`, `--drp-muted`, `--drp-teal`, `--drp-accent*`, `--drp-line*`, `--drp-surface`, `--drp-danger`, `--drp-shadow-*`, `--drp-radius`). New values become tokens; the host brand is never assumed.
- Charts: ECharts 6 via `src/visuals/` (`echarts-setup.ts` registers only what is used; `registry.ts` defines visual types and field wells; ADR-017/018). A new visual type also touches the dashboard contract → `drp-contract-change`.
- UI copy is English, sentence case, plain words (no SQL, schema or grain jargon to customers).

## Build checklist

Every item applies to every data-bound component you add or change:

1. **State matrix**: loading (skeleton in place), data, empty dataset vs zero results after filters (different copy and next action), 401 / 403 / 404, network error with retry, schema/field changed (never silently rebind), saving / saved / unsaved / conflict, long-running export. Copy follows `docs/ux/06_UI_STATES_AND_COPY.md`; errors are surface-specific and show the correlation ID.
2. **Data trust**: Preview vs Draft vs Published is visible; applied filters and cross-filter source are shown with Clear; stale async responses are discarded (AbortController / generation counter); null vs zero are distinct; totals match the query.
3. **Keyboard**: every drag/drop action has a keyboard path; focus order toolbox → canvas → properties → preview; Escape closes and focus returns; icon buttons have accessible names; tooltips open on focus.
4. **Accessibility (WCAG 2.2 AA)**: 4.5:1 text, 3:1 UI indicators, visible focus, labels (never placeholder-as-label), table headers, meaning never by colour alone, `prefers-reduced-motion` respected.
5. **Embeddable**: works in a 960×700 and a 390×844 container as well as 1440×900 and 1280×800; Save/Publish stay reachable; the SDK takes no global focus or scroll.
6. **Safe actions**: publish/delete confirm with the concrete consequence; drafts are never lost on reload or navigation without a confirm.

## Tests and evidence

- Vitest + Testing Library beside the source (`*.test.tsx`); query by role and accessible name. Radix selects are driven with `pickOption` / `selectedValue` from `src/ui/test-utils.ts`. Cover the state matrix, not just the happy path.
- There is no browser E2E suite (removed with Demo mode, ADR-027); journeys are checked by hand in the browser pane.
- Look at it: start `api-sql` + `studio` (or `host-demo`) from `.claude/launch.json`, sign in with a DRP account (the host demo needs a pasted access token), walk the task with the keyboard, resize to the four sizes above, check text contrast with computed styles. Screenshots go in `artifacts/screenshots/` named `<screen>-<state>-<size>.png`.
- Frontend PR handoff adds the UX artifacts from `rules/05` (user task wireflow, state matrix, screenshots desktop + narrow, keyboard walkthrough). No browser available → write "Not verified", never an invented screenshot.

## Review mode

Score each dimension of the `rules/05` scorecard (task completion, feedback and recovery, consistency, data trust, accessibility, responsive) 0 = blocked, 1 = partly, 2 = works, with the evidence for each. Any 0 on a P0 journey blocks acceptance. Report findings to the owner; a reviewer does not silently rewrite the implementation.

Done when every checklist item is met or listed as a gap, and the evidence above exists.
