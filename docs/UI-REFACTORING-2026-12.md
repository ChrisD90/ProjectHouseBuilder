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
- Phase 3 is complete: the iframe pages (offers, receipts, financing, data & backup) were
  ported to React, the schedule was retired, and Bootstrap and the classic assets were
  removed. These hold bookings and payments, so API workflow tests came first.
  - **3A done: Daten & Backups** is the native page `frontend/src/data-management.tsx`.
    It calls the same endpoints as before (`/api/backup/*`, `/api/data/reset`,
    `/api/ocr/status`); their project isolation, restore and reset are already covered by
    `tests/test_project_backups.py` and `tests/test_data_management.py`. Restore and reset
    keep the typed confirmation phrases and the extra confirmation. Export links pass
    `?project_id=` because plain downloads send no project header.
    `templates/daten.html` and `static/daten.js` stay as the `?_classic=1` fallback until all
    classic templates and Bootstrap are removed together at the end of Phase 3.
  - **3B done: Kredite & Eigenkapital** is the native page `frontend/src/financing.tsx`
    with `financing-loan.tsx` (contract, AI prefill, payout profile, documents),
    `financing-drawdown.tsx` (bank drawdown draft, review, submit, payout confirmation),
    `financing-usage.tsx` (credit chooser, usage booking) and the pure projections in
    `financing-model.ts`. Every booking calls the same endpoints as before; `request.js`
    still adds the idempotency keys for `/api/financing/` writes.
    - API coverage was already broad in `tests/test_financing.py` and
      `tests/test_workflow_upgrades.py`. Added: rejecting a drawdown books nothing and
      closes it for payout, a second rejection and undo.
    - `financing-model.test.ts` covers the credit history (ported from
      `tests/test_credit_activity.cjs`), unassigned receipts, card totals, usage
      candidates, payout shares and the AI field merge.
    - `tests/browser_financing_workflows.cjs` drives every booking path through the UI and
      checks the API after each step: equity create/edit/delete, manual payout and
      repayment with reversal, invoice payment from a loan, drawdown draft, position edit,
      submit with ZIP download, bank rejection, partial payout with receipt shares and its
      undo, payout profile, loan documents, resuming a draft and the AI review link.
    - Changed behaviour: confirming a payout is one dialog with date, amount and, for a
      partial payout, one field per receipt, instead of a chain of prompts. The amounts
      must add up before it can be booked; the confirmation id stays the same for retries.
    - `static/credit_activity.js`, `static/finanzierung.js` and `templates/finanzierung.html`
      stay as the `?_classic=1` fallback until the end of Phase 3.
  - **3C done: legacy construction schedule retired (decision 2026-12-20).** The old schedule
    (`templates/index.html`, `app.js`, `schedule_views.js`, `gantt_drag.js`,
    `initial_schedule.js`, `schedule_chat.js`, `task_completion.js`) with its Gantt, week and
    month views, AI initial plan, AI plan chat, company suggestions and "clear plan" is no
    longer offered. Since migration 0038 the native calendar uses its own events, and the old
    plan was only reachable through deep links.
    - `frontend/src/legacy-plan.tsx` renders native dialogs for `?task_id=` and `?phase_id=` on
      every page, so links from self-work, photos and to-dos keep working. The work package
      dialog edits name, status, planned end, actual dates and notes and offers completing and
      reopening with a confirmation; a completed package only accepts notes, as the server
      enforces. Phase, trade, execution type, company, duration and dependencies are shown
      read-only. The phase dialog edits title, dates and description, lists its work packages
      and completes the phase with a confirmation. Both carry the source to-dos and photos.
    - `?legacy_schedule=1`, `?firmenvorschlaege=1` and `?schedule_job=` (review links of AI
      schedule jobs) show a notice that the plan was retired.
    - The schedule API is unchanged; no data is removed. Exports and backups still contain
      work packages and phases.
    - Removed with it: the iframe framing in `shell.tsx`, `services.tsx` and `work.tsx`,
      `embed.js/css`, Bootstrap, `shell.js/css`, `ui.js/css`, `phb-workflow.js/css`,
      `import_jobs.js`, `chatgpt.js/css`, `components.js`, `project_context.js`,
      `project_work.js/css`, `style.css`, `buttons.css`, the template folder and the
      `_classic` handling in Flask and Vite.
    - Tests: the template-only modules (`test_sidebar_ui`, `test_ui_design`,
      `test_workflow_architecture`, `test_dialog_audit`) and the Node tests for deleted scripts
      were dropped; `tests/test_static_assets.py` keeps the remaining static contracts. The
      browser tests `multi_projects`, `dialog_navigation`, `project_calendar`, `react_ui`,
      `receipt_phase_ui` and `work_dialogs` now drive the native dialogs;
      `schedule_calendar` and `project_start` (Gantt-only features) were deleted.
  - **3D done: receipt details and upload.** `/belege/<id>` is the native page
    `frontend/src/receipt-detail.tsx` with `receipt-fields.tsx` (attribution and invoice
    data), `receipt-payments.tsx` (payments, assignment, undo) and the pure rules in
    `receipt-model.ts`. The upload dialog on `/belege` is `receipt-upload.tsx` and runs
    through the shared import queue (`bridge.imports`), so foreground review, background
    handoff and "without analysis" drafts behave as before. The page reads
    `GET /api/receipts/<id>/editor` and writes through the same endpoints as the classic
    dialog.
    - `receipt-model.ts` carries the consistency rules of the classic
      `updateInvoiceControls` (accepted offer sets supplier, category and budget; a company
      sets the trade; gross and tax rate recalculate net and VAT; switching to a till
      receipt resets the billing type). `receipt-model.test.ts` covers them.
    - `tests/test_receipt_detail_workflows.py` adds API coverage in page order: draft save,
      booking refused without a company, partial and overpaid payments, assigning and
      detaching a source, unbook and delete refused while paid, gross below paid refused,
      till booking capacity checks, and file removal when a draft is deleted.
    - `tests/browser_receipt_detail_workflows.cjs` drives every booking and payment path
      through the UI and checks the API after each step. Seventeen receipt browser tests
      were rewritten from the iframe DOM to roles and labels.
    - Deliberate server behaviour kept: a receipt without an attribution can still be
      booked through the API (legacy data). The page enforces an attribution before
      booking instead.
    - Layout: the original document preview takes 7 of 12 columns and stays in view while
      the form scrolls; hints sit below their fields so paired fields line up.
    - `data-sync.tsx` now refreshes the editor, payment and till source queries when
      receipts, financing, offers, companies, trades, categories, self-work or the budget
      change elsewhere. `api()` errors carry the HTTP `status` and the server's `code`.
    - Classic `templates/belege.html` and the receipt parts of `static/app.js` stay as the
      `?_classic=1` fallback until the end of Phase 3.
  - **3E done: offers.** Done in three steps, each with its own commit.
    - Step 1: `frontend/src/offer-model.ts` is a pure port of the classic offer rules
      (`offers.js`, `offer-selection.js`, `offer-dates.js`): sorting, stages, money and
      date parsing, gross/net/VAT recalculation, position checks, totals, own-work
      preview, reconciliation and the sum scenario. `offer-model.test.ts` takes its
      expected values from `tests/test_offer_selection.cjs` and `test_offer_amounts.cjs`.
      `tests/test_offer_page_workflows.py` covers the API in page order: manual and PDF
      drafts, stale tokens, positions, acceptance with and without a confirmation PDF,
      payment completion, acceptance reversal, own work and attachments.
    - **Step 2 done: `/angebote/<id>` is the native page `frontend/src/offer-detail.tsx`.**
      It reads `GET /api/offers` (there is no single-offer endpoint) and `GET /api/costs`
      for the companies, and writes through the same endpoints as the classic editor:
      `PATCH /api/offers/<id>/draft` with the `amounts_token`, `PUT .../positions`,
      `.../positions/import-preview` and `import-apply`, attachments, versions and
      `reverse-acceptance`. The positions dialog and import live in
      `offer-position-dialogs.tsx`; `offer-positions.tsx` holds the position editor that
      the list's draft review will reuse in step 3.
      - Unchanged behaviour: positions, a new PDF version and acceptance reversal need a
        saved form first; uploading or deleting attachments keeps unsaved input and does
        not cause a false conflict on the next save (the form's version token is
        acknowledged after the page's own write). A new company is created in the master
        data, or an existing one with the same name is reused.
      - Amounts follow the classic rules: a changed rate recalculates from the last gross
        or net entry, never from VAT; with manual VAT a new gross moves net and a new net
        or VAT moves gross. `recalculate` in `offer-model.ts` gained the VAT case.
      - The detail page no longer shows the work-item button; to-dos stay on the list tile,
        as the classic page asserted.
      - `api()` errors now also carry the server's JSON body as `details`, so the import
        can mark the rows the server names.
      - Browser tests: `browser_offer_detail_workflows.cjs` drives the page through roles
        and labels and checks the API after each step. It replaces
        `browser_offer_subpage`, `browser_offer_position_overview` and
        `browser_offer_import_feedback`. `offer_editor`, `offer_extensions` and
        `offer_dates_tax` keep only their list parts. `dialog_navigation`, `pdf_scroll`,
        `project_lifecycle`, `project_work_funding`, `receipt_subpage` and
        `recovery_state` now use the native page.
      - `pdf_scroll` no longer checks the rendered end marker of the offer PDF: a wide
        native preview shows Chromium's PDF sidebar, which scrolls inside the viewer, so
        scrolling the outer viewer document no longer moves the page. The preview is
        sticky like the receipt preview, and the test checks that it ends inside the
        viewport.
    - **Step 3 done: `/angebote` is the native page `frontend/src/offer-list.tsx`.**
      - The list shows the six figures, the category filter, the sorting (saved per
        project), tiles with acceptance, rejection, payment completion, invoices, to-dos
        and deletion, the sum scenario, the rejected offers and the AI comparison
        (`POST /api/ai/offers/compare`, only with a connected ChatGPT session).
      - `offer-list-dialogs.tsx` holds acceptance (offer as is, or an order confirmation
        PDF with the final gross value) and the invoices of an accepted offer.
      - `offer-capture.tsx` is one dialog with the tabs "Erfassen" (PDF into the import
        queue, or manual entry with `offer:manual:new` recovery) and "Prüfen".
        `offer-review.tsx` holds the review cards of offer drafts and new version drafts;
        they reuse the position editor. A card reloads from the server only while it is
        unchanged. Closing the dialog after "verwerfen" also clears the local recovery
        copies, so a discarded edit does not come back.
      - The company dialog moved to `offer-company.tsx`, shared with the detail page.
      - Deep links: `?offer_id=<id>` opens `/angebote/<id>`; `?offer_draft=<id>` opens the
        review at that draft or version draft (the address the import queue uses). A
        finished import reloads the list unless the dialog is open; `services.tsx` now
        sends `phb-import-updated` to the window as well as to framed pages.
      - Deviation: the review dialog closes once the last draft is promoted, deleted or
        discarded. With further drafts it stays open on them; the classic dialog always
        closed.
      - **Fixed: "Neue Rechnung zuordnen" lost its offer (regression of step 3D).** The
        native receipt list ignored `/belege?offer_id=<id>`. It now opens the upload with a
        note, and the review page preselects the link to the offer, as the classic page
        did.
      - `Metrics` uses the wide breakpoint for five or more figures; six amounts overflowed
        at 1040 px beside the menu.
      - Browser tests: `offer_panels`, `offer_selection`, `offer_payment_completion`,
        `offer_editor`, `offer_extensions`, `offer_dates_tax`, `list_sorting`,
        `import_deletion`, `work_dialogs`, `react_ui`, `project_lifecycle`,
        `project_work_funding` and `offer_detail_workflows` drive the native list. The
        load-failure check in `react_ui` now uses the classic schedule, the last framed
        page.
  - **Classic pages removed (after 3E).** All pages except the legacy schedule are React
    only now:
    - The `PHB_UI=classic` switch and the classic routes for `/kosten`, `/angebote`,
      `/angebote/<id>`, `/belege`, `/belege/<id>`, `/finanzierung`, `/energieplanung`,
      `/stammdaten`, `/dokumente`, `/projektunterlagen` and `/daten` are gone. `?_classic=1`
      on these paths now serves the React app. Without a frontend build, page requests get
      503 with a build hint.
    - Their templates and page scripts/styles were deleted (offers, receipts, costs,
      financing, credit activity, documents, master data, data & backups, energy planning,
      workflow dialogs). The service worker cache was bumped and pruned; a test now checks
      that every cached asset exists.
    - The Node unit tests for the deleted scripts (`test_offer_amounts.cjs`,
      `test_offer_selection.cjs`, `test_credit_activity.cjs`) were dropped; their cases
      live in `offer-model.test.ts` and `financing-model.test.ts`.
    - Python template tests now cover only `templates/index.html`. Classic DOM assertions
      for removed pages were dropped; API and data-safety assertions were kept. The
      backup/reset scenarios in `test_data_management` copy the React shell into their
      temporary root instead of loading `/daten` as a classic page. The offer detail test
      now checks the project boundary on the API (list, versions, patch).
    - `dev/browser_regressions.py` drove the classic DOM and was deleted; the Node browser
      tests cover these workflows.
    - Browser tests: the classic sections of `document_versions`, `project_documents` and
      `receipt_entry` were dropped, and `receipt_template_upgrade` (classic receipt markup
      only) was deleted. `funding_plans` now removes its mocked ChatGPT status before it
      switches sharing off; it used to pass only when a service worker registered by a
      classic page happened to bypass the mock.
    - The legacy schedule stayed classic until step 3C, which retired it.

## Typed code (December 2026)

### Browser code: TypeScript only

The last plain scripts in `static/` were ported to TypeScript modules in
`frontend/src/runtime/`. They are imported directly; the `window.PHB*` globals are gone.

| Former script | Module | Used for |
| --- | --- | --- |
| `request.js` | `request.ts` | API transport: project header, `If-Match` tokens, idempotency keys, timeouts, conflict and "outcome unknown" notices. `snapshot`, `versionOf`, `acknowledge` replace `PHBRequests.*`. |
| `app-state.js` | `recovery-store.ts` | Local draft copies (`recoveryStore`), `phb-data-changed` events and the cross-tab channel. |
| `presentation.js` | `display.ts` | Display preferences (date format, currency, units, density) and the document-wide text formatting. |
| `offer-dates.js` | `offer-dates.ts` | Offer expiry dates. |
| `pdf-preview.js` | `pdf-preview.ts` | `fitWidth` for PDF links and previews. |

- `main.tsx` installs the transport, change events, display and PDF links before React
  renders.
- The two server-rendered print pages (time sheet and project documentation in
  `project_companion.py`) load the display module through a second build entry,
  `static/react/print.js` (`src/runtime/print.ts`), with a stable file name.
- Removed with the classic pages, because nothing calls them any more: the form-bound
  draft box (`PHBState.bind`, `fields`, `apply`, `data-phb-restoring`), the PDF height
  fitting for `.phb-inline-pdf` workflow dialogs, the `bulkValue` company select, the
  `phb-write-complete` event and the forwarding to parent or child frames. Their CSS
  (`.phb-save-state`, `.phb-draft-recovery`) was removed as well.
- Tests: `display.test.ts`, `recovery-store.test.ts` and `offer-dates.test.ts` replace
  `presentation.test.js` and `tests/workspace_state_model.cjs`. The restore-marking case
  of the latter tested the removed `apply`. `static/sw.js` (the retired service worker)
  is the only plain JavaScript file left; `test_static_assets` checks that.
- The browser tests (`tests/*.cjs`) stay JavaScript for now.

### Python: static type checking with mypy

`mypy.ini` configures mypy for the backend; CI runs `python -m mypy` with
`requirements-dev.txt`. Two levels:

1. Every module: annotated code is checked; bodies of unannotated functions are not yet.
2. Strict, fully annotated: `money_values`, `receipt_amounts`, `financials`, `validation`,
   `offer_payments`, `offer_lifecycle`, `process_lock` and `backup_manager`. Amount fields of
   ORM records are typed through small protocols; computations were not changed (stored
   floats still enter `Decimal` as before).

The backend composition uses explicit imports (see "Backend composition" below), so mypy
checks every module without exceptions.

Next steps, module by module: annotate, add to the strict list, and turn on
`check_untyped_defs` for the rest. A trial run with `check_untyped_defs` on all modules
reports about 190 findings (mostly missing annotations for empty dicts and lists and
`Optional` values); the ones sampled in `financing`, `request_safety`,
`receipt_cancellations` and `loan_drawdowns` were not bugs.

## Known issues found on `main`

- The Python suite passes on `main` (652 tests) and on this branch (663 tests, with the
  added API tests) since the test fixes from `main` were merged.
- One request returns 404 on every page load, also on `main`.
- **Fixed: document inbox timed out on network and cloud folders (bug from `main`).** A scan
  hashes every file in the watched folder, and one `OSError` aborted the whole scan with
  "Ordner konnte nicht vollständig geprüft werden: [Errno 60] Operation timed out". On macOS
  this happens with network shares and with iCloud Drive files that are only in the cloud.
  An unreadable file is now skipped: the other files are still found, an item that is already
  listed keeps its state, and the inbox shows which files are retried on the next scan.
  Cloud placeholders (`SF_DATALESS`) are not read, so the scan never starts a download.
  A timeout of the folder itself gets a readable message. Every file is still read in full,
  so a content change with the same size and timestamp is still detected.
- **Resolved: service worker.** Only the classic templates registered `sw.js`; the React app
  never did and has no manifest link (also on `main`). With the classic pages gone, `sw.js` is a
  retired worker that deletes its caches and unregisters itself in browsers that still have it.
  The app is not installable as a PWA; adding that would be a new feature.
- **Resolved: visual screenshot suite.** `dev/ui_browser_smoke.py visual` compared stored
  screenshots and failed in this container for every card, because fonts and rendering differ.
  The pixel comparison and its baselines are gone. The suite now runs technical checks
  (`tests/visual/layout.cjs`) for the project, receipt and self-work cards in light and dark
  at 390 and 1440 px: the theme is applied, the page has no horizontal overflow, the card is
  inside the viewport and does not clip, key texts are shown in full, text contrast meets
  WCAG AA (4.5:1, 3:1 for secondary texts) and elements keep their relative positions. The
  receipt test now uses the native receipt list.
- **Fixed: queued ChatGPT actions were rejected (bug from `main`).** `runAIAction`
  (`frontend/src/ai-action.ts`) sent `plan_only` only inside `payload`, but
  `POST /api/ai-actions` checks it on the request itself (`_ai_request_required()`), so
  every queued action (self-work consult/plan, funding check, glossary explanation) ended
  in 403. `runAIAction` now forwards the payload's own acknowledgement; it never sets it
  for a payload without one. Covered by `frontend/src/ai-action.test.ts` and
  `test_ai_action_queue_requires_credit_acknowledgement_on_request`.
- **Fixed: restoring a recovered offer draft blanked the gross amount (bug from `main`).**
  `PHBState.apply` (`static/app-state.js`) writes the saved fields one by one and fires
  `input` for each. The empty `net` of the snapshot ran `calculateOfferAmounts(form,'net')`
  (`static/offers.js`), which cleared gross and VAT, so saving failed with 400. `apply` now
  marks the form with `data-phb-restoring` while it writes the snapshot, and the offer
  amount listeners skip their recalculation then. Covered by
  `tests/workspace_state_model.cjs` and `tests/browser_recovery_state.cjs`.

- **Fixed: saving a funding plan after a foreground check reported a conflict (bug from
  `main`).** The queued check stores its report on the plan, so the plan's revision changes.
  The open planning dialog kept the revision from before the check, and the next draft
  save ("Weiter", "Prüfung vorbereiten") ended in 409 "Dieser Eintrag wurde inzwischen
  geändert". After a foreground check, `frontend/src/funding-plan.tsx` now reloads the plan
  and advances the dialog's token with `PHBRequests.acknowledge`, only if the token is still
  the one from before the check. Covered by `tests/browser_funding_plans.cjs`.

- **Fixed: a second change in the loan dialog reported a conflict (bug from `main`).**
  The loan dialog remembers the loan's revision from when it opened, for itself and every
  form in it. Saving the payout profile changes that revision, so attaching or deleting a
  loan document, or saving the contract, in the same dialog then ended in 409 "Dieser
  Eintrag wurde inzwischen geändert". Reproduced on the classic page. The native dialog
  advances its remembered revision after each of its own writes with
  `PHBRequests.acknowledge`, only if it still matches the revision from before
  (`frontend/src/own-writes.ts`). The drawdown review (update preview, then submit) uses
  the same helper. Covered by `tests/browser_financing_workflows.cjs`. The classic
  fallback keeps the bug until it is removed.

- **Fixed: closing a dialog right after its own upload asked about unsaved changes.** The
  shell blocks navigation while a write or import runs. When the upload dialog closed on
  its own result, the block was decided while the import was still finishing; by the time
  the prompt opened nothing was running or unsaved, yet it asked "Ungespeicherte
  Änderungen verwerfen…". `frontend/src/shell.tsx` now lets such a navigation through.
- **Fixed on this branch: info buttons outside the tile planner sat at the page top.** The
  planner's `.tile-info` rule (absolute, top right) is part of the shared stylesheet and
  applied to every `TileInfo`. It is now limited to `.tile-section-heading`.
- **Open question: a discarded edit comes back as a recovery draft.** Leaving a page with
  "Ungespeicherte Änderungen verwerfen" keeps the local recovery draft, so the next visit
  offers it again and locks the form until it is taken or discarded. All native pages with
  `useRecoveryDraft` behave like this; it protects against accidental confirms, but the
  wording says the input is discarded.

### Browser test maintenance

Updated tests (stale against `main`, not regressions of this branch):

- Navigation labels: "Kalender", "Daten & Backups", "Unterlagen", "To-Dos & Notizen";
  the project card opens `/p/<id>/uebersicht`; the home link is named "Home · Alle Projekte".
- New projects start the welcome tour, whose modal covers every page. Tests call
  `skipProjectTour()` from `tests/browser_helpers.cjs` after creating a project.
- The color scheme switch moved to System; tests set `mantine-color-scheme-value` in
  `localStorage` and reload.
- The compact density zooms the shell to 80 %. Playwright then misplaces pointer clicks
  inside the legacy iframes (real mouse input hits correctly). Tests click inside iframes
  with `clickInFrame()` from `tests/browser_helpers.cjs`, a real mouse click at the
  projected, hit-tested position. `useFullScale()` (density "comfortable") is still used by
  a few tests, but it changes the layout, so the receipt and offer tests no longer use it.
  Pixel sizes are compared as layout sizes (`offsetWidth`/`offsetHeight`), not zoomed boxes.
- Receipts open as the subpage `/belege/<id>` (`?receipt_id=` redirects there) in the iframe
  "Belegdetails"; the overview is the native React page. Uploads start in the modal iframe
  "Beleg erfassen oder bearbeiten" and continue on the new receipt's subpage. Save notices
  appear in `#message`, notes sit in a collapsed `#receiptNotesDetails`, and payments use
  the tabs `#receiptPaymentTab` / `#receiptDataTab`.
- Offers open as the subpage `/angebote/<id>` in the iframe "Angebotsdetails"; saving keeps
  the editor open there. Own-work positions are chosen in the positions dialog
  (`#offerExtraTools`), the list shows five columns and three rows of tiles (184 px), and
  manual VAT keeps the entered VAT when gross or net changes.
- Smaller changes: the PDF preview link carries `#view=FitH&zoom=page-width`, a confirmed
  drawdown asks for the amount in a second prompt, the dashboard drag waits until the new
  tile has rendered (it was flaky on `main`), queued AI actions are gated on
  `/api/ai-actions`, and the AI status is mocked where "Förderung planen" needs it.
- The old `?task_id=` / `?phase_id=` deep links opened the retained editor in an iframe
  titled "Kalender" (until 3C replaced it with native dialogs).
- Since Phase 3A/3B, "Daten & Backups" and "Kredite & Eigenkapital" are native pages: their
  tests (project_backups, document_inbox, credit_activity, financing_receipts,
  unassigned_financing, receipt_subpage, dialog_navigation, react_ui) use roles and labels
  instead of the iframe DOM. `tests/browser_financing_workflows.cjs` is new.

Passing again: sidebar_header, dashboard, project_calendar, project_documents,
project_backups, project_start, multi_projects, list_sorting, credit_activity,
financing_receipts, schedule_calendar, self_work, and all receipt and offer tests:
dialog_navigation, document_inbox, import_deletion, native_receipts, receipt_attribution,
receipt_entry, receipt_kinds, receipt_phase_ui, receipt_subpage, receipt_template_upgrade,
request_safety, till_receipts, unassigned_financing, unpaid_receipts, self_work_upload,
offer_editor, offer_extensions, offer_panels, project_lifecycle, project_work_funding,
work_dialogs, react_ui, recovery_state, funding_plans (run it with
`dev/funding_plan_browser_smoke.py`, which seeds offers and simulates the AI; funding checks
run as queued AI actions, and the test turns off "Prüfung im Hintergrund ausführen").

No browser test is known to fail. `offer_dates_tax` timed out once in a full run of all 60
tests (it waits on the last offer workflow iframe) and passed when run again; it does not
touch financing.
- Chromium's built-in PDF viewer takes the keyboard focus once an embedded preview has
  loaded, which closes an open Mantine dropdown or popover. Tests on pages with a PDF
  preview wait until the preview iframe holds the focus before they open selects.

## Backend composition (December 2026)

The backend used to compose itself at runtime: `app.py` loaded its models with
`globals().update(define_models(db))`, and every `services/*.py` module copied its functions
onto the app module with `register(runtime)` (`runtime.name = function`). Static tools could
not see those names. The composition now uses plain imports:

| Module | Content |
| --- | --- |
| `database.py` | The shared `db` (Flask-SQLAlchemy) and `Model`, the typed alias of `db.Model`. |
| `domain_models.py` | The core models as module-level classes. |
| `application.py` | The Flask app, configuration, storage roots, shared helpers, AI routes, restore and import-queue state. |
| `services/*.py`, `offer_*.py`, `project_companion.py`, `document_inbox.py`, `photos.py`, `finance_scenarios.py`, `general_assistant.py`, `dashboard.py` | Routes and functions at module level, importing what they use. |
| `features.py` | Imports every module above in a fixed order, registers the remaining `register_*` feature modules and installs the request hooks. |
| `app.py` | Entry point: `import features`, then re-exports the names used by tests, migrations, dev scripts and `gunicorn.conf.py`. |

Rules:

- Import `features` (or `app`) before using routes; importing a single service module does not
  register the whole application.
- Storage roots and restore or import state that tests replace (`ROOT`, `DOCUMENT_ROOT`,
  `RECEIPT_ROOT`, `PROJECT_DOCUMENT_ROOT`, `IMPORT_QUEUE_ROOT`, `_import_*`,
  `_BACKUP_RESTORE_*`) are read as `application.X` at call time. Patch them on `application`,
  and patch functions on the module that defines them (for example
  `services.administration._project_backup_create`), not on `app`.
- Modules that import each other use module-qualified access at call time
  (`from services import offers as offers_service`, then `offers_service.offer_dict(...)`).
- Feature models created by `register_*` calls (for example `features.OfferAcceptanceReversal`)
  are typed `Any` in `features.py`.
- mypy does not look into unannotated function bodies. After moving code, run
  `python -m pyflakes` on the changed modules to catch undefined names.

## Photo library layout (December 2026)

- The library page follows the other collection pages: page header with the actions, a
  toolbar with search, tag filter and the shared sort control (no field captions), and the
  grid in its own scroll region that uses the remaining screen height. The format hint is only
  in the upload dialog. At 1440 × 900 three full rows are visible instead of two.
- Photo details show the links grouped by type (offers, receipts, rooms, …). The
  "Verknüpfen" button at the top right opens a dialog with one multi-select per type,
  preselected with the current links. Saving sends only the differences through
  `POST /api/photos/bulk`, so all changes are stored in one transaction. Links to objects that
  no longer exist are not offered and stay untouched.


## Windows and doors in rooms (December 2026)

- The room dialog has a "Fenster & Türen" section. Each window or door has its own wall,
  distance from the wall start (the wall's first point, wall A starts at P1), width, optional
  height and label. New entries are centred on the longest wall that still has room.
- The floor plan draws windows as blue segments and doors with leaf and swing into the room,
  labelled F1, T2, … in list order.
- Stored as `data.openings` next to `data.geometry` (sizes in mm). The geometry and its
  `geometry_revision` stay unchanged, so tile and OSB plans based on a room do not count as
  outdated when only windows or doors change.
- The server checks every save and every backup restore (`tile_plans.validate_room_openings`):
  at most 40 entries, the wall must exist, width at least 10 cm, the opening must fit on the
  wall, height 10–1,000 cm or empty, label up to 60 characters, and openings on the same wall
  must not overlap. The dialog shows the same checks per row and blocks saving until they pass.
  If the contour later loses a wall, the affected entries are marked and must be moved.
