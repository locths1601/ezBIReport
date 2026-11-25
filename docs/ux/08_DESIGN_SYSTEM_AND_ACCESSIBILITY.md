# Design System & Accessibility Rules (proposal)

## Goals

The user should understand hierarchy, navigate confidently, trust data, and finish a report without knowing SQL. The current screenshot suggests weak hierarchy/very small caption text and a large vacant preview area. **Confirm exact CSS values in actual app before treating as a measured violation.**

## Layout / spacing tokens

- Use a centralized token layer (CSS variables or existing host theme API) rather than scattered literal values.
- Suggested spacing scale: 4, 8, 12, 16, 24, 32 px; align forms/actions to 8px baseline.
- Suggested default label/body sizes: 12/14–16px; avoid 10px for important explanatory text; headings use a clear 16/20/24/32px scale.
- Sidebar: one collapsible navigation group per role; top bar includes Workspace/Artifact identity + state.
- Designer: field panel ~250px, inspector ~280–320px when width allows; canvas takes remaining width, with resizable panels where feasible.
- Preserve space for key actions; Save/Publish must not disappear when narrow or when zoomed.

## Semantic tokens

```css
/* Illustrative values; align with existing brand design system before adoption. */
:root {
  --drp-space-1: 4px;
  --drp-space-2: 8px;
  --drp-space-3: 12px;
  --drp-space-4: 16px;
  --drp-space-6: 24px;
  --drp-radius-md: 8px;
  --drp-focus-ring: 0 0 0 3px var(--drp-focus-color);
  /* color tokens: surface, muted, border, text, focus, danger, success, warning */
}
```

Do not impose unrelated brand rework; current `clarity` visual identity can be retained, but **small pale text must be measured** for readability/contrast.

## Components to standardize

- `PageHeader`: breadcrumb + title + single primary CTA.
- `ResourceList`: search/filter/sort/pagination/skeleton/empty/error.
- `StatusBadge`: Draft, Validated, Published, Error (text+color).
- `FieldChip`: field type + accessible label + description.
- `VisualizationTile`: icon/name/tooltip/disabled reason.
- `BindingInspector`: required slot labels, inline validation.
- `EmptyState`: explanation + exactly one primary next action.
- `ErrorPanel`: safe reason + retry/recovery + correlation ID.
- `OnboardingChecklist`: progress, skip, resume, Help relaunch.
- `SaveState`: saving/saved/unsaved/conflict.

## Accessibility baseline

- Target WCAG 2.2 AA: text contrast 4.5:1 for normal text, meaningful UI indicator contrast 3:1, visible focus; check actual rendered colors with tooling/manual tests.
- Every icon button has accessible label; tooltips open on focus and hover, Escape closes; important instructions remain in panel text.
- Keyboard can add and configure every P0 visualization without drag-and-drop; chart data available in an accessible tabular representation.
- Tabs use correct roving focus/semantics; dialogs trap and restore focus; errors are announced without infinite ARIA live spam.
- Avoid using color alone for field type, state, failure or chart legend.
- Respect `prefers-reduced-motion` and host embed scroll containment.

## Responsive evidence required

| Mode | Minimum test target | Key assertion |
|---|---|---|
| Desktop | 1440×900 | navigation/fields/canvas/inspector all accessible; no clipped CTA |
| Laptop | 1280×800 | save/publish and preview accessible; no overlap |
| Embedded host | 960×700 container | panels collapse cleanly, host focus/scroll unaffected |
| Narrow host/mobile | 390×844 container | field picker, tool selection and actions usable via drawers/tabs |

A full A4 canvas can pan/zoom in narrow mode; **the user must still be able to reach all settings and leave safely**.

## Visual review score (not arbitrary aesthetics)

Each dimension rated 0=blocked, 1=partly, 2=works: **discoverability, task continuity, feedback/recovery, data trust, consistency, keyboard access, narrow-host usability**. Any 0 in a P0 journey blocks PO acceptance even if screenshot looks attractive.
