# ADR-038 — React Aria Components replace Radix UI primitives

- Status: **Accepted by the owner on 2026-12-05** ("sử dụng React Aria Components đi").
- Date: 2026-12-05.
- Context: ADR-020 chose Radix UI primitives for the SDK's controls. Radix development has slowed while
  the same niche is served by actively developed libraries. The 2026-12-05 walkthrough of the deployed
  server (docs/ux/UX-009) raised the UI bar, and the SDK's constraints still rule out styled kits:
  the SDK is embedded in customer pages, so a library must bring **no global CSS**, keep the look in
  DRP's own `--drp-*` tokens under `.drp`, and hold WCAG 2.2 AA with full keyboard paths (rules/05).
- Options considered:
  1. Stay on Radix: no migration cost, but a slowing upstream and no path to accessible drag & drop
     or richer date/table primitives.
  2. **React Aria Components** (Adobe, Apache-2.0): unstyled, strongest accessibility record,
     actively developed, React 19 support, and `react-aria` hooks later give keyboard-accessible
     drag & drop for the designer toolbox.
  3. Base UI: closest API to Radix, but younger, and it brings no drag & drop or date machinery.
  4. Styled kits (Ant Design, MUI, Mantine, Chakra, Tailwind-based kits): global resets or runtime
     CSS-in-JS break the embedding contract; rejected as in ADR-020.
- Decision: use **`react-aria-components` 1.23.0** (pinned exactly). The ADR-020 wrapper layer stays
  the seam: only `packages/react-sdk/src/ui/` (and the two direct uses in `onboarding.tsx`'s HelpMenu
  and `date-field.tsx`'s calendar popover) change; the exported `Select`, `OptionSelect`, `Menu`,
  `MultiSelect`, `Popover`, `Toggle`, `IconButton`, `DateField` APIs do not, so screens are untouched.
  DRP still owns the whole look in `styles.css`; portalled popups keep the `drp` class.
- Mapping: Select → `Select/Button/SelectValue/Popover/ListBox`; Menu and MultiSelect →
  `MenuTrigger/Menu` (multi-select keeps `selectionMode="multiple"`, which leaves the list open);
  Popover → `DialogTrigger/Popover/Dialog`; Toggle → `Switch`; IconButton tooltip →
  `TooltipTrigger/Tooltip`; the date field keeps DRP's own input, parser and calendar grid and only
  swaps the popup shell (standalone `Popover` with `triggerRef`).
- Consequences:
  - `radix-ui` is removed from the SDK's dependencies; `react-aria-components` (Apache-2.0) and its
    `@react-aria`/`@react-stately` tree replace it in `THIRD_PARTY_NOTICES.md`.
  - State selectors in `styles.css` move from Radix's `data-state` to React Aria's data attributes
    (`data-selected`, `data-focused`, `data-placeholder`, `aria-expanded` on triggers), and the
    `--radix-*` layout variables are replaced (`--trigger-width`, fixed max-heights).
  - React Aria positions popups with inline styles, as Radix did: hosts with a strict CSP still
    need inline styles allowed.
  - Tests keep driving controls through `ui/test-utils.ts`; keyboard activation needs a full
    keydown+keyup pair (React Aria fires presses on key up), and jsdom keeps the ADR-020 polyfills.
  - 1.23.0 marks `Switch` and the Select `selectedKey` API as deprecated in favour of
    `SwitchField`/`SwitchButton` and `value`/`onChange`; the wrappers use the new Select API and keep
    `Switch` (label-wrapped control, still supported) until a later cleanup.
  - ADR-020's primitive choice is superseded by this ADR; its theme/token decisions stand.
