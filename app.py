"""Lokaler Sanierungsplaner. Start: python app.py

Composition root. application.py holds the Flask app and shared helpers; importing
features.py imports every services module and registers the feature modules in their
fixed order. The names below are re-exported for tests, migrations and tools.
"""
import os

import features  # noqa: F401  (registers all routes, models and request hooks)
from application import (  # noqa: F401
    BudgetLine,
    BuildPhase,
    CATEGORIES,
    Category,
    Contractor,
    CostItem,
    DATABASE_URL,
    DEFAULT_TRADES,
    DOCUMENT_ROOT,
    Dependency,
    Document,
    FIELDS,
    Funding,
    IMPORT_QUEUE_ROOT,
    ImportJob,
    Offer,
    OfferPosition,
    OfferSection,
    OfferVersion,
    OrderAcceptance,
    PROJECT_DOCUMENT_ROOT,
    Project,
    ProjectDocument,
    ProjectDocumentVersion,
    RECEIPT_ROOT,
    ROOT,
    Receipt,
    ScheduleHistory,
    Setting,
    Task,
    Thread,
    Trade,
    _BACKUP_RESTORE_LOCK,
    _BACKUP_RESTORE_STATE,
    _ai_local_required,
    _ai_request_required,
    _ai_safe_callback_diagnostic,
    _analyse_offer_with_mode,
    _import_queue,
    _import_recovery_done,
    app,
    chatgpt,
    date,
    db,
    extract_text,
    initialize,
    json,
    load_schedule_template,
    parse_date,
    parse_receipt,
    pdf_to_pages,
    project_context,
    sa_inspect,
    select,
)
from features import (  # noqa: F401
    CalendarCompanyTime,
    CalendarEvent,
    CalendarEventCompany,
    CalendarEventTrade,
    CostPlanImport,
    EquityAccount,
    FinancingEvent,
    FundingAssessment,
    FundingDetail,
    FundingDocument,
    FundingPlan,
    FundingPlanOffer,
    Loan,
    LoanDrawdown,
    LoanDrawdownItem,
    LoanUsage,
    OfferAcceptanceReversal,
    ProjectWork,
    ReceiptCancellation,
    ReceiptCancellationReversal,
    ReceiptFinancingPayment,
    SelfWorkPlan,
    SelfWorkReceipt,
    TimeEntry,
    TimePerson,
)
from document_inbox import (  # noqa: F401
    DocumentInboxConfig,
    DocumentInboxItem,
    root_path,
    scan_document_inbox,
)
from finance_scenarios import (  # noqa: F401
    FinanceScenario,
)
from photos import (  # noqa: F401
    PhotoFingerprint,
    PhotoObjectLink,
    PhotoTag,
    PhotoTagging,
    ProjectPhoto,
    photo_sources,
)
from project_companion import (  # noqa: F401
    CalendarPreferences,
    CompanionRecord,
    ReceiptTerms,
    WorkRecurrence,
)
from services.administration import (  # noqa: F401
    _backup_before_project_upgrade,
    _backup_config,
    _backup_pg,
    _project_backup_create,
)
from services.costs_and_masterdata import (  # noqa: F401
    _get_or_add_contractor,
    budget_summary,
)
from services.documents import (  # noqa: F401
    _document_json,
    _selected_ai_document_context,
)
from services.imports import (  # noqa: F401
    _ensure_import_recovery,
    _recover_interrupted_imports,
    _run_import_job,
    _start_import_worker,
)
from services.offers import (  # noqa: F401
    _analyse_pdf_offer,
    _reviewed_version_from_pdf,
    add_parsed_offer,
    offers_import,
    upload_offer_version,
)
from services.planning import (  # noqa: F401
    _schedule_audit,
)
from services.receipts import (  # noqa: F401
    _ai_receipt_guess,
)

if __name__=='__main__':
    from ocr_runtime import main as check_ocr
    if check_ocr(['--check']):
        raise SystemExit(1)
    if DATABASE_URL.startswith('sqlite:'):
        from schema_manager import upgrade_database
        upgrade_database(progress=lambda message: print(message,flush=True))
    with app.app_context():
        initialize()
        _ensure_import_recovery()
    app.run(host=os.environ.get('HOST','127.0.0.1'),port=int(os.environ.get('PORT','5055')),debug=False)
