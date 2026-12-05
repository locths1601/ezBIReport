# ADR-020 — Radix UI primitives and a DRP theme for SDK controls

- Status: **Accepted by the owner on 2026-11-19** ("Radix UI + theme hiện đại tự làm").
  **Primitive choice superseded by [ADR-038](ADR-038-react-aria-components.md) (2026-12-05)**: the wrappers in
  `src/ui/` now sit on React Aria Components. The wrapper seam, the DRP theme and the token decisions here stand.
- Date: 2026-11-19.
- Context: Buttons, dropdowns and tabs in `@drp/react-sdk` used native browser controls with dated styling. A native `<select>` opens an operating-system list that cannot be styled, so dropdowns looked old on Windows. The SDK is embedded in customer applications, so a UI library must not bring global CSS that changes the host page.
- Options considered:
  1. Fluent UI v9: Power BI look, larger bundle, CSS-in-JS runtime.
  2. Radix UI primitives + a DRP theme: unstyled, accessible behaviour (focus, keyboard, ARIA), no CSS of its own.
  3. Mantine, MUI or Ant Design: global CSS and a strong look of their own.
- Decision: use **`radix-ui` 1.8.1** (MIT, pinned exactly), imported per primitive. DRP owns the visual design in `styles.css` through design tokens (`--drp-*`).
  - Primitives used: Select, DropdownMenu, Popover, Tooltip and Switch, wrapped in `packages/react-sdk/src/ui/` (`Select`, `OptionSelect`, `Menu`, `Popover`, `Toggle`, `IconButton`). Tabs keep DRP's own ARIA tab component, restyled.
  - Portalled content (menus, select lists, popovers, tooltips) carries the `drp` class so tokens and fonts apply outside the SDK root, and sits above full-screen mode.
- Consequences:
  - Dependencies: `radix-ui` and its `@radix-ui/*` and helper packages (all MIT). `scripts/generate-third-party-notices.cjs` now walks the SDK's whole production dependency tree; `THIRD_PARTY_NOTICES.md` lists 76 packages (73 MIT, plus Apache-2.0 ECharts, BSD-3-Clause zrender and 0BSD tslib).
  - Tests open a Radix Select from the keyboard and pick its option; jsdom needs small polyfills (`hasPointerCapture`, `scrollIntoView`).
  - Controls keep their accessible names, so the user-visible behaviour and keyboard paths stay testable. Dropdowns are now `combobox` buttons with a `listbox`, not native `<select>` elements; tests pick options through `ui/test-utils.ts`.
  - Radix positions popups with inline styles; hosts with a strict Content Security Policy must allow inline styles (ECharts already needs this).
