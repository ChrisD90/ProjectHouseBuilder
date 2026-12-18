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

## Next steps

- Phase 2: move the remaining React pages to the shared blocks, and remove inline styles
  and Mantine class overrides.
- Phase 3: port the retained iframe pages (offers, receipts, financing, schedule,
  data & backup) to React, then remove Bootstrap. These hold bookings and payments, so
  API workflow tests come first.

## Known issues found on `main`

- 27 Python tests fail and 1 errors on `main` already (stale revision numbers and
  source-text assertions, and a few behavioral ones such as offer amount edits returning
  409 and a time-tracking backup round trip). This branch adds no new failures.
- One request returns 404 on every page load, also on `main`.
