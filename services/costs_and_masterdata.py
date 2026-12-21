"""Costs And Masterdata services. Dependencies are imported explicitly.

Routes register when features.py imports this module; other modules import its
functions explicitly. No imports of app.py are required.
"""
import csv
import io
import math
from application import CONTACT_FIELDS, COST_FIELDS, DEFAULT_TRADES, _contract_gross, app, category_names
from database import db
from domain_models import BudgetLine, BuildPhase, Category, Contractor, CostItem, Document, Funding, Offer, Receipt, Task, Trade
from financials import effective_offer, forecast_lines
from flask import Response, jsonify, request
from money_values import dec, rounded, wire
from receipt_parser import CATEGORIES
from sqlalchemy import select
from services import documents as documents_service
from services import offers as offers_service
from services import planning as planning_service
import features


def as_dict(obj, fields):
    return {f: getattr(obj, f) for f in fields} | {'id': obj.id} | ({'favorite':bool(obj.favorite)} if isinstance(obj,Contractor) else {})


def update_record(obj, body, fields):
    for f in fields:
        if f not in body:
            continue
        v = body[f]
        if f in ('contractor_id', 'task_id', 'budget_line_id'):
            v = int(v) if v not in ('', None) else None
        elif f == 'selected':
            v = v is True or str(v).lower() in ('true', 'on', '1', 'yes')
        elif f in ('estimate', 'offer', 'committed', 'paid', 'own_hours', 'own_hourly'):
            v = float(v or 0)
            if not math.isfinite(v) or v < 0:
                raise ValueError('Beträge und Stunden müssen endliche, nicht negative Zahlen sein.')
        else:
            v = str(v or '')
        setattr(obj, f, v)
    if not getattr(obj, 'name', getattr(obj, 'title', '')).strip():
        raise ValueError('Name/Bezeichnung fehlt.')
    if isinstance(obj, CostItem):
        if obj.kind not in ('Fremdleistung', 'Eigenleistung'):
            raise ValueError('Ungültige Leistungsart.')
        if obj.state not in ('Schätzung', 'Angebot', 'Beauftragt', 'Abgeschlossen', 'Alternative', 'Abgelehnt'):
            raise ValueError('Ungültiger Status.')
        if obj.budget_line_id and (not db.session.get(BudgetLine, obj.budget_line_id)):
            raise ValueError('Budgetzeile nicht vorhanden.')
        if obj.selected and obj.state in ('Alternative', 'Abgelehnt'):
            raise ValueError('Abgelehntes/alternatives Angebot kann nicht ausgewählt sein.')
        if obj.selected and obj.budget_line_id:
            other = db.session.scalar(select(CostItem.id).where(CostItem.budget_line_id == obj.budget_line_id, CostItem.selected.is_(True), CostItem.id != obj.id).limit(1))
            if other:
                raise ValueError('Für diese Budgetposition ist bereits ein anderes Angebot ausgewählt. Dort zuerst die Auswahl entfernen.')
        if obj.contractor_id and (not db.session.get(Contractor, obj.contractor_id)):
            raise ValueError('Firma nicht vorhanden.')
        if obj.task_id and (not db.session.get(Task, obj.task_id)):
            raise ValueError('Arbeitspaket nicht vorhanden.')


def all_budget_lines():
    return db.session.scalars(select(BudgetLine).order_by(BudgetLine.sort_order, BudgetLine.id)).all()


def budget_dict(x):
    return {key: getattr(x, key) for key in ('id', 'code', 'category', 'title', 'parent_code', 'estimate', 'company_hint', 'kind', 'notes', 'sort_order', 'is_group', 'active')}


def funding_dict(x):
    return features.energy_funding_dict(x)


def _receipt_increment(r):
    """Amount newly invoiced; a final invoice may repeat earlier installments.

        Never change the document's original gross amount; only adjust the amount
        counted toward contractor commitments, budget and remaining payables.
        """
    from decimal import Decimal
    from receipt_amounts import payable
    return payable(r)


def _accepted_receipt_offer(r):
    if not r.cost_item_id:
        return None
    cost = db.session.get(CostItem, r.cost_item_id)
    if not cost or not cost.offer_id:
        return None
    offer = db.session.get(Offer, cost.offer_id)
    return offer if offer and offer.status in ('Angenommen', 'Beauftragt') else None


def offer_billing_dict(offer):
    """Sum *booked* net new billables, never invoice OCR drafts or cash payments.

        Return per-invoice details for a single accepted order; other offer states
        cannot expose linked booked invoices. Money is rounded only for JSON.
        """
    from decimal import Decimal
    import json
    if offer.status not in ('Angenommen', 'Beauftragt'):
        return None
    items = db.session.scalars(select(CostItem).where(CostItem.offer_id == offer.id)).all()
    ids = [item.id for item in items]
    linked_receipts = db.session.scalars(select(Receipt).where(Receipt.cost_item_id.in_(ids)).order_by(Receipt.id)).all() if ids else []
    receipts = [r for r in linked_receipts if r.status == 'Gebucht']
    billed = sum((_receipt_increment(r) for r in receipts), Decimal('0'))
    paid = sum((Decimal(r.paid_amount or 0) for r in receipts), Decimal('0'))
    agreed = Decimal(str(_contract_gross(offer))) + features.addendum_total(offer.id)
    remaining = agreed - billed
    ratio = float(billed / agreed * 100) if agreed > 0 else 0
    stage = 'overrun' if billed > agreed else 'fully_billed' if billed == agreed else 'warning' if ratio >= 80 else 'normal'
    return {'agreed': float(agreed), 'billed': float(billed), 'paid': float(paid), 'remaining': float(remaining), 'percent': round(ratio, 2), 'stage': stage, 'invoices': [{'id': r.id, 'number': r.invoice_number, 'date': r.document_date, 'supplier': r.supplier, 'billing_type': r.billing_type, 'gross': float(r.gross_amount or 0), 'advance_deduction': float(r.advance_deduction or 0), 'counted': float(_receipt_increment(r)), 'paid': float(r.paid_amount or 0)} for r in receipts], 'linked_invoices': [{'id': r.id, 'number': r.invoice_number, 'date': r.document_date, 'supplier': r.supplier, 'billing_type': r.billing_type, 'kind': r.kind, 'status': r.status, 'filename': r.original_name, 'gross': float(r.gross_amount or 0), 'advance_deduction': float(r.advance_deduction or 0), 'counted': float(_receipt_increment(r)), 'paid': float(r.paid_amount or 0)} for r in linked_receipts]}


def financing_budget_total():
    """Financing capacity, not today's cash balance: loan commitments + own funds.

        Deposits and withdrawals change committed own funds. Drawdowns and invoice
        payments merely move/spend existing funds and never change the budget cap.
        """
    from decimal import Decimal
    amount = sum((Decimal(x.principal or 0) for x in db.session.scalars(select(features.Loan))), Decimal('0'))
    amount += sum((Decimal(x.opening_balance or 0) for x in db.session.scalars(select(features.EquityAccount))), Decimal('0'))
    for event in db.session.scalars(select(features.FinancingEvent)):
        if event.kind == 'equity_deposit':
            amount += Decimal(event.amount or 0)
        elif event.kind == 'equity_withdrawal':
            amount -= Decimal(event.amount or 0)
    return round(float(amount), 2)


def budget_summary(items):
    lines = all_budget_lines()
    active = [x for x in lines if x.active and (not x.is_group)]
    valid = [x for x in items if x.state not in ('Alternative', 'Abgelehnt')]
    previews, basis, extras = forecast_lines(lines, items)
    previews = {key: dec(value) for key, value in previews.items()}
    booked = db.session.scalars(select(Receipt).where(Receipt.status == 'Gebucht')).all()
    diy = features.self_work_costs()
    diy_receipts = {r['id'] for p in diy for r in p['receipts']}
    receipt_by_line = {}
    receipt_line = {}
    unplanned_receipts = []
    for receipt in booked:
        if receipt.id in diy_receipts: continue
        item = db.session.get(CostItem, receipt.cost_item_id) if receipt.cost_item_id else None
        line_id = receipt.budget_line_id if receipt.budget_line_id in previews else item.budget_line_id if item and item.budget_line_id in previews else None
        if line_id:
            receipt_by_line.setdefault(line_id, []).append(receipt)
            receipt_line[receipt.id] = line_id
        elif item:
            pass
        else:
            unplanned_receipts.append(receipt)
    for line_id, receipts in receipt_by_line.items():
        actual = sum((dec(_receipt_increment(x)) for x in receipts))
        if actual > previews[line_id]:
            previews[line_id] = rounded(actual)
            basis[line_id] = 'Belege über Planansatz'
    linked = {}
    for x in valid:
        if x.budget_line_id:
            linked.setdefault(x.budget_line_id, []).append(x)
    booked_by_item = {}
    for receipt in booked:
        if receipt.cost_item_id is not None:
            booked_by_item[receipt.cost_item_id] = booked_by_item.get(receipt.cost_item_id, 0) + dec(_receipt_increment(receipt))
    outside = sum((max(dec(effective_offer(x)), booked_by_item.get(x.id, 0)) for x in extras))
    extra_receipts = sum((dec(_receipt_increment(x)) for x in unplanned_receipts))
    diy_forecast = sum((max(dec(p['estimated_cost']),dec(p['actual_cost'])) for p in diy),dec(0))
    forecast = sum(previews.values()) + outside + extra_receipts + diy_forecast
    spent = sum((dec(x.paid) for x in items)) + sum((dec(x.paid_amount or 0) for x in booked))
    committed = sum((dec(x.committed) for x in items if x.state in ('Beauftragt', 'Abgeschlossen')))
    funds = db.session.scalars(select(Funding)).all()
    funding_confirmed = sum((dec(f.confirmed) for f in funds))
    funding_expected = sum((dec(f.expected) for f in funds))
    budget = dec(financing_budget_total())
    grouped = {}
    for line in active:
        group = grouped.setdefault(line.category, {'category': line.category, 'estimate': dec(0), 'planned': dec(0), 'paid': dec(0)})
        group['estimate'] += dec(line.estimate)
        group['planned'] += previews[line.id]
        group['paid'] += sum((dec(x.paid) for x in linked.get(line.id, [])))
    for x in extras:
        group = grouped.setdefault(x.category, {'category': x.category, 'estimate': dec(0), 'planned': dec(0), 'paid': dec(0)})
        group['planned'] += max(dec(effective_offer(x)), booked_by_item.get(x.id, 0))
        group['paid'] += dec(x.paid)
    for r in booked:
        category = 'Eigenleistungen' if r.id in diy_receipts else next((line.category for line in active if line.id == receipt_line.get(r.id)), r.category)
        group = grouped.setdefault(category, {'category': category, 'estimate': dec(0), 'planned': dec(0), 'paid': dec(0)})
        group['paid'] += dec(r.paid_amount or 0)
    for r in unplanned_receipts:
        group = grouped.setdefault(r.category, {'category': r.category, 'estimate': dec(0), 'planned': dec(0), 'paid': dec(0)})
        group['planned'] += dec(_receipt_increment(r))
    if diy:
        group=grouped.setdefault('Eigenleistungen', {'category':'Eigenleistungen','estimate':dec(0),'planned':dec(0),'paid':dec(0)})
        group['planned']+=diy_forecast
    return wire({'budget': rounded(budget), 'planned': rounded(forecast), 'overrun': rounded(forecast - budget), 'paid': rounded(spent), 'remaining': rounded(forecast - spent), 'committed': rounded(committed), 'funding_confirmed': rounded(funding_confirmed), 'funding_expected': rounded(funding_expected), 'net_after_confirmed': rounded(forecast - funding_confirmed), 'own_budget': rounded(diy_forecast + sum((previews[x.id] for x in active if x.kind == 'Eigenleistung')) + sum((dec(effective_offer(x)) for x in extras if x.kind == 'Eigenleistung'))), 'own_hours': round(sum((dec(x.own_hours) for x in valid if x.kind == 'Eigenleistung')), 1), 'own_imputed_value': rounded(sum((dec(x.own_hours) * dec(x.own_hourly) for x in valid if x.kind == 'Eigenleistung'))), 'receipt_booked': rounded(sum((dec(_receipt_increment(x)) for x in booked))), 'receipt_paid': rounded(sum((dec(x.paid_amount or 0) for x in booked))), 'receipt_drafts': db.session.scalar(select(db.func.count(Receipt.id)).where(Receipt.status == 'Entwurf')) or 0, 'categories': [{'category': k, 'estimate': rounded(v['estimate']), 'planned': rounded(v['planned']), 'paid': rounded(v['paid'])} for k, v in grouped.items()], 'line_forecasts': previews, 'line_basis': basis, 'additional_items': len(extras)})


def legacy_references(obj):
    """Inspect every live FK, including drafts and cancelled documents."""
    table=obj.__table__
    result=[]
    labels={'receipt':'Beleg','offer':'Angebot','document':'Dokument','cost_item':'Kostenposition','offer_section':'Angebotsabschnitt','funding_detail':'Förderung'}
    for mapper in db.Model.registry.mappers:
        model=mapper.class_
        for fk in mapper.local_table.foreign_keys:
            if fk.column.table.name!=table.name or fk.column.name!='id':continue
            field=fk.parent.name
            for item in db.session.scalars(select(model).where(getattr(model,field)==obj.id)):
                ident=getattr(item,'id',None)
                # Some extension tables use funding_id as their primary key.
                pk=list(mapper.primary_key)
                key=pk[0].name if len(pk)==1 else None
                if key: ident=getattr(item,key)
                title=next((getattr(item,k) for k in ('title','invoice_number','original_name','vendor','name') if getattr(item,k,None)),str(ident))
                if mapper.local_table.name=='funding_detail':
                    funding=db.session.get(Funding,item.funding_id)
                    if funding:title=funding.name
                result.append(dict(table=mapper.local_table.name,key=key,id=ident,field=field,
                    label=labels.get(mapper.local_table.name,mapper.local_table.name)+' · '+str(title),
                    detachable=bool(fk.parent.nullable and key)))
    if table.name=='budget_line' and obj.code:
        for child in db.session.scalars(select(BudgetLine).where(BudgetLine.parent_code==obj.code)):
            result.append(dict(table='budget_line',key='id',id=child.id,field='parent_code',label='Unterposition · '+child.title,detachable=True))
    return result

@app.get('/api/cost-dashboard/legacy')
def legacy_cost_list():
    rows=[dict(kind='line',id=x.id,title=x.title,amount=x.estimate,active=x.active,group=x.is_group) for x in all_budget_lines()]
    rows += [dict(kind='item',id=x.id,title=x.title,amount=effective_offer(x),active=True,group=False) for x in db.session.scalars(select(CostItem).where(CostItem.offer_id.is_(None)))]
    return jsonify(rows=wire(rows))

@app.route('/api/budget/lines/<int:ident>/cleanup',methods=['GET','POST','DELETE'])
@app.route('/api/costs/<int:ident>/cleanup',methods=['GET','POST','DELETE'])
def legacy_cost_cleanup(ident):
    is_line='/budget/lines/' in request.path
    model=BudgetLine if is_line else CostItem
    obj=db.session.get(model,ident)
    if not obj:return jsonify(error='Position nicht gefunden.'),404
    if not is_line and obj.offer_id:return jsonify(error='Diese Position gehört zu einem Angebot.'),409
    refs=legacy_references(obj)
    has_payments=not is_line and bool(obj.paid)
    if request.method=='DELETE':
        if has_payments:return jsonify(error='Diese Kostenposition enthält direkte Zahlungen. Bitte diese zuerst fachlich prüfen; Zahlungen werden hier nicht gelöscht.'),409
        if refs:return jsonify(error='Zuerst die angezeigten Zuordnungen lösen.',references=refs),409
        db.session.delete(obj);db.session.commit()
        return jsonify(ok=True)
    if request.method=='POST':
        body=request.get_json(silent=True) or {}
        if not isinstance(body,dict):return jsonify(error='Ungültige Zuordnung.'),400
        ref=next((r for r in refs if r['table']==body.get('table') and r['id']==body.get('id') and r['field']==body.get('field')),None)
        if not ref or not ref['detachable']:return jsonify(error='Diese Zuordnung kann hier nicht gelöst werden.'),409
        target=next(m.class_ for m in db.Model.registry.mappers if m.local_table.name==ref['table'])
        linked=db.session.get(target,ref['id'])
        setattr(linked,ref['field'],'' if ref['field']=='parent_code' else None)
        if ref['table']=='receipt' and ref['field']=='cost_item_id' and linked.assignment_type in ('Angebot','Kostenposition'):
            linked.assignment_type='Betrieb' if linked.contractor_id else ''
        if ref['table']=='offer':offers_service._sync_current_version(linked)
        elif ref['table']=='offer_section':
            offer=db.session.get(Offer,linked.offer_id)
            if offer:offers_service._sync_current_version(offer)
        db.session.commit()
        refs=legacy_references(obj)
    return jsonify(title=obj.title,amount=wire(obj.estimate if is_line else effective_offer(obj)),
        references=refs,can_delete=not refs and not has_payments,
        blocked_reason='Enthält direkte Zahlungen. Diese müssen zunächst fachlich geprüft werden.' if has_payments else '',
        **({'budget_lines':[budget_dict(obj)]} if is_line else {'items':[as_dict(obj,COST_FIELDS)]}))

def cost_dashboard(items, summary):
    """Build read-only, de-duplicated rows for the cost overview."""
    lines = {x.id: x for x in all_budget_lines() if x.active and (not x.is_group)}
    tasks = {x.id: x for x in planning_service.all_tasks()}
    phases = {x.id: x for x in db.session.scalars(select(BuildPhase)).all()}
    contractors = {x.id: x for x in db.session.scalars(select(Contractor)).all()}
    offers = {x.id: x for x in db.session.scalars(select(Offer)).all()}
    valid = [x for x in items if x.state not in ('Alternative', 'Abgelehnt')]
    rows = {}

    def task_values(item=None):
        task = tasks.get(item.task_id) if item and item.task_id else None
        phase = phases.get(task.phase_id) if task and task.phase_id else None
        contractor = contractors.get(item.contractor_id) if item and item.contractor_id else None
        offer = offers.get(item.offer_id) if item and item.offer_id else None
        return wire({'trade': task.trade if task else '', 'kind': (item.kind if item else '') or (task.execution_type if task else ''), 'phase': phase.title if phase else task.phase if task else '', 'task': f'{task.code} · {task.name}' if task else '', 'company': contractor.name if contractor else offer.vendor if offer else ''})
    for line in lines.values():
        rows[f'line:{line.id}'] = {'id': f'line:{line.id}', 'title': line.title, 'category': line.category, 'trade': '', 'kind': line.kind, 'phase': '', 'task': '', 'company': line.company_hint or '', 'forecast': dec(summary['line_forecasts'].get(line.id, 0)), 'committed': dec(0), 'invoiced': dec(0), 'paid': dec(0), 'basis': summary['line_basis'].get(line.id, 'Schätzung'), 'source': 'Kostenplan', 'url': '/angebote'}
    for item in valid:
        target = rows.get(f'line:{item.budget_line_id}') if item.budget_line_id else None
        if target is None and item.budget_line_id is None:
            target = {'id': f'item:{item.id}', 'title': item.title, 'category': item.category, **task_values(item), 'forecast': dec(effective_offer(item)), 'committed': dec(0), 'invoiced': dec(0), 'paid': dec(0), 'basis': 'Beauftragt' if item.state in ('Beauftragt', 'Abgeschlossen') else 'Zusätzliche Position', 'source': 'Angebot' if item.offer_id else 'Kostenposition', 'url': '/angebote' if item.offer_id else '/belege'}
            rows[target['id']] = target
        if target is None:
            continue
        values = task_values(item)
        for key in ('trade', 'phase', 'task', 'company'):
            if values[key] and (not target[key]):
                target[key] = values[key]
        if item.kind:
            target['kind'] = item.kind
        if item.state in ('Beauftragt', 'Abgeschlossen'):
            target['committed'] += dec(item.committed or 0)
        target['paid'] += dec(item.paid or 0)
    booked = db.session.scalars(select(Receipt).where(Receipt.status == 'Gebucht').order_by(Receipt.id)).all()
    item_by_id = {x.id: x for x in items}
    diy = features.self_work_costs()
    diy_receipts = {r['id'] for p in diy for r in p['receipts']}
    for p in diy:
        paid=sum((dec(r.paid_amount or 0) for r in booked if r.id in p['receipt_ids']),dec(0))
        rows[f"self-work:{p['id']}"]={'id':f"self-work:{p['id']}",'title':p['title'],'category':'Eigenleistungen','trade':'','kind':'Eigenleistung','phase':'','task':p['task_label'],'company':'','forecast':max(dec(p['estimated_cost']),dec(p['actual_cost'])),'committed':dec(0),'invoiced':dec(p['actual_cost']),'paid':paid,'basis':'Material & Werkzeuge / Belege','source':'Eigenleistung','url':f"/eigenleistungen?plan_id={p['id']}"}
    for receipt in booked:
        if receipt.id in diy_receipts: continue
        item = item_by_id.get(receipt.cost_item_id)
        line_id = receipt.budget_line_id or (item.budget_line_id if item else None)
        target = rows.get(f'line:{line_id}') if line_id else rows.get(f'item:{receipt.cost_item_id}')
        amount = dec(_receipt_increment(receipt))
        if target is None:
            contractor = contractors.get(receipt.contractor_id)
            kind = 'Eigenleistung' if receipt.assignment_type == 'Eigenleistung' else 'Fremdleistung'
            target = {'id': f'receipt:{receipt.id}', 'title': receipt.invoice_number or receipt.original_name or 'Beleg', 'category': receipt.category or 'Sonstiges', 'trade': receipt.trade or '', 'kind': kind, 'phase': '', 'task': '', 'company': contractor.name if contractor else receipt.supplier or '', 'forecast': amount, 'committed': dec(0), 'invoiced': dec(0), 'paid': dec(0), 'basis': 'Nicht eingeplanter Beleg', 'source': 'Rechnung', 'url': f'/belege/{receipt.id}'}
            rows[target['id']] = target
        target['invoiced'] += amount
        target['paid'] += dec(receipt.paid_amount or 0)
        if target['invoiced'] > target['forecast']:
            target['forecast'] = target['invoiced']
            target['basis'] = 'Belege über Planansatz'
        if not target['company']:
            contractor = contractors.get(receipt.contractor_id)
            target['company'] = contractor.name if contractor else receipt.supplier or ''
    receipt_by_id = {r.id: r for r in booked}
    diy_by_id = {p['id']: p for p in diy}
    result = []
    for row in rows.values():
        kind, ident = row['id'].split(':')
        source = (lines.get(int(ident)) if kind == 'line' else
                  item_by_id.get(int(ident)) if kind == 'item' else
                  receipt_by_id.get(int(ident)) if kind == 'receipt' else None)
        if kind == 'item' and source and source.offer_id:
            source = offers.get(source.offer_id)
        created = getattr(source, 'created_at', None)
        row['created_at'] = created.isoformat() if created else (
            diy_by_id.get(int(ident), {}).get('created_at', '') if kind == 'self-work' else '')
        if row['id'].startswith(('line:','item:')) and row['source']!='Angebot':
            kind,ident=row['id'].split(':')
            row['legacy']={'kind':kind,'id':int(ident),'title':row['title']}
            row['url']=''
        for key in ('forecast', 'committed', 'invoiced', 'paid'):
            row[key] = rounded(row[key])
        row['open'] = rounded(max(row['forecast'] - row['paid'], 0))
        result.append(row)
    issues = []
    drafts = int(summary.get('receipt_drafts') or 0)
    if drafts:
        issues.append({'kind': 'drafts', 'count': drafts, 'title': 'Rechnungsentwürfe prüfen', 'text': 'Noch nicht gebuchte Belege wirken sich nicht auf die Auswertung aus.', 'url': '/belege'})
    unassigned = [r for r in booked if not r.budget_line_id and (not r.cost_item_id)]
    if unassigned:
        issues.append({'kind': 'unassigned', 'count': len(unassigned), 'title': 'Rechnungen fachlich zuordnen', 'text': 'Diese gebuchten Belege sind keiner Planposition oder keinem Auftrag zugeordnet.', 'url': '/belege'})
    without_task = [x for x in valid if x.offer_id and x.state in ('Beauftragt', 'Abgeschlossen') and (not x.task_id)]
    if without_task:
        issues.append({'kind': 'schedule', 'count': len(without_task), 'title': 'Aufträge ohne Arbeitspaket', 'text': 'Die Bauphase und das Gewerk können erst nach Zuordnung ausgewertet werden.', 'url': '/angebote'})
    overruns = [x for x in result if x['invoiced'] > x['committed'] > 0]
    if overruns:
        issues.append({'kind': 'overrun', 'count': len(overruns), 'title': 'Rechnungsstand über Auftragssumme', 'text': 'Die gebuchten Rechnungen übersteigen bei diesen Positionen den beauftragten Betrag.', 'url': '/belege'})
    return wire({'rows': result, 'issues': issues, 'totals': {'forecast': summary['planned'], 'committed': summary['committed'], 'invoiced': summary['receipt_booked'], 'paid': summary['paid']}})


def _ensure_trade(name):
    value = str(name or '').strip()
    if not value or len(value) > 140:
        return
    if not any((x.name.casefold() == value.casefold() for x in db.session.scalars(select(Trade)))):
        db.session.add(Trade(name=value))
        db.session.flush()


def _get_or_add_contractor(name, family):
    existing = db.session.scalar(select(Contractor).where(db.func.lower(Contractor.name) == name.lower()).limit(1))
    if existing:
        return existing
    obj = Contractor(name=name, trade={'WP': 'Wärmepumpe / Heizung', 'PV': 'Photovoltaik', 'P3': 'Elektro'}.get(family, 'Sonstiges'), notes='Aus PDF-Angebot eingelesen; keine Beauftragung bestätigt.')
    _ensure_trade(obj.trade)
    db.session.add(obj)
    db.session.flush()
    return obj


def _find_contractor(name):
    value = str(name or '').strip()
    if not value:
        return None
    return db.session.scalar(select(Contractor).where(db.func.lower(Contractor.name) == value.lower()).limit(1))


@app.get('/api/categories')
def categories_list():
    return jsonify(categories=[{'id': c.id, 'name': c.name} for c in db.session.scalars(select(Category).order_by(Category.sort_order, Category.name))])


def _category_name(value):
    name = str(value or '').strip()
    if not name or len(name) > 120 or any((ord(c) < 32 for c in name)):
        raise ValueError('Kategorie muss zwischen 1 und 120 Zeichen enthalten.')
    return name


@app.post('/api/categories')
def categories_add():
    try:
        name = _category_name((request.get_json(silent=True) or {}).get('name'))
        if name.casefold() in {x.casefold() for x in category_names()}:
            raise ValueError('Diese Kategorie existiert bereits.')
        record = Category(name=name, sort_order=(db.session.scalar(select(db.func.max(Category.sort_order))) or 0) + 1)
        db.session.add(record)
        db.session.commit()
        return (jsonify(id=record.id, name=name), 201)
    except ValueError as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.patch('/api/categories/<int:cid>')
def categories_rename(cid):
    record = db.session.get(Category, cid)
    if not record:
        return (jsonify(error='Kategorie nicht gefunden.'), 404)
    try:
        name = _category_name((request.get_json(silent=True) or {}).get('name'))
        if any((x.casefold() == name.casefold() and x != record.name for x in category_names())):
            raise ValueError('Diese Kategorie existiert bereits.')
        old = record.name
        if old == 'Sonstiges':
            raise ValueError('Die Standardkategorie Sonstiges kann nicht umbenannt werden.')
        if name != old:
            for model in (Receipt, CostItem, BudgetLine, Offer):
                for item in db.session.scalars(select(model).where(model.category == old)):
                    item.category = name
            record.name = name
        db.session.commit()
        return jsonify(id=record.id, name=record.name)
    except ValueError as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.delete('/api/categories/<int:cid>')
def categories_remove(cid):
    record = db.session.get(Category, cid)
    if not record:
        return (jsonify(error='Kategorie nicht gefunden.'), 404)
    if record.name == 'Sonstiges':
        return (jsonify(error='Die Kategorie Sonstiges kann nicht gelöscht werden.'), 409)
    for model in (Receipt, CostItem, BudgetLine, Offer):
        if db.session.scalar(select(model.id).where(model.category == record.name).limit(1)) is not None:
            return (jsonify(error='Kategorie wird bereits verwendet. Bitte zuerst umbenennen oder Zuordnungen ändern.'), 409)
    db.session.delete(record)
    db.session.commit()
    return jsonify(ok=True)



@app.get('/api/trades')
def trades_list():
    return jsonify(trades=[{'id': x.id, 'name': x.name} for x in db.session.scalars(select(Trade).order_by(Trade.name))])


def _trade_name(value):
    value = str(value or '').strip()
    if not value or len(value) > 140 or any((ord(c) < 32 for c in value)):
        raise ValueError('Gewerk muss zwischen 1 und 140 Zeichen haben.')
    return value


@app.post('/api/trades')
def trades_add():
    try:
        value = _trade_name((request.get_json(silent=True) or {}).get('name'))
        if any((x.name.casefold() == value.casefold() for x in db.session.scalars(select(Trade)))):
            raise ValueError('Dieses Gewerk existiert bereits.')
        item = Trade(name=value)
        db.session.add(item)
        db.session.commit()
        return (jsonify(id=item.id, name=item.name), 201)
    except ValueError as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.patch('/api/trades/<int:tid>')
def trades_rename(tid):
    item = db.session.get(Trade, tid)
    if not item:
        return (jsonify(error='Gewerk nicht gefunden.'), 404)
    try:
        value = _trade_name((request.get_json(silent=True) or {}).get('name'))
        if any((x.id != tid and x.name.casefold() == value.casefold() for x in db.session.scalars(select(Trade)))):
            raise ValueError('Dieses Gewerk existiert bereits.')
        old = item.name
        if value != old:
            for contractor in db.session.scalars(select(Contractor).where(Contractor.trade == old)):
                contractor.trade = value
            for task in db.session.scalars(select(Task).where(Task.trade == old)):
                task.trade = value
            for receipt in db.session.scalars(select(Receipt).where(Receipt.trade == old)):
                receipt.trade = value
            item.name = value
        db.session.commit()
        return jsonify(id=item.id, name=item.name)
    except ValueError as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


def calendar_trade_used(tid):
    return db.session.scalar(select(features.CalendarEventTrade.id).where(features.CalendarEventTrade.trade_id == tid).limit(1)) is not None

@app.delete('/api/trades/<int:tid>')
def trades_delete(tid):
    item = db.session.get(Trade, tid)
    if not item:
        return (jsonify(error='Gewerk nicht gefunden.'), 404)
    if calendar_trade_used(tid) or db.session.scalar(select(Contractor.id).where(Contractor.trade == item.name).limit(1)) or db.session.scalar(select(Task.id).where(Task.trade == item.name).limit(1)) or db.session.scalar(select(Receipt.id).where(Receipt.trade == item.name).limit(1)):
        return (jsonify(error='Gewerk wird von Terminen, Firmen, Belegen oder Arbeitspaketen verwendet; bitte zunächst umbenennen oder neu zuordnen.'), 409)
    db.session.delete(item)
    db.session.commit()
    return jsonify(ok=True)


def _restore_defaults(kind):
    """Restore default names, remove unused extras only, never break references."""
    is_trade = kind == 'trades'
    model = Trade if is_trade else Category
    default_names = DEFAULT_TRADES if is_trade else tuple(CATEGORIES)
    existing = db.session.scalars(select(model)).all()
    original = {row.name.casefold(): row for row in existing}
    created = []
    deleted = []
    protected = []
    for index, name in enumerate(default_names):
        if name.casefold() not in original:
            if is_trade:
                db.session.add(Trade(name=name))
            else:
                db.session.add(Category(name=name, sort_order=index))
            created.append(name)
        elif not is_trade:
            original[name.casefold()].sort_order = index
    for record in existing:
        if record.name.casefold() in {n.casefold() for n in default_names}:
            continue
        if is_trade:
            used = calendar_trade_used(record.id) or bool(db.session.scalar(select(Contractor.id).where(Contractor.trade == record.name).limit(1)) or db.session.scalar(select(Task.id).where(Task.trade == record.name).limit(1)) or db.session.scalar(select(Receipt.id).where(Receipt.trade == record.name).limit(1)))
        else:
            used = any((db.session.scalar(select(m.id).where(m.category == record.name).limit(1)) is not None for m in (Receipt, CostItem, BudgetLine, Offer)))
        if used:
            protected.append(record.name)
        else:
            db.session.delete(record)
            deleted.append(record.name)
    db.session.commit()
    return jsonify(ok=True, added=created, removed=deleted, preserved=protected, message='Standardliste wiederhergestellt; verwendete eigene Einträge bleiben erhalten.')


@app.post('/api/trades/restore-defaults')
def trades_restore_defaults():
    data = request.get_json(silent=True) or {}
    if data.get('confirm') is not True:
        return (jsonify(error='Bitte Rücksetzung ausdrücklich bestätigen.'), 400)
    return _restore_defaults('trades')


@app.post('/api/categories/restore-defaults')
def categories_restore_defaults():
    data = request.get_json(silent=True) or {}
    if data.get('confirm') is not True:
        return (jsonify(error='Bitte Rücksetzung ausdrücklich bestätigen.'), 400)
    return _restore_defaults('categories')


@app.get('/api/cost-dashboard')
def get_cost_dashboard():
    items = db.session.scalars(select(CostItem).order_by(CostItem.category, CostItem.id)).all()
    summary = budget_summary(items)
    return jsonify(summary=summary, dashboard=cost_dashboard(items, summary))


@app.get('/api/costs')
def get_costs():
    items = db.session.scalars(select(CostItem).order_by(CostItem.category, CostItem.id)).all()
    contacts = db.session.scalars(select(Contractor).order_by(Contractor.name)).all()
    summary = budget_summary(items)
    return jsonify({'items': [as_dict(x, COST_FIELDS) | {'offer_id': x.offer_id} for x in items], 'contractors': [as_dict(x, CONTACT_FIELDS) for x in contacts], 'tasks': [{'id': x.id, 'code': x.code, 'name': x.name} for x in planning_service.all_tasks()], 'summary': summary, 'budget_lines': [budget_dict(x) for x in all_budget_lines()], 'funding': [funding_dict(x) for x in db.session.scalars(select(Funding).order_by(Funding.id))], 'documents': [documents_service.document_dict(x) for x in db.session.scalars(select(Document).order_by(Document.id.desc()))], 'offers': [offers_service.offer_dict(x) for x in db.session.scalars(select(Offer).order_by(Offer.id.desc()))], 'offer_categories': category_names()})


@app.route('/api/costs/<int:item_id>', methods=['PUT', 'DELETE'])
@app.post('/api/costs')
def cost_edit(item_id=None):
    obj = db.session.get(CostItem, item_id) if item_id else CostItem(title='')
    if item_id and (not obj):
        return (jsonify(error='Position nicht gefunden.'), 404)
    if item_id and obj.offer_id:
        return (jsonify(error='Diese Position stammt aus dem Angebotsimport. Bitte den Angebotsabschnitt bearbeiten.'), 409)
    try:
        if request.method == 'DELETE':
            if obj.paid:return jsonify(error='Direkte Zahlungen vorhanden. Bitte zuerst fachlich prüfen.'),409
            if legacy_references(obj):
                return jsonify(error='Diese Position hat noch Zuordnungen. Bitte unter Kosten & Budget bereinigen.'),409
            if db.session.scalar(select(Receipt.id).where(Receipt.cost_item_id == item_id, Receipt.status == 'Gebucht').limit(1)):
                return (jsonify(error='Gebuchte Belege zugeordnet. Bitte die Buchung zuerst zurücknehmen.'), 409)
            if db.session.scalar(select(Document.id).where(Document.cost_item_id == item_id).limit(1)):
                return (jsonify(error='Dokumente zugeordnet. Bitte diese erst löschen oder umhängen.'), 409)
            db.session.delete(obj)
        else:
            body = request.get_json(force=True)
            if item_id and 'paid' in body and (float(body['paid'] or 0) > 0) and db.session.scalar(select(Receipt.id).where(Receipt.cost_item_id == obj.id, Receipt.status == 'Gebucht').limit(1)):
                raise ValueError('Zu dieser Kostenposition wurden Belege gebucht. Zahlungen bitte im Belegjournal erfassen.')
            update_record(obj, body, COST_FIELDS)
            db.session.add(obj)
        db.session.commit()
        return jsonify(ok=True)
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)
    except Exception:
        db.session.rollback()
        return (jsonify(error='Ungültige Daten oder Referenzen.'), 400)


@app.route('/api/contractors/<int:item_id>', methods=['PUT', 'DELETE'])
@app.post('/api/contractors')
def contractor_edit(item_id=None):
    obj = db.session.get(Contractor, item_id) if item_id else Contractor(name='')
    if item_id and (not obj):
        return (jsonify(error='Firma nicht gefunden.'), 404)
    try:
        if request.method == 'DELETE':
            if db.session.scalar(select(features.TimePerson.id).where(features.TimePerson.contractor_id == item_id).limit(1)):
                return (jsonify(error='Firma ist mit der Stundenerfassung verknüpft. Bitte dort zuerst die Firmenzuordnung ändern.'), 409)
            if db.session.scalar(select(CostItem.id).where(CostItem.contractor_id == item_id).limit(1)) or db.session.scalar(select(Document.id).where(Document.contractor_id == item_id).limit(1)) or db.session.scalar(select(Task.id).where(Task.contractor_id == item_id).limit(1)) or db.session.scalar(select(Receipt.id).where(Receipt.contractor_id == item_id).limit(1)):
                return (jsonify(error='Firma ist mit Kostenpositionen verknüpft.'), 409)
            db.session.delete(obj)
            db.session.commit()
            return jsonify(ok=True)
        else:
            update_record(obj, request.get_json(force=True), CONTACT_FIELDS)
            _ensure_trade(obj.trade)
            db.session.add(obj)
        db.session.commit()
        return jsonify(ok=True, contractor=as_dict(obj, CONTACT_FIELDS) | {'id': obj.id})
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.get('/api/contractors/preferences')
def contractor_preferences():
    rows=db.session.scalars(select(Contractor)).all()
    return jsonify(companies=[{'id':x.id,'name':x.name,'favorite':bool(x.favorite)} for x in sorted(rows,key=lambda c:(not c.favorite,c.name.casefold()))])

@app.patch('/api/contractors/<int:item_id>/favorite')
def contractor_favorite(item_id):
    obj=db.session.get(Contractor,item_id)
    if obj is None:return jsonify(error='Firma nicht gefunden.'),404
    body=request.get_json(silent=True)
    if not isinstance(body,dict) or set(body)!={'favorite'} or type(body['favorite'])is not bool:
        return jsonify(error='Favoritenstatus muss wahr oder falsch sein.'),400
    obj.favorite=body['favorite'];db.session.commit()
    return jsonify(contractor=as_dict(obj,CONTACT_FIELDS))

@app.get('/api/costs.csv')
def costs_csv():
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=['category', 'title', 'kind', 'state', 'estimate', 'offer', 'committed', 'paid', 'own_hours', 'own_hourly', 'source_ref', 'notes', 'budget_line_id', 'selected'], delimiter=';')
    writer.writeheader()
    for item in db.session.scalars(select(CostItem).order_by(CostItem.id)):
        writer.writerow({k: getattr(item, k) for k in writer.fieldnames})
    return Response('\ufeff' + buf.getvalue(), mimetype='text/csv; charset=utf-8', headers={'Content-Disposition': 'attachment; filename=Sanierung_Kosten.csv'})


@app.patch('/api/budget/config')
def budget_config():
    return (jsonify(error='Das Projektbudget wird automatisch aus Kreditrahmen und Eigenkapital berechnet. Bitte die Quellen unter Finanzierung bearbeiten.'), 409)


@app.route('/api/budget/lines/<int:line_id>', methods=['PUT', 'DELETE'])
@app.post('/api/budget/lines')
def budget_line_edit(line_id=None):
    obj = db.session.get(BudgetLine, line_id) if line_id else BudgetLine(code='')
    if line_id and (not obj):
        return (jsonify(error='Kostenplanposition nicht gefunden.'), 404)
    try:
        if request.method == 'DELETE':
            if legacy_references(obj):
                return jsonify(error='Diese Planposition hat noch Zuordnungen. Bitte unter Kosten & Budget bereinigen.'),400
            if db.session.scalar(select(features.FundingDetail.funding_id).where(features.FundingDetail.budget_line_id == line_id).limit(1)):
                raise ValueError('Förderung verknüpft. Zuerst die Zuordnung in Energetische Planung entfernen.')
            if db.session.scalar(select(CostItem.id).where(CostItem.budget_line_id == line_id).limit(1)) or db.session.scalar(select(Document.id).where(Document.budget_line_id == line_id).limit(1)):
                raise ValueError('Es sind Angebote/Beauftragungen verknüpft; zuerst diese Zuordnung entfernen.')
            if db.session.scalar(select(Receipt.id).where(Receipt.budget_line_id == line_id, Receipt.status == 'Gebucht').limit(1)):
                raise ValueError('Gebuchte Belege verknüpft. Zuerst deren Buchung zurücknehmen.')
            if db.session.scalar(select(BudgetLine.id).where(BudgetLine.parent_code == obj.code).limit(1)):
                raise ValueError('Gruppenposition kann erst gelöscht werden, wenn die Unterpositionen entfernt wurden.')
            db.session.delete(obj)
        else:
            b = request.get_json(force=True)
            for key in ('title', 'category', 'parent_code', 'company_hint', 'kind', 'notes'):
                if key in b:
                    setattr(obj, key, str(b[key] or '').strip())
            if 'estimate' in b:
                obj.estimate = float(b['estimate'] or 0)
            if 'active' in b:
                obj.active = b['active'] is True or str(b['active']).lower() in ('1', 'true', 'on')
            if 'is_group' in b:
                obj.is_group = b['is_group'] is True
            if 'sort_order' in b:
                obj.sort_order = int(b['sort_order'])
            if not line_id:
                obj.code = 'KNEW' + str((db.session.scalar(select(db.func.max(BudgetLine.id))) or 0) + 1)
                obj.sort_order = 1000 + int(obj.code[4:])
            if not obj.title or not obj.category:
                raise ValueError('Titel und Kategorie fehlen.')
            if not math.isfinite(obj.estimate) or obj.estimate < 0:
                raise ValueError('Kosten dürfen nicht negativ sein.')
            if obj.kind not in ('Eigenleistung', 'Fremdleistung'):
                raise ValueError('Ungültige Leistungsart.')
            if obj.parent_code and obj.parent_code == obj.code:
                raise ValueError('Eigenverknüpfung nicht erlaubt.')
            db.session.add(obj)
        db.session.commit()
        return jsonify(ok=True)
    except (ValueError, TypeError) as e:
        db.session.rollback()
        return (jsonify(error=str(e)), 400)


@app.get('/api/budget.csv')
def budget_csv():
    data = budget_summary(db.session.scalars(select(CostItem)).all())
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=';')
    w.writerow(['Gewerk', 'Bezeichnung', 'Schätzung (€)', 'Aktuelle Prognose (€)', 'Prognosebasis', 'Eigenleistung', 'Firmenhinweis', 'Notiz'])
    for row in all_budget_lines():
        w.writerow([row.category, row.title, row.estimate, data['line_forecasts'].get(row.id, 0), data['line_basis'].get(row.id, 'Gruppenzeile'), row.kind == 'Eigenleistung', row.company_hint, row.notes])
    return Response('\ufeff' + buf.getvalue(), mimetype='text/csv; charset=utf-8', headers={'Content-Disposition': 'attachment; filename=Sanierungsprojekt_Budget.csv'})
