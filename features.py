"""Feature modules with their own models and routes, registered in a fixed order.

Import this module only through app.py (or after application): it imports every
services module first, then registers the features and the request hooks.
"""
from typing import Any

import application
from application import DEFAULT_TRADES, ROOT, _ai_request_required, _contract_gross, app, prevent_requests_during_restore, restore_busy, seed_project_defaults
from chatgpt_local import chatgpt, extract_json
from database import db
from domain_models import BudgetLine, BuildPhase, Category, Contractor, CostItem, Document, Funding, ImportJob, Offer, OrderAcceptance, Project, ProjectDocument, Receipt, Setting, Task, Trade
from multi_projects import install_project_scope, register_planning_state, register_project_routes
from receipt_parser import CATEGORIES
# Every services module is imported (and its routes registered) before the features below.
from services import planning as planning_service  # noqa: F401
from services import documents as documents_service  # noqa: F401
from services import costs_and_masterdata as costs_service
from services import offers as offers_service
from services import receipts as receipts_service
from services import administration as administration_service  # noqa: F401
from services import imports as imports_service

# Shared application code: finance models and routes live in a separate module.
from financing import register_financing
# Registered at runtime; the feature module defines the type.
Loan: Any
EquityAccount: Any
FinancingEvent: Any
ReceiptFinancingPayment: Any
LoanDocument: Any
LoanUsage: Any
finance_services: Any
(Loan, EquityAccount, FinancingEvent, ReceiptFinancingPayment, LoanDocument, LoanUsage, finance_services) = register_financing(
    app, db, Receipt, CostItem, BudgetLine, costs_service.budget_summary,
    root=ROOT, ai_request_required=_ai_request_required,
    chatgpt=chatgpt, extract_json=extract_json,
    mark_scan_reviewed=lambda job_id,loan_id: imports_service._finish_loan_scan(job_id,loan_id))

from loan_drawdowns import register_loan_drawdowns
# Registered at runtime; the feature module defines the type.
LoanDrawdown: Any
LoanDrawdownItem: Any
list_loan_drawdowns: Any
LoanDrawdown, LoanDrawdownItem, list_loan_drawdowns = register_loan_drawdowns(
    app, db, Loan, LoanDocument, FinancingEvent, ReceiptFinancingPayment, Receipt,
    root=ROOT, services=finance_services, ai_request_required=_ai_request_required,
    chatgpt=chatgpt, extract_json=extract_json)


from energy_planning import register_energy_planning
# Registered at runtime; the feature module defines the type.
FundingDetail: Any
FundingAssessment: Any
FundingDocument: Any
energy_funding_dict: Any
FundingDetail, FundingAssessment, FundingDocument, energy_funding_dict = register_energy_planning(
    app, db, Funding, Offer, BudgetLine, costs_service.budget_summary, CostItem, ProjectDocument)
from funding_plans import register_funding_plans
# Registered at runtime; the feature module defines the type.
FundingPlan: Any
FundingPlanOffer: Any
FundingPlan, FundingPlanOffer = register_funding_plans(app,db,Funding,FundingDetail,FundingAssessment,FundingDocument,
    Offer,ProjectDocument,energy_funding_dict,contract_gross=_contract_gross,ai_required=_ai_request_required,
    chatgpt=chatgpt,extract_json=extract_json,document_root=lambda:application.PROJECT_DOCUMENT_ROOT)
from funding_estimates import register_funding_estimates
register_funding_estimates(app, db, Offer, ProjectDocument,
    contract_gross=_contract_gross, ai_required=_ai_request_required, chatgpt=chatgpt, extract_json=extract_json)
from offer_reversals import register_offer_reversals
# Registered at runtime; the feature module defines the type.
OfferAcceptanceReversal: Any
OfferAcceptanceReversal = register_offer_reversals(app, db, Offer, CostItem, OrderAcceptance,
    has_dependencies=offers_service._offer_has_dependencies, sync_costs=offers_service._sync_offer_costs,
    sync_version=offers_service._sync_current_version, serialize=offers_service.offer_dict)
from project_work import register_project_work
work_sources: dict[str, Any] = {
    'offer': (Offer, lambda x: 'Angebot · '+x.vendor, lambda x: '/angebote?offer_id='+str(x.id)),
    'receipt': (Receipt, lambda x: 'Beleg · '+(x.supplier or x.original_name), lambda x: '/belege/'+str(x.id)),
    'task': (Task, lambda x: 'Arbeitspaket · '+x.name, lambda x: '/?task_id='+str(x.id)),
    'phase': (BuildPhase, lambda x: 'Bauphase · '+x.title, lambda x: '/?phase_id='+str(x.id)),
    'funding': (Funding, lambda x: 'Förderung · '+x.name, lambda x: '/energieplanung?funding_id='+str(x.id)),
    'loan': (Loan, lambda x: 'Kredit · '+x.name, lambda x: '/finanzierung?loan_id='+str(x.id)),
    'document': (ProjectDocument, lambda x: 'Dokument · '+x.title, lambda x: '/dokumente?document_id='+str(x.id)),
}
# Registered at runtime; the feature module defines the type.
ProjectWork: Any
project_work_dict: Any
ProjectWork, project_work_dict = register_project_work(app, db, work_sources)
from cost_plan_imports import register_cost_plan_imports
# Registered at runtime; the feature module defines the type.
CostPlanImport: Any
cost_plan_upload: Any
CostPlanImport, cost_plan_upload = register_cost_plan_imports(
    app, db, BudgetLine, Document, document_root=lambda: application.DOCUMENT_ROOT,
    ai_required=_ai_request_required, chatgpt=chatgpt, extract_json=extract_json,
    mark_reviewed=lambda kind, iid: imports_service._mark_import_reviewed(kind, iid))
from company_search import register_company_search
register_company_search(app, ai_required=_ai_request_required, chatgpt=chatgpt, extract_json=extract_json)


from receipt_cancellations import register_cancellations
# Registered at runtime; the feature module defines the type.
ReceiptCancellation: Any
ReceiptCancellationReversal: Any
ReceiptCancellation, ReceiptCancellationReversal = register_cancellations(
    app, db, Receipt, ReceiptFinancingPayment, receipt_offer=costs_service._accepted_receipt_offer,
    receipt_has_drawdown=finance_services['receipt_has_drawdown'],
    validate_receipt_booking=receipts_service._validate_receipt_booking,
    validate_ledger=finance_services['validate_ledger'],
    payment_source_exists=finance_services['payment_source_exists'])


# DIY plans contribute to forecasts through project-owned receipt links.
from self_work import register_self_work
# Registered at runtime; the feature module defines the type.
SelfWorkPlan: Any
SelfWorkReceipt: Any
self_work_costs: Any
SelfWorkPlan, SelfWorkReceipt, self_work_costs = register_self_work(app,db,Task,Receipt,ai_required=_ai_request_required,chatgpt=chatgpt,extract_json=extract_json,receipt_amount=costs_service._receipt_increment)
work_sources['self_work']=(SelfWorkPlan,lambda x:'Eigenleistung · '+x.title,lambda x:'/eigenleistungen?plan_id='+str(x.id))

from time_tracking import register_time_tracking
# Registered at runtime; the feature module defines the type.
TimePerson: Any
TimeEntry: Any
TimePerson, TimeEntry = register_time_tracking(app, db, Contractor)

from project_calendar import register_project_calendar
# Registered at runtime; the feature module defines the type.
CalendarEvent: Any
CalendarEventTrade: Any
CalendarEventCompany: Any
CalendarCompanyTime: Any
calendar_event_json: Any
sync_calendar_hours: Any
CalendarEvent, CalendarEventTrade, CalendarEventCompany, CalendarCompanyTime, calendar_event_json, sync_calendar_hours = register_project_calendar(app, db, Trade, Contractor, TimePerson, TimeEntry)

import project_companion  # noqa: E402
from project_companion import CompanionRecord, CalendarPreferences, WorkRecurrence, ReceiptTerms, addendum_total  # noqa: E402
time_entry_json = app.extensions['time_entry_json']
work_sources['company']=(Contractor,lambda x:'Firma · '+x.name,lambda x:'/projektwerkstatt?tab=companies&company='+str(x.id))
work_sources['event']=(CalendarEvent,lambda x:'Termin · '+x.title,lambda x:'/?calendar_event='+str(x.id))

from document_inbox import DocumentInboxConfig, DocumentInboxItem  # noqa: E402

from photos import ProjectPhoto, PhotoTag, PhotoTagging, PhotoObjectLink, ensure_photo_document, sync_companion_photos  # noqa: E402

from finance_scenarios import FinanceScenario  # noqa: E402
import general_assistant  # noqa: E402,F401

# Backup settings belong to the server; a browser can only select reachable/mounted paths.
# Registered at runtime; the feature module defines the type.
PlanningBrowserState: Any
planning_get: Any
planning_put: Any
planning_pop: Any
PlanningBrowserState, planning_get, planning_put, planning_pop = register_planning_state(db)
install_project_scope(app,db,Project)
register_project_routes(app,db,Project,initialize=seed_project_defaults,
    summary=costs_service.budget_summary,Task=Task,CostItem=CostItem,ProjectWork=ProjectWork,Setting=Setting,
    categories=CATEGORIES,trades=DEFAULT_TRADES,
    operation_busy=lambda owner: restore_busy(owner))
# After the project scope hooks, before request safety: the order of these hooks matters.
app.before_request(prevent_requests_during_restore)



from request_safety import register as register_request_safety
# Registered at runtime; the feature module defines the type.
request_fingerprint: Any
request_fingerprint=register_request_safety(app,db,Project,{model.__name__: model for model in (
    CompanionRecord, CalendarEvent, Project, Task, BuildPhase, Contractor, Category, Trade, Receipt, Offer,
    ProjectDocument, ProjectWork, Funding, CostItem, BudgetLine, Loan, EquityAccount, SelfWorkPlan,
    TimePerson, TimeEntry)})
# Reference guards run only after project selection and the shared write lock.
app.before_request(app.extensions['companion_protect_references'])
from job_leases import install_fence
install_fence(db,Project,ImportJob)

from workspace_ui import register_workspace_ui
register_workspace_ui(app,db,Setting)
import dashboard  # noqa: E402,F401
