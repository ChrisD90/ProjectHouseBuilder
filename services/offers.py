"""Offers services. Dependencies are imported explicitly.

Routes register when features.py imports this module; other modules import its
functions explicitly. No imports of app.py are required.
"""
from offer_diy import estimate as diy_estimate
import application
import io
import json
import math
import tempfile
from application import _OFFER_VERSION_FIELDS, _POSITION_VERSION_FIELDS, _SECTION_VERSION_FIELDS, _contract_gross, _order_acceptance, app, category_names
from chatgpt_local import AIError
from database import db
from typing import Any
from domain_models import BudgetLine, Contractor, CostItem, Document, ImportJob, Offer, OfferPosition, OfferSection, OfferVersion, OrderAcceptance, Receipt
from flask import jsonify, request, send_file
from hashlib import sha256
from offer_parser import parse_offer
from pathlib import Path
from project_documents import inspect_upload
from receipt_parser import category_for
from sqlalchemy import select
from uuid import uuid4
import offer_positions
from services import costs_and_masterdata as costs_service
import features


# Importing offer_positions installs its session listener.
import offer_positions  # noqa: E402,F401
def add_parsed_offer(parsed, digest, source_document=None, category='Sonstiges'):
    """Persist a non-binding analysis draft. Its PDF is stored in private/documents."""
    if db.session.scalar(select(Offer.id).where(Offer.digest == digest)):
        raise ValueError('Dieses PDF-Angebot wurde bereits hochgeladen.')
    contractor = costs_service._find_contractor(parsed['vendor']) if parsed['vendor'] != 'Firma nicht erkannt' else None
    offer = Offer(digest=digest, document_id=source_document.id if source_document else None, contractor_id=contractor.id if contractor else None, vendor=parsed['vendor'], number=parsed['number'], issued=parsed['issued'], expires=parsed['expires'], net=parsed['net'], vat=parsed['vat'], gross=parsed['gross'], tax_rate=parsed['tax_rate'], category=category, status='Entwurf', reconciled=parsed['reconciled'], warnings=json.dumps(parsed['warnings'], ensure_ascii=False), filename=parsed['filename'])
    db.session.add(offer)
    db.session.flush()
    for idx, section in enumerate(parsed['groups']):
        db.session.add(OfferSection(offer_id=offer.id, name=section['name'], net=section['net'], gross=section['gross'], sort_order=idx, selected=False))
    for entry in parsed['positions']:
        db.session.add(OfferPosition(offer_id=offer.id, **{k: entry.get(k) for k in ('number', 'section', 'description', 'quantity', 'unit', 'unit_price', 'net_amount', 'optional_amount', 'optional', 'page')}))
    return offer


def _offer_has_dependencies(item):
    if item.id is None:
        return bool(item.paid)
    return bool(item.paid or db.session.scalar(select(Document.id).where(Document.cost_item_id == item.id).limit(1)) or db.session.scalar(select(Receipt.id).where(Receipt.cost_item_id == item.id).limit(1)))


def _sync_offer_costs(offer, *, allow_order_change=False):
    """A listed quotation has zero forecast impact; acceptance books exactly one total.

        Previously accepted multi-section legacy orders are retained if they have
        payments/documents, never merged destructively.
        """
    existing = db.session.scalars(select(CostItem).where(CostItem.offer_id == offer.id).order_by(CostItem.id)).all()
    if offer.status not in ('Angenommen', 'Beauftragt'):
        for item in existing:
            if _offer_has_dependencies(item):
                raise ValueError('Das Angebot hat bereits Zahlungen oder verknüpfte Belege. Bitte zuerst prüfen.')
            db.session.delete(item)
        return
    amount = _contract_gross(offer) + float(features.addendum_total(offer.id))
    if not math.isfinite(amount) or amount <= 0:
        raise ValueError('Vor Annahme muss eine positive Bruttogesamtsumme bestätigt sein.')
    line = None
    if offer.budget_line_id is not None:
        line = db.session.get(BudgetLine, offer.budget_line_id)
        if not line or not line.active or line.is_group:
            raise ValueError('Bitte eine aktive Einzelposition im Kostenplan zuordnen.')
        other = db.session.scalar(select(CostItem.id).where(CostItem.budget_line_id == line.id, CostItem.selected.is_(True), CostItem.offer_id != offer.id).limit(1))
        if other:
            raise ValueError('Diese Kostenplanposition hat bereits ein ausgewähltes Angebot.')
    if len(existing) > 1 and any((_offer_has_dependencies(x) for x in existing)):
        return
    item = existing[0] if existing else CostItem(offer_id=offer.id, title='')
    for duplicate in existing[1:]:
        if _offer_has_dependencies(duplicate):
            raise ValueError('Eine frühere Leistungsgruppe hat Zahlungen oder Belege.')
        db.session.delete(duplicate)
    if _offer_has_dependencies(item) and (item.budget_line_id != offer.budget_line_id or (not allow_order_change and abs(float(item.offer or 0) - amount) > 0.001)):
        raise ValueError('Betrag oder Zuordnung eines bereits bezahlten Auftrags dürfen nicht still verändert werden.')
    item.offer_id = offer.id
    item.budget_line_id = offer.budget_line_id
    item.title = f"{offer.vendor}: Angebot {offer.number or 'ohne Nummer'}"[:300]
    item.category = line.category if line else offer.category
    item.kind = 'Fremdleistung'
    item.contractor_id = offer.contractor_id
    item.offer = amount
    item.committed = amount
    item.state = 'Beauftragt'
    item.selected = True
    item.source_ref = offer.number
    db.session.add(item)


def _offer_snapshot(o):
    """A complete, independent copy of the quote's original data and OCR corrections."""
    offer_positions.ensure_offer_position(o)
    result = {field: getattr(o, field) for field in _OFFER_VERSION_FIELDS}
    result['positions'] = [{field: getattr(pos, field) for field in _POSITION_VERSION_FIELDS} for pos in sorted(o.positions, key=lambda x: x.id or 0)]
    result['sections'] = [{field: getattr(g, field) for field in _SECTION_VERSION_FIELDS} for g in sorted(o.sections, key=lambda x: x.sort_order)]
    return result


def _ensure_offer_current_version(o):
    """Lazily snapshot old records on first revision, no destructive data conversion."""
    record = next((v for v in o.versions if v.state == 'current'), None)
    if record is None:
        record = OfferVersion(offer_id=o.id, version_number=o.current_version or 1, state='current', document_id=o.document_id, snapshot=json.dumps(_offer_snapshot(o), ensure_ascii=False))
        db.session.add(record)
        db.session.flush()
    return record


def _sync_current_version(o):
    for v in o.versions:
        if v.state == 'current':
            v.snapshot = json.dumps(_offer_snapshot(o), ensure_ascii=False)
            v.document_id = o.document_id
            return


def _version_json(v, full=False):
    snapshot = json.loads(v.snapshot)
    summary = {'id': v.id, 'version': v.version_number, 'state': v.state, 'created_at': v.created_at.isoformat() if v.created_at else '', 'document_id': v.document_id, 'filename': snapshot.get('filename'), 'vendor': snapshot.get('vendor'), 'number': snapshot.get('number'), 'gross': snapshot.get('gross'), 'status': snapshot.get('status')}
    if full:
        summary['snapshot'] = snapshot
    return summary


def _reviewed_version_from_pdf(o, parsed, digest, document, name, category):
    """Prepare review data WITHOUT modifying the current quote or contract."""
    candidate = Offer(digest=digest, document_id=document.id, contractor_id=o.contractor_id, vendor=o.vendor, number=o.number, issued=o.issued, expires=o.expires, net=o.net, vat=o.vat, gross=o.gross, tax_rate=o.tax_rate, status='Entwurf', category=category, budget_line_id=o.budget_line_id, notes=o.notes, reconciled=False, warnings='[]', filename=name)
    guessed = {field: parsed.get(field) for field in ('vendor', 'number', 'issued', 'expires', 'gross', 'net', 'vat')}
    guesses = {k: v for k, v in guessed.items() if v not in (None, '', 'Firma nicht erkannt')}
    for amount in ('gross', 'net', 'vat'):
        if amount in guesses:
            try:
                raw = float(guesses[amount])
                if not math.isfinite(raw) or raw < 0:
                    raise ValueError()
                guesses[amount] = round(raw, 2)
            except (ValueError, TypeError, OverflowError):
                del guesses[amount]
    _apply_offer_fields(candidate, guesses)
    candidate.warnings = json.dumps(parsed.get('warnings') or [], ensure_ascii=False)
    raw = parsed.get('positions') or []
    rows = []
    for i, pos in enumerate(raw[:500], 1):
        if not isinstance(pos, dict) or not str(pos.get('description') or '').strip():
            continue
        clean = {f: pos.get(f) for f in _POSITION_VERSION_FIELDS}
        clean.update(number=str(pos.get('number') or i), section=str(pos.get('section') or ''), description=str(pos.get('description') or ''), unit=str(pos.get('unit') or ''), optional=bool(pos.get('optional')), own_work=False)
        for money_key in ('unit_price', 'net_amount', 'optional_amount'):
            if clean[money_key] is not None:
                try:
                    number = float(clean[money_key])
                    clean[money_key] = round(number, 2) if math.isfinite(number) and number >= 0 else None
                except (ValueError, TypeError, OverflowError):
                    clean[money_key] = None
        try:
            rows.extend(_validated_offer_positions([clean]))
        except ValueError:
            continue
    _update_draft_positions(candidate, rows)
    return _offer_snapshot(candidate)


def _checked_version_snapshot(base, values):
    """Validate all edits before writing any draft revision data."""
    if not isinstance(values, dict):
        raise ValueError('Bitte gültige Angebotsdaten senden.')
    candidate = Offer(**{k: base.get(k) for k in _OFFER_VERSION_FIELDS if k not in ('document_id', 'digest', 'status', 'filename', 'reconciled', 'warnings', 'contractor_id')})
    candidate.status = 'Entwurf'
    candidate.digest = base.get('digest')
    candidate.document_id = base.get('document_id')
    candidate.contractor_id = base.get('contractor_id')
    candidate.filename = base.get('filename')
    candidate.warnings = base.get('warnings') or '[]'
    candidate.reconciled = bool(base.get('reconciled'))
    _apply_offer_fields(candidate, values)
    positions = _validated_offer_positions(values.get('positions', base.get('positions', [])))
    _update_draft_positions(candidate, positions)
    return _offer_snapshot(candidate)


def _apply_version_to_offer(o, snapshot):
    """Activate a reviewed revision on the same Offer.id so invoices stay linked."""
    for field in _OFFER_VERSION_FIELDS:
        setattr(o, field, snapshot.get(field))
    o.positions.clear()
    o.sections.clear()
    for pos in snapshot.get('positions', []):
        o.positions.append(OfferPosition(**pos))
    for group in snapshot.get('sections', []):
        o.sections.append(OfferSection(**group))


def _sync_revised_contract(o, old_budget_line):
    """Update the accepted contract amount without detaching any payment or invoice."""
    items = db.session.scalars(select(CostItem).where(CostItem.offer_id == o.id).order_by(CostItem.id)).all()
    if o.budget_line_id != old_budget_line and any((_offer_has_dependencies(item) for item in items)):
        raise ValueError('Der Auftrag besitzt Rechnungen oder Zahlungen. Die Kostenplanposition darf bei einem Versionswechsel nicht verändert werden.')
    if o.budget_line_id != old_budget_line:
        _sync_offer_costs(o)
        return
    if not items:
        _sync_offer_costs(o)
        return
    for item in items:
        item.offer = _contract_gross(o)
        item.committed = _contract_gross(o)
        item.title = f"{o.vendor}: Angebot {o.number or 'ohne Nummer'}"[:300]
        item.category = o.category if not o.budget_line_id else db.session.get(BudgetLine, o.budget_line_id).category
        item.contractor_id = o.contractor_id
        item.source_ref = o.number


def _version_drafts():
    rows = db.session.scalars(select(OfferVersion).where(OfferVersion.state == 'draft').order_by(OfferVersion.id.desc())).all()
    result = []
    for v in rows:
        o = db.session.get(Offer, v.offer_id)
        if o:
            snapshot = json.loads(v.snapshot)
            warnings = snapshot.get('warnings') or '[]'
            snapshot['warnings'] = json.loads(warnings) if isinstance(warnings, str) else warnings
            result.append({'offer_id': o.id, 'version': v.version_number, 'current_vendor': o.vendor, **snapshot})
    return result


@app.post('/api/offers/<int:offer_id>/versions')
def upload_offer_version(offer_id):
    o = db.session.get(Offer, offer_id)
    if not o:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    if any((v.state == 'draft' for v in o.versions)):
        return (jsonify(error='Bitte zuerst den offenen Versionsentwurf prüfen oder verwerfen.'), 409)
    f = request.files.get('file')
    if not f or not f.filename or Path(f.filename).suffix.lower() != '.pdf':
        return (jsonify(error='Bitte eine PDF-Datei auswählen.'), 400)
    data = f.read()
    if not data:
        return (jsonify(error='Die Angebotsdatei ist leer.'), 400)
    if not data.startswith(b'%PDF'):
        return (jsonify(error='Die Datei ist kein gültiges PDF.'), 400)
    digest = sha256(data).hexdigest()
    if db.session.scalar(select(Offer.id).where(Offer.digest == digest, Offer.id != o.id).limit(1)):
        return (jsonify(error='Dieses PDF ist bereits einem anderen Angebot zugeordnet.'), 409)
    if o.digest == digest or any((json.loads(v.snapshot).get('digest') == digest for v in o.versions)):
        return (jsonify(error='Dieses PDF gehört bereits zur Versionshistorie dieses Angebots.'), 409)
    name = Path(f.filename).name[:240]
    try:
        parsed, content = application._analyse_offer_with_mode(data, name)
    except AIError as exc:
        return (jsonify(error=str(exc)), 403)
    except ValueError as exc:
        return (jsonify(error=str(exc)), 422)
    root = application.DOCUMENT_ROOT
    root.mkdir(parents=True, exist_ok=True)
    stored = uuid4().hex + '.pdf'
    (root / stored).write_bytes(data)
    try:
        _ensure_offer_current_version(o)
        doc = Document(original_name=name, stored_name=stored, kind='Angebot', contractor_id=o.contractor_id, notes='Neue PDF-Version von Angebot #' + str(o.id))
        db.session.add(doc)
        db.session.flush()
        snapshot = _reviewed_version_from_pdf(o, parsed, digest, doc, name, o.category)
        version = max([o.current_version or 1] + [v.version_number for v in o.versions]) + 1
        v = OfferVersion(offer_id=o.id, version_number=version, state='draft', document_id=doc.id, snapshot=json.dumps(snapshot, ensure_ascii=False))
        db.session.add(v)
        db.session.commit()
        return (jsonify(ok=True, offer_id=o.id, version=_version_json(v, True)), 201)
    except (ValueError, TypeError, Exception) as exc:
        db.session.rollback()
        (root / stored).unlink(missing_ok=True)
        return (jsonify(error='Neue Angebotsversion konnte nicht gespeichert werden: ' + str(exc)), 400)


@app.patch('/api/offers/<int:offer_id>/versions/<int:number>/draft')
def edit_offer_version(offer_id, number):
    v = db.session.scalar(select(OfferVersion).where(OfferVersion.offer_id == offer_id, OfferVersion.version_number == number))
    if not v:
        return (jsonify(error='Version nicht gefunden.'), 404)
    if v.state != 'draft':
        return (jsonify(error='Nur noch nicht freigegebene Versionen sind bearbeitbar.'), 409)
    try:
        payload = _checked_version_snapshot(json.loads(v.snapshot), request.get_json(silent=True))
        v.snapshot = json.dumps(payload, ensure_ascii=False)
        db.session.commit()
        return jsonify(ok=True, version=_version_json(v, True))
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.post('/api/offers/<int:offer_id>/versions/<int:number>/activate')
def activate_offer_version(offer_id, number):
    o = db.session.get(Offer, offer_id)
    if not o:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    v = next((row for row in o.versions if row.version_number == number), None)
    if not v:
        return (jsonify(error='Version nicht gefunden.'), 404)
    if v.state != 'draft':
        return (jsonify(error='Diese Version wurde bereits entschieden.'), 409)
    snapshot = json.loads(v.snapshot)
    if not snapshot.get('vendor') or snapshot['vendor'] == 'Firma nicht erkannt' or (not snapshot.get('gross')) or (snapshot['gross'] <= 0):
        return (jsonify(error='Bitte Anbieter und Bruttogesamtsumme vor der Freigabe prüfen.'), 409)
    old_status = o.status
    old_budget = o.budget_line_id
    accepted = old_status in ('Angenommen', 'Beauftragt')
    try:
        current = _ensure_offer_current_version(o)
        current.snapshot = json.dumps(_offer_snapshot(o), ensure_ascii=False)
        current.state = 'historical'
        _apply_version_to_offer(o, snapshot)
        o.status = old_status if accepted else 'Angebot'
        o.current_version = v.version_number
        o.deletion_locked = True
        if accepted:
            _sync_revised_contract(o, old_budget)
        else:
            _sync_offer_costs(o)
        v.state = 'current'
        v.snapshot = json.dumps(_offer_snapshot(o), ensure_ascii=False)
        db.session.commit()
        return jsonify(ok=True, offer=offer_dict(o))
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 409)


@app.post('/api/offers/<int:offer_id>/versions/<int:number>/discard')
def discard_offer_version(offer_id, number):
    v = db.session.scalar(select(OfferVersion).where(OfferVersion.offer_id == offer_id, OfferVersion.version_number == number))
    if not v:
        return (jsonify(error='Version nicht gefunden.'), 404)
    if v.state != 'draft':
        return (jsonify(error='Nur offene Versionsentwürfe können verworfen werden.'), 409)
    v.state = 'discarded'
    db.session.get(Offer, offer_id).deletion_locked = True
    db.session.commit()
    return jsonify(ok=True)


@app.get('/api/offers/<int:offer_id>/versions')
def list_offer_versions(offer_id):
    o = db.session.get(Offer, offer_id)
    if not o:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    return jsonify(offer_id=o.id, current_version=o.current_version or 1, versions=[_version_json(v, True) for v in reversed(o.versions)] or [{'version': 1, 'state': 'current', 'snapshot': _offer_snapshot(o)}])


def offer_dict(o: Offer) -> dict[str, Any]:
    acceptance = _order_acceptance(o)
    reversal_rows: list[Any] = list(db.session.scalars(select(features.OfferAcceptanceReversal).where(features.OfferAcceptanceReversal.offer_id == o.id).order_by(features.OfferAcceptanceReversal.id.desc())))
    reversals = [dict(reversed_at=x.reversed_at.isoformat(), agreed_gross=float(x.agreed_gross), document_id=x.confirmation_document_id) for x in reversal_rows]
    acceptance_json = {'id': acceptance.id, 'mode': acceptance.mode, 'quoted_gross': float(acceptance.quoted_gross), 'agreed_gross': float(acceptance.agreed_gross), 'document_id': acceptance.confirmation_document_id, 'created_at': acceptance.created_at.isoformat() if acceptance.created_at else ''} if acceptance else None
    deletion_reason = _offer_deletion_reason(o)
    return {'positions_token':positions_token(o),'diy_estimate':diy_estimate(o),'attachments':[{'id':d.id,'filename':d.original_name,'uploaded_at':d.uploaded_at.isoformat() if d.uploaded_at else '', 'view_url':f'/api/documents/{d.id}/preview' if Path(d.original_name).suffix.lower() in ('.pdf','.jpg','.jpeg','.png','.webp','.txt') else None,'download_url':f'/api/documents/{d.id}/download'} for d in db.session.scalars(select(Document).where(Document.offer_id==o.id).order_by(Document.id.desc()))], 'acceptance_reversals': reversals, 'acceptance': acceptance_json, 'agreed_gross': _contract_gross(o), 'payment_completed': bool(o.payment_completed), 'can_delete': not deletion_reason, 'deletion_reason': deletion_reason, 'id': o.id, 'created_at': o.created_at.isoformat() if o.created_at else '', 'number': o.number, 'vendor': o.vendor, 'filename': o.filename, 'issued': o.issued, 'expires': o.expires, 'net': o.net, 'vat': o.vat, 'gross': o.gross, 'category': o.category, 'budget_line_id': o.budget_line_id, 'notes': o.notes, 'tax_rate': o.tax_rate, 'status': o.status, 'reconciled': o.reconciled, 'warnings': json.loads(o.warnings or '[]'), 'document_id': o.document_id, 'contractor_id': o.contractor_id, 'billing': costs_service.offer_billing_dict(o), 'current_version': o.current_version or 1, 'versions': [_version_json(v) for v in reversed(o.versions)], 'sections': [{'id': g.id, 'name': g.name, 'net': g.net, 'gross': g.gross, 'budget_line_id': g.budget_line_id, 'selected': g.selected} for g in sorted(o.sections, key=lambda x: x.sort_order)], 'positions': [{'id': p.id, 'number': p.number, 'section': p.section, 'description': p.description, 'quantity': p.quantity, 'unit': p.unit, 'unit_price': p.unit_price, 'net_amount': p.net_amount, 'optional_amount': p.optional_amount, 'optional': p.optional, 'page': p.page, 'own_work': bool(p.own_work)} for p in sorted(o.positions, key=lambda x: x.id)]}


def _analyse_pdf_offer(data, name):
    """Use the detailed parser first, falling back to local OCR and a general total recognizer.

        A parser failure never silently invents a total or prevents manual review.
        """
    empty = {'filename': name, 'family': 'Andere', 'vendor': 'Firma nicht erkannt', 'number': '', 'issued': '', 'expires': '', 'net': None, 'vat': None, 'gross': None, 'tax_rate': 0, 'positions': [], 'groups': [], 'reconciled': False, 'warnings': []}
    diagnostics=[]
    try:
        text_pages = application.pdf_to_pages(data, diagnostics=diagnostics)
        parsed = parse_offer(text_pages, name)
        content = '\n'.join(text_pages)
    except Exception as exc:
        if 'Verschlüsseltes PDF' in str(exc):
            raise ValueError(str(exc)) from exc
        parsed = dict(empty)
        parsed['warnings'] = ['PDF-Texterkennung nicht ausreichend: ' + str(exc)]
        try:
            content, mode = application.extract_text(data, name, diagnostics=diagnostics)
            if content.strip():
                parsed = parse_offer([content], name)
                parsed['warnings'].append('Analyse über ' + mode + '. Bitte den Gesamtbetrag besonders prüfen.')
        except Exception as fallback_error:
            parsed['warnings'].append('OCR nicht verfügbar: ' + str(fallback_error) + '. Werte bitte manuell eingeben.')
            content = ''
    if content.strip():
        generic = application.parse_receipt(content)
        if parsed['gross'] is None and generic.get('gross_amount'):
            parsed['gross'] = float(generic['gross_amount'])
            parsed['warnings'].append('Gesamtsumme aus allgemeiner Betragserkennung vorgeschlagen. Bitte bestätigen.')
        if parsed['net'] is None and generic.get('net_amount'):
            parsed['net'] = float(generic['net_amount'])
        if parsed['vat'] is None and generic.get('vat_amount'):
            parsed['vat'] = float(generic['vat_amount'])
        if parsed['vendor'] == 'Firma nicht erkannt' and generic.get('supplier'):
            parsed['vendor'] = generic['supplier']
        if not parsed['number'] and generic.get('invoice_number'):
            parsed['number'] = generic['invoice_number']
        if not parsed['issued'] and generic.get('document_date'):
            parsed['issued'] = generic['document_date']
    parsed['warnings']=list(dict.fromkeys(parsed['warnings']+diagnostics))
    return (parsed, content)


@app.post('/api/offers/manual')
def offers_manual():
    """Create a reviewed offer, optionally with an original PDF, without running OCR."""
    values = request.form.to_dict() if request.mimetype == 'multipart/form-data' else request.get_json(silent=True)
    if not isinstance(values, dict):
        return (jsonify(error='Bitte Angebotsdaten eingeben.'), 400)
    obj = Offer(digest=sha256(('manual:' + uuid4().hex).encode('utf-8')).hexdigest(), filename='Manuell erfasst', vendor='', number='', category='Sonstiges', status='Angebot', warnings='[]', reconciled=False)
    stored = None
    try:
        _apply_offer_fields(obj, values)
        if not obj.vendor.strip() or obj.vendor == 'Firma nicht erkannt':
            raise ValueError('Bitte einen Anbieter angeben.')
        if obj.gross is None or obj.gross <= 0:
            raise ValueError('Bitte einen positiven Bruttogesamtbetrag eingeben.')
        uploaded = request.files.get('file')
        if uploaded and uploaded.filename:
            if Path(uploaded.filename).suffix.lower() != '.pdf':
                raise ValueError('Bitte einen PDF-Anhang auswählen.')
            data = uploaded.read()
            if not data or (not data.startswith(b'%PDF-')):
                raise ValueError('PDF-Anhang muss eine gültige PDF-Datei sein.')
            try:
                from pypdf import PdfReader
                pdf = PdfReader(io.BytesIO(data))
                if pdf.is_encrypted or not pdf.pages:
                    raise ValueError()
            except Exception:
                raise ValueError('PDF-Anhang ist beschädigt, leer oder verschlüsselt.') from None
            digest = sha256(data).hexdigest()
            if db.session.scalar(select(Offer.id).where(Offer.digest == digest)):
                raise ValueError('Dieses PDF ist bereits einem Angebot zugeordnet.')
            application.DOCUMENT_ROOT.mkdir(parents=True, exist_ok=True)
            stored = uuid4().hex + '.pdf'
            (application.DOCUMENT_ROOT / stored).write_bytes(data)
            obj.digest = digest
            obj.filename = Path(uploaded.filename).name[:240]
            document = Document(original_name=obj.filename, stored_name=stored, kind='Angebot', contractor_id=obj.contractor_id, budget_line_id=obj.budget_line_id, notes='PDF-Anhang eines manuell erfassten Angebots; ohne automatische Analyse.')
            db.session.add(document)
            db.session.flush()
            obj.document_id = document.id
        db.session.add(obj)
        db.session.commit()
        return (jsonify(ok=True, id=obj.id, offer=offer_dict(obj)), 201)
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        if stored:
            (application.DOCUMENT_ROOT / stored).unlink(missing_ok=True)
        return (jsonify(error=str(exc)), 400)
    except Exception:
        db.session.rollback()
        if stored:
            (application.DOCUMENT_ROOT / stored).unlink(missing_ok=True)
        app.logger.exception('Manuelles Angebot konnte nicht gespeichert werden')
        return (jsonify(error='Angebot konnte nicht gespeichert werden; bitte erneut versuchen.'), 500)


@app.get('/api/offers')
def offers_list():
    from offer_payments import payment_totals
    offers=[offer_dict(x) for x in db.session.scalars(select(Offer).order_by(Offer.id.desc()))]
    return jsonify(offers=offers, payment_totals=payment_totals(offers), draft_versions=_version_drafts(), categories=category_names())


@app.post('/api/offers/import')
def offers_import():
    f = request.files.get('file')
    if not f or not f.filename or Path(f.filename).suffix.lower() != '.pdf':
        return (jsonify(error='Bitte eine PDF-Datei auswählen.'), 400)
    data = f.read()
    if not data.startswith(b'%PDF'):
        return (jsonify(error='Die Datei ist kein gültiges PDF.'), 400)
    digest = sha256(data).hexdigest()
    if db.session.scalar(select(Offer.id).where(Offer.digest == digest)):
        return (jsonify(error='Dieses PDF wurde bereits hochgeladen.'), 409)
    name = Path(f.filename).name[:240]
    try:
        parsed, content = application._analyse_offer_with_mode(data, name)
    except AIError as exc:
        return (jsonify(error=str(exc)), 403)
    except ValueError as exc:
        return (jsonify(error=str(exc)), 422)
    suggested = category_for(content) if content else 'Sonstiges'
    if suggested not in category_names():
        suggested = 'Sonstiges'
    application.DOCUMENT_ROOT.mkdir(parents=True, exist_ok=True)
    stored = uuid4().hex + '.pdf'
    (application.DOCUMENT_ROOT / stored).write_bytes(data)
    try:
        doc = Document(original_name=name, stored_name=stored, kind='Angebot', notes='PDF-Angebot: Analyse als Entwurf gespeichert.')
        db.session.add(doc)
        db.session.flush()
        obj = add_parsed_offer(parsed, digest, doc, category=suggested)
        doc.contractor_id = obj.contractor_id
        db.session.commit()
        return (jsonify(ok=True, id=obj.id, offer=offer_dict(obj)), 201)
    except Exception as exc:
        db.session.rollback()
        (application.DOCUMENT_ROOT / stored).unlink(missing_ok=True)
        return (jsonify(error='Angebot konnte nicht gespeichert werden: ' + str(exc)), 400)


def _offer_amount(raw, field):
    from decimal import Decimal, InvalidOperation
    if raw is None or raw == '':
        return None
    try:
        formatted = str(raw).strip()
        if ',' in formatted and '.' in formatted:
            import re
            if not re.fullmatch('\\d{1,3}(?:\\.\\d{3})+,\\d{1,2}', formatted):
                raise ValueError()
            formatted = formatted.replace('.', '').replace(',', '.')
        else:
            formatted = formatted.replace(',', '.')
        v = Decimal(formatted)
        if not v.is_finite() or v < 0 or v > Decimal('99999999.99') or (v.as_tuple().exponent < -2):
            raise ValueError()
        return float(v)
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError('Ungültiger Betrag für ' + field + ' (maximal zwei Nachkommastellen).')


def _apply_offer_fields(offer, values):
    """Shared validation for PDF corrections and manually entered offers."""
    for key, limit in [('vendor', 200), ('number', 100), ('issued', 20), ('expires', 20), ('notes', 2000)]:
        if key in values:
            value = str(values[key] or '').strip()
            if len(value) > limit:
                raise ValueError(key + ': Text ist zu lang.')
            setattr(offer, key, value)
    for key in ('gross', 'net', 'vat'):
        if key in values:
            setattr(offer, key, _offer_amount(values[key], key))
    if 'category' in values:
        category = str(values['category'] or '').strip()
        if category not in category_names():
            raise ValueError('Bitte eine vorhandene Kategorie auswählen.')
        offer.category = category
    if 'budget_line_id' in values:
        candidate = values['budget_line_id']
        if candidate in ('', None):
            offer.budget_line_id = None
        else:
            try:
                line_id = int(candidate)
            except (ValueError, TypeError):
                raise ValueError('Ungültige Kostenplanposition.')
            line = db.session.get(BudgetLine, line_id)
            if not line or not line.active or line.is_group:
                raise ValueError('Bitte eine aktive Kostenplanposition wählen.')
            offer.budget_line_id = line_id
    if 'contractor_id' in values:
        candidate = values['contractor_id']
        if candidate in ('', None):
            offer.contractor_id = None
        else:
            try:
                contractor_id = int(candidate)
            except (ValueError, TypeError):
                raise ValueError('Bitte eine Firma aus den Stammdaten auswählen.') from None
            contractor = db.session.get(Contractor, contractor_id)
            if not contractor:
                raise ValueError('Die ausgewählte Firma ist nicht mehr vorhanden.')
            offer.contractor_id = contractor.id
            offer.vendor = contractor.name
    if offer.gross and offer.net:
        offer.tax_rate = round((offer.gross / offer.net - 1) * 100, 2)


def _validated_offer_positions(raw):
    """Parse a replacement draft position list before touching any persisted rows.

        Unknown/extraneous input fields are deliberately discarded. The gross total
        of the quotation remains independent from these OCR-derived details.
        """
    from decimal import Decimal, InvalidOperation
    if not isinstance(raw, list) or len(raw) > 500:
        raise ValueError('Bitte maximal 500 Angebotspositionen als Liste senden.')
    validated = []
    for index, item in enumerate(raw, 1):
        if not isinstance(item, dict):
            raise ValueError(f'Position {index}: ungültige Eingabe.')
        output = {}
        for field, length in (('number', 30), ('section', 170), ('description', 300), ('unit', 40)):
            value = item.get(field, '')
            if not isinstance(value, str):
                raise ValueError(f'Position {index}: {field} muss Text sein.')
            value = value.strip()
            if len(value) > length or any((ord(c) < 32 for c in value)):
                raise ValueError(f'Position {index}: {field} ist ungültig oder zu lang.')
            output[field] = value
        if not output['description']:
            raise ValueError(f'Position {index}: Bitte eine Leistungsbeschreibung eingeben.')
        if not output['number']:
            output['number'] = str(index)
        optional = item.get('optional', False)
        if not isinstance(optional, bool):
            raise ValueError(f'Position {index}: optionale Leistung muss Ja oder Nein sein.')
        output['optional'] = optional
        own_work=item.get('own_work',False)
        if not isinstance(own_work,bool):
            raise ValueError(f'Position {index}: Eigenleistung muss Ja oder Nein sein.')
        output['own_work']=own_work
        for field in ('unit_price', 'net_amount', 'optional_amount'):
            output[field] = _offer_amount(item.get(field), f'Position {index}, {field}')
        qty = item.get('quantity')
        if qty in (None, ''):
            output['quantity'] = None
        else:
            try:
                formatted = str(qty).strip().replace(',', '.')
                value = Decimal(formatted)
                if not value.is_finite() or value < 0 or value > Decimal('99999999') or (value.as_tuple().exponent < -6):
                    raise ValueError()
                output['quantity'] = float(value)
            except (InvalidOperation, TypeError, ValueError):
                raise ValueError(f'Position {index}: Menge muss eine nichtnegative Zahl sein (maximal sechs Nachkommastellen).')
        page = item.get('page')
        if page in (None, ''):
            output['page'] = None
        else:
            try:
                page = int(page)
                if page < 1 or page > 9999 or str(page) != str(item.get('page')).strip():
                    raise ValueError()
                output['page'] = page
            except (TypeError, ValueError):
                raise ValueError(f'Position {index}: Seitennummer muss zwischen 1 und 9999 liegen.')
        validated.append(output)
    return validated


def _update_draft_positions(offer, rows):
    """Rebuild dependent OCR sections from reviewed data; no stale subtotals."""
    from decimal import Decimal
    offer.positions.clear()
    offer.sections.clear()
    totals = {}
    complete = True
    for pos in rows:
        offer.positions.append(OfferPosition(**pos))
        if not pos['optional']:
            if pos['net_amount'] is None:
                complete = False
            else:
                group = pos['section'] or 'Weitere Leistungen'
                totals[group] = totals.get(group, Decimal('0')) + Decimal(str(pos['net_amount']))
    multiplier = Decimal(str(offer.gross)) / Decimal(str(offer.net)) if offer.net is not None and offer.net > 0 and (offer.gross is not None) else Decimal('1')
    for index, (name, net) in enumerate(totals.items()):
        offer.sections.append(OfferSection(name=name, net=float(net), gross=float(round(net * multiplier, 2)), sort_order=index, selected=False))
    total = sum(totals.values(), Decimal('0'))
    offer.reconciled = bool(rows and complete and (offer.net is not None) and (abs(total - Decimal(str(offer.net))) <= Decimal('0.02')))


def positions_token(offer):
    from hashlib import sha256
    fields=_POSITION_VERSION_FIELDS
    payload=[offer.current_version,offer.net,offer.vat,offer.gross,offer.status,
        [{**{key:getattr(p,key) for key in fields},'id':p.id} for p in sorted(offer.positions,key=lambda p:p.id or 0)]]
    return sha256(json.dumps(payload,sort_keys=True,default=str).encode()).hexdigest()

@app.put('/api/offers/<int:offer_id>/positions')
def offer_positions_update(offer_id):
    from decimal import Decimal,InvalidOperation,ROUND_HALF_UP
    from project_lifecycle import sqlite_write_lock
    sqlite_write_lock(db.session.connection());db.session.expire_all()
    offer=db.session.scalar(select(Offer).where(Offer.id==offer_id).with_for_update())
    if not offer:return jsonify(error='Angebot nicht gefunden.'),404
    values=request.get_json(silent=True)
    if not isinstance(values,dict):return jsonify(error='Ungültige Positionsdaten.'),400
    if values.get('positions_token')!=positions_token(offer):return jsonify(error='Die Positionen wurden inzwischen geändert. Bitte den Dialog neu öffnen; deine Eingaben bleiben erhalten.'),409
    try:
        raw=values.get('positions');rows=_validated_offer_positions(raw)
        if not rows or not any(not row['optional'] for row in rows):raise ValueError('Mindestens eine nicht optionale Position muss erhalten bleiben.')
        current={p.id:p for p in offer.positions};seen=set()
        for item in raw:
            ident=item.get('id')
            if ident is not None:
                if type(ident)is not int or ident not in current or ident in seen:raise ValueError('Ungültige oder doppelte Positionszuordnung.')
                seen.add(ident)
        removed=set(current)-seen
        for link in db.session.scalars(select(features.FundingPlanOffer).where(features.FundingPlanOffer.offer_id==offer.id)):
            if removed & set(json.loads(link.position_ids)):
                raise ValueError('Eine entfernte Position wird in einer Förderplanung verwendet. Bitte dort zuerst die Auswahl anpassen.')
        included=[row for row in rows if not row['optional']]
        if any(row['net_amount'] is None for row in included):raise ValueError('Bitte für jede nicht optionale Position einen Nettobetrag eingeben.')
        net=sum((Decimal(str(row['net_amount'])) for row in included),Decimal(0)).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
        if values.get('tax_rate')=='manual':
            parsed=_offer_amount(values.get('vat'),'Umsatzsteuer')
            if parsed is None:raise ValueError('Bitte den Umsatzsteuerbetrag eingeben.')
            vat=Decimal(str(parsed));rate=float(vat/net*100) if net else 0
        else:
            try:rate=Decimal(str(values.get('tax_rate')))
            except InvalidOperation:raise ValueError('Ungültiger Umsatzsteuersatz.')
            if not rate.is_finite() or not 0<=rate<=100:raise ValueError('Ungültiger Umsatzsteuersatz.')
            vat=(net*rate/100).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
        gross=net+vat
        if gross>Decimal('99999999.99'):raise ValueError('Angebotsbetrag ist zu groß.')
        groups={}
        for item,row in zip(raw,rows):
            position=current.get(item.get('id'))
            if position is None:
                position=OfferPosition();offer.positions.append(position)
            for key,value in row.items():setattr(position,key,value)
            if not row['optional']:
                group=row['section'] or 'Weitere Leistungen'
                groups[group]=groups.get(group,Decimal(0))+Decimal(str(row['net_amount']))
        for ident in removed:offer.positions.remove(current[ident])
        for section in offer.sections:
            section.net=float(groups.pop(section.name,Decimal(0)))
            section.gross=float((Decimal(str(section.net))*(gross/net if net else 1)).quantize(Decimal('.01'),rounding=ROUND_HALF_UP))
        for index,(name,amount) in enumerate(groups.items(),len(offer.sections)):
            offer.sections.append(OfferSection(name=name,net=float(amount),gross=float((amount*(gross/net if net else 1)).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)),sort_order=index,selected=False))
        offer.net=float(net);offer.vat=float(vat);offer.gross=float(gross);offer.tax_rate=float(rate);offer.reconciled=True
        db.session.flush()
        if offer.status in ('Angenommen','Beauftragt'):_sync_offer_costs(offer)
        _sync_current_version(offer);db.session.commit()
        return jsonify(ok=True,offer=offer_dict(offer))
    except (ValueError,TypeError,InvalidOperation) as exc:
        db.session.rollback();return jsonify(error=str(exc)),400

def _apply_editor_totals(offer, values):
    """Correct totals atomically while preserving detailed position references."""
    from decimal import Decimal, ROUND_HALF_UP
    amounts = {key: _offer_amount(values.get(key), key) for key in ('gross', 'net', 'vat')}
    if all(amounts[key] == getattr(offer, key) for key in amounts):
        if amounts['net'] == amounts['gross'] == amounts['vat'] == 0 and str(values.get('amount_tax_rate')) in ('19','7','0'):
            offer.tax_rate = float(values['amount_tax_rate'])
        return
    if any(value is None for value in amounts.values()):
        raise ValueError('Bitte Brutto, Netto und Umsatzsteuer vollständig eingeben.')
    gross, net, vat = (Decimal(str(amounts[key])) for key in ('gross', 'net', 'vat'))
    if gross != net + vat:
        raise ValueError('Brutto muss Netto plus Umsatzsteuer entsprechen.')
    selected = str(values.get('amount_tax_rate'))
    if selected not in ('19', '7', '0', 'manual'):
        raise ValueError('Bitte einen gültigen Umsatzsteuersatz auswählen.')
    if selected != 'manual':
        expected = (net * Decimal(selected) / 100).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)
        if abs(vat - expected) > Decimal('.01') or (selected == '0' and vat != 0):
            raise ValueError('Die Beträge passen nicht zum ausgewählten Umsatzsteuersatz.')
    included = [p for p in offer.positions if not p.optional]
    simple = len(included) == 1 and Decimal(str(included[0].quantity or 1)) == 1
    if not simple:
        # OCR line items can be incomplete. Correcting a document total must
        # never rescale its original prices, quantities or linked position IDs.
        position_net = sum((Decimal(str(p.net_amount)) for p in included if p.net_amount is not None), Decimal(0))
        offer.reconciled = bool(included) and all(p.net_amount is not None for p in included) and position_net == net
        offer.tax_rate = float(selected) if selected != 'manual' else float(vat / net * 100) if net else 0
        values.update(amounts)
        return
    if net != Decimal(str(offer.net if offer.net is not None else -1)):
        included[0].net_amount = float(net)
        included[0].unit_price = float(net)
    position_net = sum((Decimal(str(p.net_amount)) for p in included if p.net_amount is not None), Decimal(0))
    if not included or any(p.net_amount is None for p in included) or position_net != net:
        raise ValueError('Bitte die Nettobeträge der Einzelpositionen zuerst prüfen.')
    groups = {}
    for p in included:
        name = p.section or 'Weitere Leistungen'
        groups[name] = groups.get(name, Decimal(0)) + Decimal(str(p.net_amount))
    for section in offer.sections:
        section.net = float(groups.pop(section.name, Decimal(0)))
        section.gross = float((Decimal(str(section.net)) * gross / net).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)) if net else 0
    for index, (name, amount) in enumerate(groups.items(), len(offer.sections)):
        offer.sections.append(OfferSection(name=name, net=float(amount), gross=float((amount * gross / net).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)) if net else 0, sort_order=index, selected=False))
    values.update(amounts)
    offer.tax_rate = float(selected) if selected != 'manual' else float(vat / net * 100) if net else 0
    offer.reconciled = True

@app.patch('/api/offers/<int:offer_id>/draft')
def offer_draft_update(offer_id):
    from project_lifecycle import sqlite_write_lock
    sqlite_write_lock(db.session.connection());db.session.expire_all()
    offer = db.session.scalar(select(Offer).where(Offer.id == offer_id).with_for_update())
    if not offer:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    if offer.status not in ('Entwurf', 'Angebot', 'Abgelehnt', 'Angenommen', 'Beauftragt'):
        return (jsonify(error='Dieses Angebot kann nicht bearbeitet werden.'), 409)
    values = request.get_json(silent=True) or {}
    if not isinstance(values, dict):
        return (jsonify(error='Bitte gültige Angebotsdaten senden.'), 400)
    if 'positions' in values and offer.status != 'Entwurf':
        return (jsonify(error='Positionen bestehender Angebote bitte über den Positionsdialog bearbeiten.'), 409)
    if 'amounts_token' in values and values['amounts_token'] != positions_token(offer):
        return jsonify(error='Die Positionen wurden inzwischen geändert. Bitte den aktuellen Stand laden; deine Eingaben bleiben erhalten.'),409
    try:
        positions = _validated_offer_positions(values['positions']) if 'positions' in values else None
        if 'amounts_token' in values:
            if positions is not None:raise ValueError('Positionen und Gesamtsumme bitte getrennt bearbeiten.')
            _apply_editor_totals(offer, values)
        elif offer.status != 'Entwurf' and any(key in values and _offer_amount(values[key],key) != getattr(offer,key) for key in ('gross','net','vat')):
            return jsonify(error='Angebotsbeträge bitte über Positionen bearbeiten.'),409
        own_ids = values.get('own_work_position_ids')
        if 'own_work_position_ids' in values:
            if positions is not None or not isinstance(own_ids, list) or any(type(ident) is not int for ident in own_ids) or not set(own_ids) <= {p.id for p in offer.positions}:
                raise ValueError('Bitte nur aktuelle Positionen dieses Angebots als Eigenleistung auswählen.')
            for position in offer.positions:
                position.own_work = position.id in own_ids
        _apply_offer_fields(offer, values)
        if positions is not None:
            _update_draft_positions(offer, positions)
        if offer.status in ('Angenommen', 'Beauftragt'):
            _sync_offer_costs(offer)
        _sync_current_version(offer)
        db.session.commit()
        return jsonify(ok=True, offer=offer_dict(offer))
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.post('/api/offers/<int:offer_id>/accept')
def offer_accept_with_confirmation(offer_id):
    """Accept a reviewed quote in one transaction and optionally attach its order confirmation.

        The original offer and its version snapshots never get overwritten.
        If there is no confirmation PDF, the quote is accepted exactly 1:1.
        """
    offer = db.session.get(Offer, offer_id)
    if not offer:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    if offer.status != 'Angebot' or _order_acceptance(offer):
        return (jsonify(error='Nur ein offenes, geprüftes Angebot kann einmalig angenommen werden.'), 409)
    if any((v.state == 'draft' for v in offer.versions)):
        return (jsonify(error='Bitte offene Angebotsversionen erst prüfen.'), 409)
    if not offer.vendor.strip() or offer.vendor == 'Firma nicht erkannt' or (not offer.gross) or (not math.isfinite(offer.gross)) or (offer.gross <= 0):
        return (jsonify(error='Firma und positive Angebotssumme müssen vor der Annahme geprüft sein.'), 409)
    if request.form.get('confirm') != 'true':
        return (jsonify(error='Die verbindliche Angebotsannahme ausdrücklich bestätigen.'), 400)
    mode = request.form.get('mode')
    uploaded = request.files.get('confirmation')
    if mode not in ('offer', 'confirmation'):
        return (jsonify(error='Bitte Angebot übernehmen oder Auftragsbestätigung auswählen.'), 400)
    if mode == 'offer' and uploaded and uploaded.filename:
        return (jsonify(error='Datei nur bei Auftragsbestätigung erlaubt.'), 400)
    data = None
    filename = None
    if mode == 'confirmation':
        if not uploaded or not uploaded.filename or Path(uploaded.filename).suffix.lower() != '.pdf':
            return (jsonify(error='Bitte die Auftragsbestätigung als PDF hochladen.'), 400)
        data = uploaded.read()
        if not data or (not data.startswith(b'%PDF-')):
            return (jsonify(error='Die Auftragsbestätigung muss ein gültiges PDF sein.'), 400)
        try:
            from pypdf import PdfReader
            pdf = PdfReader(io.BytesIO(data))
            if pdf.is_encrypted or not pdf.pages:
                return (jsonify(error='Die Auftragsbestätigung ist verschlüsselt oder leer.'), 400)
        except Exception:
            return (jsonify(error='Das PDF ist beschädigt oder nicht lesbar.'), 400)
        filename = Path(uploaded.filename).name[:240]
        if 'agreed_gross' not in request.form or not request.form['agreed_gross'].strip():
            return (jsonify(error='Bitte den endgültigen Auftragswert prüfen und eintragen.'), 400)
        try:
            amount = _offer_amount(request.form['agreed_gross'], 'Auftragswert')
        except ValueError as exc:
            return (jsonify(error=str(exc)), 400)
    else:
        amount = float(offer.gross)
        if request.form.get('agreed_gross') not in (None, ''):
            try:
                requested = _offer_amount(request.form['agreed_gross'], 'Auftragswert')
            except ValueError as exc:
                return (jsonify(error=str(exc)), 400)
            if abs(requested - amount) > 0.001:
                return (jsonify(error='Ohne Auftragsbestätigung muss die Angebotssumme 1:1 übernommen werden.'), 409)
    if not amount or amount <= 0 or (not math.isfinite(amount)):
        return (jsonify(error='Der bestätigte Auftragswert muss größer als 0 € sein.'), 400)
    stored = None
    try:
        if data is not None:
            application.DOCUMENT_ROOT.mkdir(parents=True, exist_ok=True)
            stored = uuid4().hex + '.pdf'
            (application.DOCUMENT_ROOT / stored).write_bytes(data)
            doc = Document(original_name=filename, stored_name=stored, kind='Auftragsbestätigung', notes='Auftragsbestätigung zu Angebot #' + str(offer.id) + '; verbindlicher Auftragswert', contractor_id=offer.contractor_id, budget_line_id=offer.budget_line_id)
            db.session.add(doc)
            db.session.flush()
            doc_id = doc.id
        else:
            doc_id = None
        db.session.add(OrderAcceptance(offer_id=offer.id, mode=mode, confirmation_document_id=doc_id, quoted_gross=offer.gross, agreed_gross=amount))
        db.session.flush()
        offer.status = 'Angenommen'
        offer.deletion_locked = True
        if offer.contractor_id is None:
            company = db.session.scalar(select(Contractor).where(db.func.lower(Contractor.name) == offer.vendor.lower()).limit(1))
            if company is None:
                company = Contractor(name=offer.vendor, trade=offer.category or 'Sonstiges', notes='Aus angenommenem Angebot angelegt.')
                db.session.add(company)
                db.session.flush()
            offer.contractor_id = company.id
        if doc_id is not None:
            doc.contractor_id = offer.contractor_id
        _sync_offer_costs(offer)
        _sync_current_version(offer)
        db.session.commit()
        return (jsonify(ok=True, offer=offer_dict(offer)), 201)
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        if stored:
            (application.DOCUMENT_ROOT / stored).unlink(missing_ok=True)
        return (jsonify(error=str(exc)), 409)
    except Exception:
        db.session.rollback()
        if stored:
            (application.DOCUMENT_ROOT / stored).unlink(missing_ok=True)
        app.logger.exception('Auftragsannahme fehlgeschlagen')
        return (jsonify(error='Auftragsannahme fehlgeschlagen; keine Kosten übernommen.'), 500)


@app.patch('/api/offers/<int:offer_id>')
def offer_update(offer_id):
    offer = db.session.get(Offer, offer_id)
    if not offer:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    target = (request.get_json(silent=True) or {}).get('status')
    if target not in ('Angebot', 'Angenommen', 'Abgelehnt'):
        return (jsonify(error='Erlaubt sind In Liste übernehmen, Annehmen und Ablehnen.'), 400)
    if offer.status == 'Entwurf' and target != 'Angebot':
        return (jsonify(error='Entwurf erst prüfen und in die Angebotsliste übernehmen.'), 409)
    if _order_acceptance(offer) and target != 'Angenommen':
        return (jsonify(error='Fixierter Auftrag: Rücknahme nur über einen geprüften gesonderten Korrekturprozess möglich.'), 409)
    if offer.status in ('Angenommen', 'Beauftragt') and target == 'Angenommen':
        return jsonify(ok=True, offer=offer_dict(offer))
    if target == 'Angebot' and (not offer.vendor.strip() or offer.vendor == 'Firma nicht erkannt' or offer.gross is None or (not math.isfinite(offer.gross)) or (offer.gross <= 0)):
        return (jsonify(error='Vor Übernahme Firma und positive Bruttogesamtsumme prüfen.'), 409)
    if target == 'Angenommen' and (offer.status not in ('Angebot', 'Angenommen', 'Beauftragt') or offer.gross is None or offer.gross <= 0):
        return (jsonify(error='Nur ein geprüftes, gelistetes Angebot mit Betrag kann angenommen werden.'), 409)
    try:
        if offer.status != target and (not (offer.status == 'Entwurf' and target == 'Angebot')):
            offer.deletion_locked = True
        offer.status = target
        if target not in ('Angenommen','Beauftragt'):offer.payment_completed=False
        if target == 'Angenommen' and offer.contractor_id is None and offer.vendor.strip() and (offer.vendor != 'Firma nicht erkannt'):
            company = db.session.scalar(select(Contractor).where(db.func.lower(Contractor.name) == offer.vendor.lower()).limit(1))
            if company is None:
                company = Contractor(name=offer.vendor, trade=offer.category or 'Sonstiges', notes='Aus angenommenem Angebot angelegt.')
                db.session.add(company)
                db.session.flush()
            offer.contractor_id = company.id
        _sync_offer_costs(offer)
        _sync_current_version(offer)
        db.session.commit()
        return jsonify(ok=True, offer=offer_dict(offer))
    except ValueError as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 409)


@app.get('/api/documents/<int:doc_id>/preview')
def offer_document_preview(doc_id):
    item = db.session.get(Document, doc_id)
    if not item:
        return (jsonify(error='Dokument nicht gefunden.'), 404)
    path = application.DOCUMENT_ROOT / item.stored_name
    if not path.is_file():
        return (jsonify(error='Originaldatei fehlt.'), 404)
    mime={'.pdf':'application/pdf','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.txt':'text/plain'}.get(path.suffix.lower())
    if not mime:
        return (jsonify(error='Eine Vorschau ist für PDF, Bilder und Textdateien möglich.'), 415)
    response = send_file(path, as_attachment=False, mimetype=mime, download_name=item.original_name)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@app.patch('/api/offer-sections/<int:section_id>')
def offer_section_update(section_id):
    return (jsonify(error='Leistungsgruppen werden nur angezeigt. Kosten werden ausschließlich über die Angebotsannahme übertragen.'), 409)


@app.patch('/api/offer-costs/<int:item_id>')
def offer_cost_payment(item_id):
    obj = db.session.get(CostItem, item_id)
    if not obj or not obj.offer_id:
        return (jsonify(error='Importierte Kostenposition nicht gefunden.'), 404)
    data = request.get_json(force=True) or {}
    try:
        if 'paid' in data:
            paid = float(data['paid'] or 0)
            if not math.isfinite(paid) or paid < 0:
                raise ValueError('Zahlungsbetrag muss nicht-negativ sein.')
            if paid > 0 and db.session.scalar(select(Receipt.id).where(Receipt.cost_item_id == obj.id, Receipt.status == 'Gebucht').limit(1)):
                raise ValueError('Zu diesem Auftrag liegen bereits gebuchte Belege vor. Zahlung bitte dort erfassen.')
            obj.paid = paid
        if 'notes' in data:
            obj.notes = str(data['notes'] or '')[:2000]
        db.session.commit()
        return jsonify(ok=True)
    except (ValueError, TypeError) as exc:
        db.session.rollback()
        return (jsonify(error=str(exc)), 400)


@app.delete('/api/offers/<int:offer_id>')
def offer_delete(offer_id):
    offer = db.session.get(Offer, offer_id)
    if not offer:
        return (jsonify(error='Angebot nicht gefunden.'), 404)
    reason = _offer_deletion_reason(offer)
    if reason:
        return (jsonify(error=reason), 409)
    linked = db.session.scalars(select(CostItem).where(CostItem.offer_id == offer_id)).all()
    documents = db.session.scalars(select(Document).where(Document.id.in_(_offer_document_ids(offer)))).all()
    moved = []
    quarantine = None
    try:
        paths = [application.DOCUMENT_ROOT / doc.stored_name for doc in documents if (application.DOCUMENT_ROOT / doc.stored_name).is_file()]
        if paths:
            quarantine = tempfile.TemporaryDirectory(prefix='.offer-delete-', dir=application.DOCUMENT_ROOT)
            for path in paths:
                destination = Path(quarantine.name) / path.name
                path.replace(destination)
                moved.append((path, destination))
        for item in linked:
            db.session.delete(item)
        db.session.flush()
        for doc in documents:
            if doc.offer_id==offer.id:doc.offer_id=None
        db.session.flush()
        db.session.delete(offer)
        db.session.flush()
        for doc in documents:
            db.session.delete(doc)
        for job in db.session.scalars(select(ImportJob).where(ImportJob.kind.in_(['offers', 'versions']), ImportJob.result_id == offer_id)):
            job.result_id = None
            job.status = 'Übernommen'
            job.stage = 'Angebot gelöscht'
        db.session.commit()
    except Exception:
        db.session.rollback()
        for path, destination in moved:
            if destination.exists():
                destination.replace(path)
        return (jsonify(error='Angebot konnte nicht entfernt werden. Daten und Originale bleiben erhalten.'), 409)
    finally:
        if quarantine:
            quarantine.cleanup()
    return jsonify(ok=True)


def _offer_document_ids(offer):
    return {identifier for identifier in [offer.document_id, *[v.document_id for v in offer.versions], *db.session.scalars(select(Document.id).where(Document.offer_id==offer.id))] if identifier is not None}


def _offer_deletion_reason(offer):
    if offer.deletion_locked or offer.status not in ('Entwurf', 'Angebot') or _order_acceptance(offer):
        return 'Dieses Angebot wurde bereits angenommen, abgelehnt oder anderweitig entschieden und bleibt als Nachweis erhalten.'
    linked = db.session.scalars(select(CostItem).where(CostItem.offer_id == offer.id)).all()
    if any((x.committed or x.selected or x.state in ('Beauftragt', 'Abgelehnt') or _offer_has_dependencies(x) for x in linked)):
        return 'Rechnungen, Aufträge, Zahlungen oder weitere Belege sind mit diesem Angebot verknüpft.'
    if db.session.scalar(select(features.FundingPlanOffer.funding_id).where(features.FundingPlanOffer.offer_id == offer.id).limit(1)):
        return 'Das Angebot ist Teil einer Förderplanung. Zuerst die Zuordnung in Energetische Planung entfernen.'
    if db.session.scalar(select(features.FundingDetail.funding_id).where(features.FundingDetail.offer_id == offer.id).limit(1)):
        return 'Eine Förderung ist mit diesem Angebot verknüpft. Zuerst die Zuordnung in Energetische Planung entfernen.'
    documents = _offer_document_ids(offer)
    if documents and (db.session.scalar(select(Offer.id).where(Offer.document_id.in_(documents), Offer.id != offer.id).limit(1)) or db.session.scalar(select(OfferVersion.id).where(OfferVersion.document_id.in_(documents), OfferVersion.offer_id != offer.id).limit(1)) or db.session.scalar(select(features.CostPlanImport.id).where(features.CostPlanImport.document_id.in_(documents)).limit(1)) or db.session.scalar(select(OrderAcceptance.id).where(OrderAcceptance.confirmation_document_id.in_(documents)).limit(1))):
        return 'Ein Originaldokument wird noch an anderer Stelle verwendet und kann nicht vollständig gelöscht werden.'
    return ''


@app.patch('/api/offers/<int:offer_id>/diy')
def offer_diy_update(offer_id):
    offer=db.session.get(Offer,offer_id)
    if not offer:return jsonify(error='Angebot nicht gefunden.'),404
    data=request.get_json(silent=True)
    ids=data.get('position_ids') if isinstance(data,dict) else None
    if not isinstance(ids,list) or any(type(ident) is not int for ident in ids) or not set(ids)<=set(p.id for p in offer.positions):
        return jsonify(error='Bitte nur Positionen dieses Angebots auswählen.'),400
    for position in offer.positions:position.own_work=position.id in ids
    _sync_current_version(offer)
    db.session.commit()
    return jsonify(ok=True,offer=offer_dict(offer))

@app.post('/api/offers/<int:offer_id>/attachments')
def offer_attachment_upload(offer_id):
    offer=db.session.get(Offer,offer_id)
    if not offer:return jsonify(error='Angebot nicht gefunden.'),404
    upload=request.files.get('file')
    if not upload or not upload.filename:return jsonify(error='Bitte eine Datei auswählen.'),400
    from pypdf.errors import PdfReadError
    raw=upload.read()
    try:
        name,extension,_,_=inspect_upload(upload.filename,raw)
    except (ValueError,OSError,PdfReadError) as error:
        return jsonify(error=str(error)),400
    application.DOCUMENT_ROOT.mkdir(parents=True,exist_ok=True)
    checksum=sha256(raw).digest()
    for existing in db.session.scalars(select(Document).where(Document.offer_id==offer.id,Document.original_name==name)):
        original=application.DOCUMENT_ROOT/existing.stored_name
        if original.is_file() and original.stat().st_size==len(raw):
            digest=sha256()
            with original.open('rb') as source:
                for block in iter(lambda:source.read(1024*1024),b''):digest.update(block)
            if digest.digest()==checksum:return jsonify(ok=True,offer=offer_dict(offer))
    path=application.DOCUMENT_ROOT/(uuid4().hex+extension)
    try:
        path.write_bytes(raw)
        doc=Document(original_name=name,stored_name=path.name,kind='Angebotsanhang',offer_id=offer.id,contractor_id=offer.contractor_id)
        db.session.add(doc);db.session.commit()
        return jsonify(ok=True,offer=offer_dict(offer)),201
    except Exception:
        db.session.rollback();path.unlink(missing_ok=True)
        raise

@app.delete('/api/offers/<int:offer_id>/attachments/<int:document_id>')
def offer_attachment_delete(offer_id,document_id):
    offer=db.session.get(Offer,offer_id)
    doc=db.session.get(Document,document_id)
    if not offer or not doc or doc.offer_id!=offer.id or doc.kind!='Angebotsanhang':
        return jsonify(error='Anhang nicht gefunden.'),404
    path=application.DOCUMENT_ROOT/doc.stored_name
    with tempfile.TemporaryDirectory(prefix='.attachment-delete-',dir=application.DOCUMENT_ROOT) as trash:
        moved=Path(trash)/path.name
        if path.exists():path.replace(moved)
        try:
            db.session.delete(doc);db.session.commit()
        except Exception:
            db.session.rollback()
            if moved.exists():moved.replace(path)
            raise
    return jsonify(ok=True,offer=offer_dict(offer))

import offer_position_imports  # noqa: E402,F401

import offer_payments  # noqa: E402,F401
