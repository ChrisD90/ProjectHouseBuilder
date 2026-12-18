# UI refactoring, December 2026

Branch: `refactor/ui-unification`, based on `main`.
Goal: no boilerplate and consistent UI elements. Mantine stays the UI library.
The app's UI stays German; this document and commits are English.

## Why Mantine stays

Mantine 8 ships static CSS (no CSS-in-JS runtime), so it is not what makes the app
slow. The real costs were a single 1.34 MB bundle, the retained iframe pages with their
own Bootstrap/vanilla-JS UI kit, and per-page hand-written write handling. Switching to
shadcn/ui, MUI, Chakra, Ant Design or a headless library would mean rewriting about
40,000 lines without fixing any of these.

## Phase 1: foundation (this branch)

### On-demand loading

- `lazy-page.tsx`: `lazyPage(() => import('./x'), 'Name')` loads one named page export
  on first visit. `PageBoundary` shows a loader while it downloads and offers a reload
  if a chunk is missing after an update. Saved data is unaffected by such an error.
- Pages in `shell.tsx`, the room/tile/OSB planners and the quantity calculator load on
  demand. Workshop plan previews moved to `workshop-quick-plans.tsx` for the same reason.
- `vite.config.ts` puts React, Mantine and TanStack Query into separate vendor chunks,
  which stay cached when only app code changes.

| | before | after |
|---|---|---|
| Initial app JS | 1,343 kB (409 kB gzip) | 229 kB (71 kB gzip) + vendor chunks 699 kB (218 kB gzip) |
| Initial CSS | 276 kB | 25 kB app + 223 kB Mantine |

### Shared building blocks

- `api.ts`: the HTTP client, free of UI imports. `core.tsx` re-exports it.
- `theme.ts`: Mantine theme and CSS variables. Put colors, radii and component
  defaults here instead of overriding Mantine classes in CSS. `NumberInput` defaults to
  the German decimal comma.
- `form-fields.tsx` → `AmountInput`: two decimals with German grouping (1.234,56).
  Range limits (`min`, `max`) stay explicit at each field.
- `use-record-editor.ts` → `useRecordEditor()`: form state for editing one record in a
  dialog. `open(record)` fills the form and marks it clean, `close()` hides it, and unsaved
  changes block navigation while it is open. Spread `editorProps` onto `<Editor>`.
- `dirty-guard.ts` → `useDirtyGuard()`: moved out of `shell.tsx`, so pages no longer
  import the whole app shell.
- `use-api-action.ts` → `useApiAction()`: one way to write data.

```tsx
const { busy, failure, send } = useApiAction();
await send({
  confirm: 'Firma endgültig löschen?',          // optional
  request: () => api('/api/contractors/' + id, 'DELETE'),
  onDone: () => close(),                         // optional, before refresh
  refresh: '/api/contractors',                   // dependent views via data-sync.tsx
  success: 'Firma gelöscht.',                    // optional
});
```

The sequence is fixed and unit tested (`api-action.test.ts`): a failed write never runs
the follow-up, refresh or success message, and nothing is retried automatically.
Use `useApiAction({ notifyErrors: true })` for actions outside a dialog; inside a
dialog show `failure` with `ErrorBox`.

### Reference page: master data

`master-data.tsx` uses `useRecordEditor` and `useApiAction` throughout. Writes inside a
dialog show errors inline; list actions (favorite, delete entry, restore defaults) show
them as notifications. Writes refresh dependent views through `data-sync.tsx` instead of
hand-picked query keys. The request payloads are unchanged.
Cancel now also clears `contractor_id` from the address, like the close button.

`tests/browser_master_data.cjs` covers create, cancel with discard, edit, favorite, trade
add/rename/delete, the duplicate-name server error, restoring defaults and delete, each
checked against the API. It passes on `main` and on this branch.

## Phase 2: pages on the shared blocks

| Batch | Pages | State |
| --- | --- | --- |
| A | document versions, funding documents, legacy costs, energy planning, document page | done |
| B | projects, document inbox, welcome tour, dashboard, general assistant | done |
| C | time tracking, project calendar, rooms, photos, work (to-dos and notes) | done |
| D | companion, self-work, tile planner, finance scenarios, funding plan, quantity calculator | done |
| E | inline styles, `.mantine-*` overrides and `!important` → theme and props | done |

Deliberate exceptions in batch C:

- Project calendar: save and delete first ask the server for the impact on the series and
  only then ask the user, inside one lock. A static `confirm` cannot express that, so these
  two keep `run`; "repeat as series" uses `send`.
- Photos: every action already runs through `useAsyncAction` with a page-level
  `onSuccess` that also notifies the photo views outside React Query. Only the form
  loading moved to `loadForm`. Upload and bulk edit hand the refresh to their parent.
- Work (to-dos and notes): list actions report errors as notifications and the editor
  shows them inline, so the page uses one `useAsyncAction` (one lock for both) instead of
  `useApiAction`. `useAsyncAction` gained `locked()` for synchronous checks before `busy`
  re-renders.

Batch D notes:

- The workshop record panel uses two actions like master data: dialog writes show errors
  inline, list actions (delete, archive, approve change orders) notify. Both refresh
  through the `companion` group in `data-sync.tsx`. The removed hand-picked keys
  `companion-overview` and `costs` were not used by any query.
- The small workshop tools (restore point, shopping status, house file, payment terms,
  glossary, templates, funding evidence) keep their requests and refreshes unchanged; only
  the hand-written busy/try/finally moved to `useApiAction({ notifyErrors: true }).run`.
  They now also lock against double clicks, which they did not before.
- Funding plan: its private `action()` helper was a copy of `useAsyncAction`; it is now an
  alias of `run`. Saving, AI checks and adopting are unchanged.
- Services already used the shared hooks.
- `tests/browser_workshop_actions.cjs` covers diary create/edit/archive/restore/delete and
  self-work archive/delete against the API. It passes on `main` and on this branch.

Batch E notes:

- `MultilineText` (`ui.tsx`) replaces 15 `Text` elements with a hand-written
  `whiteSpace`/`overflowWrap` style. `flex`, `minWidth` and `width` on Mantine
  components use style props (`flex`, `miw`, `w`). The 40 inline styles left are dynamic
  (drag transforms, grid positions, percentages, visibility), sit on plain elements or
  icons, or have no prop (`flexShrink`, `overflowY`).
- The theme gives AppShell, Modal and Accordion stable class names (`phb-shell-header`,
  `phb-shell-navbar`, `phb-shell-main`, `phb-modal-root`, `phb-modal-content`,
  `phb-accordion-chevron`). App-wide CSS targets those instead of `.mantine-*`. The
  remaining `.mantine-*` selectors are scoped under a component's own class.
- `!important` removed where specificity does the job (dashboard drag handle, scenario
  funding cell). Kept: print styles, `[hidden]` on workflow frames and the narrow-screen
  time-tracking filters, which must beat inline style props.
- Verified with screenshots of 29 views in light, dark and mobile, compared pixel by pixel
  before and after each step: identical except for time-dependent text on the scenario
  pages, which also differs between two runs without changes.

### Page stylesheets and load order

Lazily loaded pages brought their CSS in their own chunks, after `style.css`,
`page-headers.css` and `ui-density.css`. Equally specific rules then resolved differently,
for example `.scenario-page { max-width: 1800px }` started to win over
`.page { max-width: 1500px }`, which had applied on `main`. `page-styles.ts` now imports
all page stylesheets eagerly, in their previous order, before `style.css`. They add about
28 kB to the entry stylesheet; JavaScript stays split.

### Dialog stacking after on-demand loading

Lazily loaded pages create their dialog portals after the app-wide confirmation dialog.
Two places assumed that the topmost dialog is also the last one in the document:

- `static/request.js` picks the `If-Match` snapshot of the topmost dialog. With the old
  order it sent a stale snapshot of the dialog underneath, and the server answered 409
  (for example: delete a person's last time entry, then the person). It now orders open
  dialogs by z-index, with document order as tie-breaker.
- The confirmation dialog (`DialogProvider` in `core.tsx`) renders into its own container,
  which moves to the end of `<body>` whenever a question opens.

## Next steps

- Phase 2 is complete.
- Phase 3: port the retained iframe pages (offers, receipts, financing, schedule,
  data & backup) to React, then remove Bootstrap. These hold bookings and payments, so
  API workflow tests come first.

## Known issues found on `main`

- The Python suite (652 tests) passes on `main` and on this branch since the test fixes
  from `main` were merged.
- One request returns 404 on every page load, also on `main`.
- Browser tests still failing on `main` and on this branch, at the same step:
  `schedule_calendar`, `work_dialogs`, `request_safety` and `recovery_state` drive the
  retained iframe pages (old schedule view, offers, receipts) whose markup changed;
  `project_calendar` ends with an old `?task_id=` deep link that the React calendar no
  longer opens (self-work still links to it).
- `self_work` stops at a popover position check in the ChatGPT model guide,
  `funding_plans` needs a connected ChatGPT account, `project_documents` checks a card
  height and `dashboard` looks for a removed "Übersicht anpassen" button.
- `sidebar_header` looks for a removed "Alle Projekte" link and `react_ui` for the old
  iframe calendar.
