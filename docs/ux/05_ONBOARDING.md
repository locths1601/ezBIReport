# First-run Onboarding — Data Engineer and Customer

## Principle

Onboarding is contextual, role-aware, **optional and resumable**. It is not a compulsory 12-step product tour. Teach the minimum to reach the first successful outcome. It must not hide real errors, override permissions or write real source configuration without explicit user action.

## A. DE onboarding (first published dataset)

```text
Welcome to Data Engineering
Prepare trusted datasets so customers can build reports safely.
[Set up SQL source] [Import Excel] [Explore example] [Skip for now]

Checklist:
□ Connect or select an approved source alias
□ Register a dataset and review field types/grain
□ Validate and publish version 1
□ Grant access to a workspace/group
```

The SQL setup action is only available to appropriately authorized users. If infrastructure provisioning is restricted to an operator, the UI explains the hand-off and gives a safe request flow, not an insecure credentials form.

## B. Customer onboarding (first report)

```text
Welcome to Reporting Studio
Build your own reports using datasets prepared by your data team.
[Create my first report] [Browse approved datasets] [Watch a 90-second guide] [Skip]

Checklist:
□ Select a dataset
□ Add a table or chart
□ Preview the result
□ Save draft and publish
```

If there are **zero granted published datasets**, do not take the user into an empty report canvas. Show reason: `No datasets available to you yet` plus `Contact your workspace administrator` / `Request access` if process exists. Display no credential or source-configuration CTA to customer.

## C. First-visual hints (progressive)

| Trigger | Hint | Exit |
|---|---|---|
| Dataset chosen, empty canvas | `Add a Table or choose a chart to get started.` | Visual added or dismiss |
| Bar chosen, no category | `Choose a category field such as Region.` | Category assigned |
| Bar chosen, no measure | `Choose a numeric measure, such as Revenue.` | Measure assigned |
| Preview first success | `Your preview is ready. Save your draft to keep these changes.` | Saved or dismiss |
| Publish blocked | Show a **readiness checklist**, not a generic toast. | Validation resolved |

## User preference state

- Prefer server-side user/workspace preference when available; if using client-only demo dismissal, scope by stable authenticated user + workspace + tour version, never by token or credentials.
- Store `tourVersion`, `completedSteps`, `dismissedAt`; reset intentionally for new major tour version.
- Always provide **Help → Restart tutorial** and an accessible `Skip` / `Close` control.
- Avoid auto-opening a blocking dialog every time the report opens. After first dismissal, rely on contextual help and checklist.
- Track onboarding telemetry **without business row values, access tokens or PII**. Proposed events: `onboarding_started`, `dataset_selected`, `first_visual_added`, `preview_succeeded`, `draft_saved`, `artifact_published`.

## Suggested microcopy (English UI baseline)

- `Start with your data` / `Choose a published dataset to build a report.`
- `Only datasets shared with you appear here.`
- `Your data team hasn't published a dataset to this workspace yet.`
- `Try the sample workspace` **only when demo mode is explicitly enabled**.
- `You can come back to this guide any time from Help.`
- `You have unsaved changes. Leave without saving?`

## Test cases

1. DE first login sees DE onboarding; customer does not see DE steps.
2. Creator with zero grants sees request-access next action, not broken select.
3. Tour can be skipped/reopened and doesn't block Save/Publish.
4. New major tour version may be offered again; doesn't repeat on every navigation.
5. Keyboard focus enters and exits tour correctly; Escape/dismiss restores focus.
6. Embedded host does not redirect to standalone route or cover host navigation.
