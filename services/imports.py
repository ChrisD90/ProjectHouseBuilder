"""Imports services. Dependencies are imported explicitly.

Routes register when features.py imports this module; other modules import its
functions explicitly. No imports of app.py are required.
"""
import application
import io
import json
import time
from application import _ALLOWED_IMPORTS, _MAX_IMPORT_COUNT, app
from chatgpt_local import AIError, _background_hooks as ai_background_hooks
from database import db
from datetime import datetime
from domain_models import Funding, ImportJob, Offer, OfferVersion, Project, ProjectDocument, ProjectDocumentVersion, Receipt
from flask import jsonify, request
from multi_projects import all_projects, project_context
from pathlib import Path
from queue import Empty
from sqlalchemy import select
from uuid import uuid4
from services import documents as documents_service
from services import offers as offers_service
from services import planning as planning_service
from services import receipts as receipts_service
import features


def _import_json(job):
    return {'project_id': job.project_id, 'id': job.id, 'batch_id': job.batch_id, 'kind': job.kind, 'filename': job.filename, 'analysis_mode': job.analysis_mode, 'status': job.status, 'stage': job.stage, 'error': job.error, 'result_id': job.result_id, 'created_at': job.created_at.isoformat() if job.created_at else '', 'updated_at': job.updated_at.isoformat() if job.updated_at else '', 'finished_at': job.finished_at.isoformat() if job.finished_at else ''}


def _mark_import_reviewed(kind, result_id):
    """Retain audited job history, remove reviewed items from active queue."""
    for job in db.session.scalars(select(ImportJob).where(ImportJob.kind == kind, ImportJob.result_id == result_id, ImportJob.status == 'Fertig')):
        if kind=='documents':
            number=json.loads(job.extra_json or '{}').get('version_number')
            if number and db.session.scalar(select(ProjectDocumentVersion).where(ProjectDocumentVersion.document_id==result_id,ProjectDocumentVersion.version==number,ProjectDocumentVersion.state=='draft')):
                continue
        job.status = 'Übernommen'
        job.stage = 'Fachlich geprüft und übernommen'
        job.updated_at = datetime.utcnow()


def _forget_import_job(job):
    job.result_id = None
    job.status = 'Ausgeblendet'
    job.stage = 'Importiertes Dokument oder Entwurf wurde gelöscht'
    job.updated_at = datetime.utcnow()

def _forget_import_result(kind, result_id):
    """Unlink deleted results atomically with deletion, retaining import history."""
    for job in db.session.scalars(select(ImportJob).where(
            ImportJob.kind == kind, ImportJob.result_id == result_id,
            ImportJob.status.notin_(['Wartend', 'Läuft']))):
        _forget_import_job(job)


def _sync_import_reviews():
    """Detect final business decisions even if they were made elsewhere."""
    for job in db.session.scalars(select(ImportJob).where(ImportJob.status == 'Fertig')).all():
        if job.result_id is None:
            _forget_import_job(job)
            continue
        missing = False
        if job.kind == 'offers':
            offer = db.session.get(Offer, job.result_id)
            missing = offer is None
            reviewed = offer is not None and offer.status != 'Entwurf'
        elif job.kind == 'receipts':
            receipt = db.session.get(Receipt, job.result_id)
            missing = receipt is None
            reviewed = receipt is not None and receipt.status == 'Gebucht'
        elif job.kind == 'versions':
            meta = json.loads(job.extra_json or '{}')
            number = meta.get('version_number')
            version = db.session.scalar(select(OfferVersion).where(OfferVersion.offer_id == job.result_id, OfferVersion.version_number == number)) if number else None
            missing = db.session.get(Offer, job.result_id) is None or bool(number and version is None)
            reviewed = version is not None and version.state != 'draft'
        elif job.kind == 'documents':
            missing = db.session.get(ProjectDocument, job.result_id) is None
            number=json.loads(job.extra_json or '{}').get('version_number')
            version=db.session.scalar(select(ProjectDocumentVersion).where(ProjectDocumentVersion.document_id==job.result_id,ProjectDocumentVersion.version==number)) if number else None
            reviewed = bool(number and (version is None or version.state!='draft'))
        elif job.kind == 'loans':
            meta = json.loads(job.extra_json or '{}')
            missing = bool(meta.get('loan_id') and db.session.get(features.Loan, meta['loan_id']) is None)
            reviewed = bool(meta.get('saved'))
        else:
            reviewed = False
        if job.kind == 'costplans':
            plan = db.session.get(features.CostPlanImport, job.result_id)
            missing = plan is None
            reviewed = plan is not None and plan.status == 'Übernommen'
        if missing:
            _forget_import_job(job)
        elif reviewed:
            job.status = 'Übernommen'
            job.stage = 'Fachlich geprüft und übernommen'
            job.updated_at = datetime.utcnow()
    db.session.commit()


def _import_result(job):
    if job.result_id is None:
        return None
    if job.kind == 'documents':
        meta = json.loads(job.extra_json or '{}')
        if meta.get('version_number'):
            return '/projektunterlagen?document_id='+str(job.result_id)+'&document_version='+str(meta['version_number'])
        if meta.get('review_context') == 'funding':
            result = '/energieplanung?funding_document=' + str(job.result_id)
            if meta.get('funding_id'):
                result += '&document_funding_id=' + str(meta['funding_id'])
            return result
    if job.kind=='ai_actions':return '/projektwerkstatt?ai_result='+str(job.id)
    prefix = {'costplans': '/kosten?cost_plan_import=', 'offers': '/angebote?offer_draft=', 'versions': '/angebote?offer_draft=', 'receipts': '/belege?receipt_id=', 'documents': '/dokumente?document_id=', 'loans': '/finanzierung?loan_scan=', 'schedules': '/?schedule_job='}[job.kind]
    return prefix + str(job.result_id)


@app.get('/api/import-jobs/<int:job_id>/loan-review')
def loan_import_review(job_id):
    job = db.session.get(ImportJob, job_id)
    if not job or job.kind != 'loans':
        return (jsonify(error='Kreditanalyse nicht gefunden.'), 404)
    if job.status not in ('Fertig', 'Übernommen', 'Ausgeblendet') or not job.result_id:
        return (jsonify(error='Die Kreditanalyse ist noch nicht erfolgreich abgeschlossen.'), 409)
    meta = json.loads(job.extra_json or '{}')
    if meta.get('loan_id') and db.session.get(features.Loan, meta['loan_id']) is None:
        return (jsonify(error='Der zugehörige Kredit wurde gelöscht. Vorschläge können nicht mehr darauf angewendet werden.'), 409)
    return jsonify(**meta.get('analysis', {}), loan_id=meta.get('loan_id'), values=meta.get('values', {}), overwrite=meta.get('overwrite', False), reviewed=meta.get('saved', False))


def _finish_loan_scan(job_id, loan_id):
    try:
        job = db.session.get(ImportJob, int(job_id))
    except (ValueError, TypeError):
        raise ValueError('Ungültige Kreditanalyse.') from None
    if not job or job.kind != 'loans' or job.status not in ('Fertig', 'Ausgeblendet'):
        raise ValueError('Die Kreditanalyse ist nicht zur Übernahme verfügbar.')
    target = json.loads(job.extra_json or '{}').get('loan_id')
    if target and target != loan_id:
        raise ValueError('Die Kreditanalyse gehört zu einem anderen Kredit.')
    job.status = 'Übernommen'
    job.stage = 'Vertragsdaten geprüft und gespeichert'
    job.updated_at = datetime.utcnow()
    meta = json.loads(job.extra_json or '{}')
    meta.update(loan_id=loan_id, saved=True)
    job.extra_json = json.dumps(meta, ensure_ascii=False)


def _run_import_job(job_id):
    with app.app_context():
        with all_projects():
            job = db.session.get(ImportJob, job_id)
        if job is None:
            return
        with project_context(job.project_id):
            return _run_project_import_job(job_id)


def _run_project_import_job(job_id):
    with app.app_context():
        job = db.session.get(ImportJob, job_id)
        if not job or job.status != 'Wartend':
            return
        from job_leases import claim, Heartbeat
        token = claim(db, ImportJob, job_id)
        if not token:
            return
        heartbeat = Heartbeat(app, db, ImportJob, job_id, job.project_id, token)
        db.session.info['phb_import_lease']=(job_id,job.project_id,token)
        job = db.session.get(ImportJob, job_id)
        job.status = 'Läuft'
        job.stage = 'Beleg wird ohne Analyse abgelegt …' if job.analysis_mode == 'none' else 'ChatGPT analysiert die Datei …' if job.analysis_mode == 'ai' else 'Datei wird lokal eingelesen …'
        job.updated_at = datetime.utcnow()
        db.session.commit()
        filename = job.filename
        job_type = job.kind
        mode = job.analysis_mode
        ai_model = job.model
        meta = json.loads(job.extra_json or '{}')
        source = application.IMPORT_QUEUE_ROOT / job.stored_name
        try:

            def update_stage(message):
                item = db.session.get(ImportJob, job_id)
                if item:
                    item.stage = message[:250]
                    item.updated_at = datetime.utcnow()
                    db.session.commit()
            ai_background_hooks.progress = update_stage
            if job_type=='ai_actions':
                allowed={'glossary_explain':'/api/companion/glossary/explain','self_work_consult':'/api/self-work/ai/consult','self_work_plan':'/api/self-work/ai/plan'}
                if meta.get('action')=='funding_check' and type(meta.get('target'))is int and db.session.get(features.FundingPlan,meta['target']) is not None:allowed['funding_check']='/api/funding/plans/'+str(meta['target'])+'/check'
                if meta.get('endpoint')!=allowed.get(meta.get('action')) or not isinstance(meta.get('payload'),dict) or meta['payload'].get('consent')is not True:raise ValueError('Gespeicherter KI-Auftrag ist ungültig oder gehört nicht zu diesem Projekt.')
                update_stage('ChatGPT bearbeitet den gespeicherten Auftrag …')
                endpoint=meta['endpoint'];payload={**meta['payload'],'model':ai_model}
                with app.test_request_context(endpoint,method='POST',json=payload,
                        headers={'X-PHB-AI':'1','X-PHB-Project':str(job.project_id)},environ_base={'REMOTE_ADDR':'127.0.0.1'}):
                    name,args=app.url_map.bind('localhost').match(endpoint,method='POST')
                    result=app.view_functions[name](**args)
                    response,status=(result[0],result[1]) if isinstance(result,tuple) else (result,200)
                    answer=response.get_json() or {}
                if status>=400:raise ValueError(answer.get('error','KI-Auftrag fehlgeschlagen.'))
                job=db.session.get(ImportJob,job_id)
                meta['result']=answer;job.extra_json=json.dumps(meta,ensure_ascii=False)
                job.result_id=job.id;job.status='Fertig';job.stage='Ergebnis gespeichert – bitte prüfen'
                job.error='';job.finished_at=datetime.utcnow();job.updated_at=datetime.utcnow()
                db.session.commit();return
            if job_type == 'schedules':
                update_stage('ChatGPT erstellt Bauphasen und Arbeitspakete …')
                try:
                    info = json.loads(source.read_text(encoding='utf-8'))
                except (OSError, ValueError) as exc:
                    raise ValueError('Planungsgrundlage konnte nicht gelesen werden.') from exc
                proposal = planning_service._generate_initial_schedule(info, ai_model)
                job = db.session.get(ImportJob, job_id)
                meta['analysis'] = proposal
                job.extra_json = json.dumps(meta, ensure_ascii=False)
                job.result_id = job.id
                job.status = 'Fertig'
                job.stage = 'Planvorschlag erstellt – bitte Bauphasen und Arbeitspakete prüfen'
                job.error = ''
                job.finished_at = datetime.utcnow()
                job.updated_at = datetime.utcnow()
                db.session.commit()
                source.unlink(missing_ok=True)
                return
            raw = source.read_bytes()
            fields = {'file': (io.BytesIO(raw), filename)}
            if job_type=='receipts' and meta.get('receipt_kind'):fields['receipt_kind']=meta['receipt_kind']
            if job_type=='receipts' and meta.get('self_work_id'):fields['self_work_id']=str(meta['self_work_id'])
            if job_type in ('offers', 'versions', 'receipts', 'costplans', 'loans'):
                fields.update(analysis_mode=mode, model=ai_model, plan_only='true')
            else:
                fields.update(meta)
                fields.setdefault('title', Path(filename).stem[:200])
            endpoint = 'offers/' + str(meta['offer_id']) + '/versions' if job_type == 'versions' else {'costplans': 'cost-plan-imports', 'offers': 'offers/import', 'receipts': 'receipts', 'documents': 'project-documents', 'loans': 'financing/loans/ai/extract'}[job_type]
            with app.test_request_context('/api/' + endpoint, method='POST', data=fields, headers={'X-PHB-AI': '1'} if mode == 'ai' else {}, environ_base={'REMOTE_ADDR': '127.0.0.1'}, base_url='http://127.0.0.1:5055'):
                result = {'costplans': lambda: features.cost_plan_upload(), 'offers': lambda: offers_service.offers_import(), 'versions': lambda: offers_service.upload_offer_version(meta['offer_id']), 'receipts': lambda: receipts_service.receipt_upload(), 'documents': lambda: documents_service.project_document_upload(), 'loans': lambda: app.view_functions['loan_ai_extract']()}[job_type]()
                if isinstance(result, tuple):
                    response, status_code = (result[0], result[1])
                else:
                    response, status_code = (result, 200)
                payload = response.get_json() or {}
            if status_code >= 400:
                raise ValueError(str(payload.get('error', 'Import fehlgeschlagen'))[:450])
            result_id = job_id if job_type == 'loans' else payload.get('document', {}).get('id') if job_type == 'documents' else payload.get('offer_id') if job_type == 'versions' else payload.get('id')
            if not result_id:
                raise ValueError('Server hat keinen gespeicherten Entwurf zurückgegeben.')
            job = db.session.get(ImportJob, job_id)
            job.result_id = int(result_id)
            if job_type == 'loans':
                meta['analysis'] = payload
                job.extra_json = json.dumps(meta, ensure_ascii=False)
            if job_type == 'versions' or (job_type=='documents' and meta.get('version_document_id')):
                meta['version_number'] = payload.get('version', {}).get('version')
                job.extra_json = json.dumps(meta, ensure_ascii=False)
            job.status = 'Fertig'
            job.stage = 'Entwurf ohne Analyse gespeichert – Angaben später ergänzen' if mode == 'none' else 'Entwurf angelegt – bitte Daten prüfen'
            job.error = ''
            job.finished_at = datetime.utcnow()
            job.updated_at = datetime.utcnow()
            db.session.commit()
            source.unlink(missing_ok=True)
        except Exception as exc:
            trace = __import__('traceback').extract_tb(exc.__traceback__)
            where = trace[-1].name + ':' + str(trace[-1].lineno) if trace else 'unknown'
            app.logger.warning('Background import %s failed: %s at %s', job_id, type(exc).__name__, where)
            db.session.rollback()
            job = db.session.get(ImportJob, job_id)
            if job and job.status=='Läuft' and job.lease_owner==token:
                job.status = 'Fehler'
                job.stage = 'Analyse oder Speicherung fehlgeschlagen'
                job.error = str(exc)[:450] if isinstance(exc, (ValueError, AIError)) else 'Importfehler (' + type(exc).__name__ + ' bei ' + where + '). Bitte erneut versuchen.'
                job.finished_at = datetime.utcnow()
                job.updated_at = datetime.utcnow()
                db.session.commit()
        finally:
            heartbeat.close()
            db.session.info.pop('phb_import_lease',None)
            ai_background_hooks.progress = None
            db.session.remove()


def _import_worker():
    next_recovery=0
    while True:
        local = True
        try:
            ident = application._import_queue.get(timeout=2)
        except Empty:
            local = False
            with app.app_context(), all_projects():
                if time.monotonic()>=next_recovery:
                    _recover_interrupted_imports()
                    next_recovery=time.monotonic()+30
                ident = db.session.scalar(select(ImportJob.id).where(ImportJob.status == 'Wartend').order_by(ImportJob.id).limit(1))
            if ident is None:
                continue
        try:
            _run_import_job(ident)
        except Exception:
            app.logger.exception('Import job unexpectedly failed: %s', ident)
        finally:
            if local:
                application._import_queue.task_done()


def _start_import_worker():
    with application._import_guard:
        if application._import_thread is None or not application._import_thread.is_alive():
            application._import_thread = application.Thread(target=_import_worker, name='phb-sequential-imports', daemon=True)
            application._import_thread.start()


@app.post('/api/import-jobs')
def enqueue_import_jobs(inbox_item=None):
    _ensure_import_recovery()
    kind = request.form.get('kind', '')
    if kind not in _ALLOWED_IMPORTS:
        return (jsonify(error='Unbekannter Dokumenttyp.'), 400)
    mode = request.form.get('analysis_mode', 'local')
    if mode not in ('ai', 'local', 'none') or (mode == 'none' and kind != 'receipts') or (kind == 'documents' and mode != 'local'):
        return (jsonify(error='Unbekannte Analyseart.'), 400)
    if kind == 'loans' and mode != 'ai':
        return (jsonify(error='Kreditunterlagen werden mit ChatGPT analysiert.'), 400)
    model = request.form.get('model', '')
    if mode == 'ai':
        application._ai_request_required()
        if not isinstance(model, str) or not model.strip() or len(model) > 100:
            return (jsonify(error='Bitte ChatGPT-Modell auswählen.'), 400)
    files = request.files.getlist('files')
    if not 1 <= len(files) <= _MAX_IMPORT_COUNT:
        return (jsonify(error='Bitte eine bis acht Dateien auswählen.'), 400)
    staged = []
    application.IMPORT_QUEUE_ROOT.mkdir(parents=True, exist_ok=True)
    try:
        for file in files:
            filename = Path(file.filename or '').name[:240]
            extension = Path(filename).suffix.lower()
            if extension not in _ALLOWED_IMPORTS[kind]:
                raise ValueError('Nicht unterstützte Datei: ' + filename)
            data = file.read()
            if not data:
                raise ValueError('Datei leer: ' + filename)
            if extension == '.pdf' and (not data.startswith(b'%PDF-')):
                raise ValueError('PDF-Signatur ungültig: ' + filename)
            stored = uuid4().hex + extension
            path = application.IMPORT_QUEUE_ROOT / stored
            path.write_bytes(data)
            staged.append((filename, stored))
        meta = {}
        if kind=='receipts' and request.form.get('receipt_kind'):
            receipt_kind=request.form['receipt_kind']
            if receipt_kind not in ('Rechnung','Kassenzettel'):raise ValueError('Unbekannte Belegart für den Upload.')
            meta['receipt_kind']=receipt_kind
        if kind=='receipts' and request.form.get('self_work_id'):
            ident=request.form['self_work_id']
            if not ident.isdigit() or db.session.get(features.SelfWorkPlan,int(ident)) is None:
                raise ValueError('Zugehörige Eigenleistung nicht gefunden.')
            meta['self_work_id']=int(ident)
        if kind == 'loans':
            if len(files) != 1:
                raise ValueError('Pro Kreditanalyse genau eine Unterlage auswählen.')
            target = request.form.get('loan_id', '')
            loan_id = int(target) if target else None
            if loan_id is not None and (loan_id < 1 or db.session.get(features.Loan, loan_id) is None):
                raise ValueError('Kredit für diese Analyse nicht gefunden.')
            raw = request.form.get('loan_values', '{}')
            if len(raw) > 10000:
                raise ValueError('Zu viele Vertragsdaten.')
            values = json.loads(raw)
            allowed = {'name', 'bank', 'reference', 'principal', 'interest_rate', 'monthly_payment', 'initial_repayment_rate', 'extra_repayment_pct', 'contract_date', 'fixed_until', 'interest_free_until', 'commitment_interest_rate', 'notes'}
            if not isinstance(values, dict) or any((k not in allowed or not isinstance(v, (str, int, float, type(None))) for k, v in values.items())):
                raise ValueError('Ungültige Vertragsdaten.')
            meta.update(loan_id=loan_id, values=values, overwrite=request.form.get('overwrite') == 'true')
        if kind == 'versions':
            try:
                offer_id = int(request.form.get('offer_id', ''))
            except (ValueError, TypeError):
                raise ValueError('Angebot für neue Version auswählen.')
            if offer_id < 1 or db.session.get(Offer, offer_id) is None:
                raise ValueError('Angebot für diese Version nicht gefunden.')
            if len(files) != 1:
                raise ValueError('Pro Angebotsversion genau ein PDF auswählen.')
            meta['offer_id'] = offer_id
        if kind == 'documents':
            if request.form.get('version_document_id'):
                ident=request.form['version_document_id']
                if not ident.isdigit() or db.session.get(ProjectDocument,int(ident)) is None:
                    raise ValueError('Dokument für diese Version nicht gefunden.')
                if len(files)!=1:raise ValueError('Bitte genau eine Datei pro Dokumentversion auswählen.')
                meta['version_document_id']=int(ident)
            context = request.form.get('review_context', '')
            if context not in ('', 'funding'):
                raise ValueError('Unbekannter Dokumentbereich.')
            if context == 'funding':
                meta['review_context'] = 'funding'
                meta['area'] = 'Energetische Planung'
                target = request.form.get('funding_id', '')
                if target:
                    if not target.isdigit() or db.session.get(Funding, int(target)) is None:
                        raise ValueError('Zugehörige Förderung nicht gefunden.')
                    meta['funding_id'] = int(target)
            for key in ('title', 'category', 'area', 'status', 'tags', 'description'):
                if key in request.form:
                    meta[key] = request.form[key][:1500]
            if context == 'funding':
                meta['area'] = 'Energetische Planung'
            if len(files) > 1:
                meta.pop('title', None)
        batch = uuid4().hex
        jobs = []
        for filename, stored in staged:
            job = ImportJob(lease_owner='queued', batch_id=batch, kind=kind, filename=filename, stored_name=stored, analysis_mode=mode, model=model if mode == 'ai' else '', extra_json=json.dumps(meta, ensure_ascii=False), stage='Wartet auf die sequenzielle Verarbeitung')
            db.session.add(job)
            jobs.append(job)
        if inbox_item is not None:
            if len(jobs)!=1:raise ValueError('Bitte genau eine Eingangsdatei auswählen.')
            db.session.flush()
            inbox_item.job_id=jobs[0].id
            inbox_item.state='queued'
        db.session.commit()
        result = [_import_json(job) for job in jobs]
    except (ValueError, OSError) as exc:
        db.session.rollback()
        for _, stored in staged:
            (application.IMPORT_QUEUE_ROOT / stored).unlink(missing_ok=True)
        return (jsonify(error=str(exc)), 400)
    except Exception:
        db.session.rollback()
        for _, stored in staged:
            (application.IMPORT_QUEUE_ROOT / stored).unlink(missing_ok=True)
        return (jsonify(error='Dateien konnten nicht in die Warteschlange gelegt werden.'), 500)
    _start_import_worker()
    for job in jobs:
        application._import_queue.put(job.id)
    return (jsonify(jobs=result, batch_id=batch), 202)


@app.get('/api/import-jobs/batches/<batch_id>')
def import_batch_status(batch_id):
    _ensure_import_recovery()
    if len(batch_id) != 32 or any((c not in '0123456789abcdef' for c in batch_id)):
        return (jsonify(error='Ungültiger Importdurchgang.'), 400)
    _sync_import_reviews()
    jobs = db.session.scalars(select(ImportJob).where(ImportJob.batch_id == batch_id).order_by(ImportJob.id)).all()
    if not jobs:
        return (jsonify(error='Importdurchgang nicht gefunden.'), 404)
    response = jsonify(jobs=[dict(_import_json(j), review_url=_import_result(j)) for j in jobs])
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.get('/api/import-jobs')
def list_import_jobs():
    _ensure_import_recovery()
    _sync_import_reviews()
    rows = db.session.scalars(select(ImportJob).where(ImportJob.status.notin_(['Übernommen', 'Ausgeblendet'])).order_by(ImportJob.id.desc()).limit(40)).all()
    response = jsonify(jobs=[{**_import_json(job), 'review_url': _import_result(job)} for job in rows])
    response.headers['Cache-Control'] = 'no-store'
    return response


def _dismissable_import(job):
    return job.status in ('Fertig', 'Fehler', 'Unterbrochen', 'Übernommen', 'Ausgeblendet')


def _hide_imports(jobs):
    changed = 0
    for job in jobs:
        if not _dismissable_import(job):
            raise ValueError('Laufende oder wartende Importe dürfen nicht entfernt werden.')
    for job in jobs:
        if job.status not in ('Ausgeblendet', 'Übernommen'):
            job.status = 'Ausgeblendet'
            job.stage = 'Benachrichtigung manuell entfernt'
            job.updated_at = datetime.utcnow()
            (application.IMPORT_QUEUE_ROOT / job.stored_name).unlink(missing_ok=True)
            changed += 1
    db.session.commit()
    return changed


@app.post('/api/import-jobs/dismiss-completed')
def dismiss_completed_import_jobs():
    _ensure_import_recovery()
    rows = db.session.scalars(select(ImportJob).where(ImportJob.status.in_(['Fertig', 'Fehler', 'Unterbrochen']))).all()
    return jsonify(ok=True, removed=_hide_imports(rows))


@app.post('/api/import-jobs/<int:job_id>/dismiss')
def dismiss_import_job(job_id):
    _ensure_import_recovery()
    job = db.session.get(ImportJob, job_id)
    if not job:
        return (jsonify(error='Importauftrag nicht gefunden.'), 404)
    try:
        return jsonify(ok=True, removed=_hide_imports([job]))
    except ValueError as exc:
        return (jsonify(error=str(exc)), 409)


@app.post('/api/import-jobs/<int:job_id>/retry')
def retry_import_job(job_id):
    _ensure_import_recovery()
    job = db.session.get(ImportJob, job_id)
    if not job:
        return (jsonify(error='Importauftrag nicht gefunden.'), 404)
    if job.status not in ('Fehler', 'Unterbrochen'):
        return (jsonify(error='Nur fehlgeschlagene Aufträge dürfen wiederholt werden.'), 409)
    if job.analysis_mode == 'ai':
        application._ai_request_required()
        model = request.get_json(silent=True) or {}
        if isinstance(model.get('model'), str) and model['model']:
            job.model = model['model'][:100]
    if job.kind!='ai_actions' and not (application.IMPORT_QUEUE_ROOT / job.stored_name).is_file():
        return (jsonify(error='Temporäre Quelldatei fehlt, bitte Datei erneut hochladen.'), 409)
    if job.kind=='ai_actions':
        meta=json.loads(job.extra_json or '{}');meta.pop('result',None);job.extra_json=json.dumps(meta,ensure_ascii=False)
    job.status = 'Wartend'
    job.lease_owner = 'queued'
    job.lease_until = None
    job.error = ''
    job.stage = 'Erneut zur Warteschlange hinzugefügt'
    job.finished_at = None
    job.updated_at = datetime.utcnow()
    db.session.commit()
    _start_import_worker()
    application._import_queue.put(job.id)
    return (jsonify(job=_import_json(job)), 202)


def _recover_project_imports():
    for job in db.session.scalars(select(ImportJob).where(ImportJob.status.in_(['Wartend', 'Läuft']))).all():
        db.session.connection().execute(select(Project.__table__.c.id).where(Project.__table__.c.id==job.project_id).with_for_update()).first()
        db.session.refresh(job)
        if job.status == 'Läuft' and job.lease_until and (job.lease_until > datetime.utcnow()):
            continue
        if job.status == 'Wartend' and job.lease_owner == 'queued':
            continue
        job.status = 'Unterbrochen'
        job.error = 'Die Anwendung wurde während des Imports beendet. Bitte erneut starten.'
        job.stage = 'Import nach Neustart unterbrochen'
        job.updated_at = datetime.utcnow()
    db.session.commit()


def _recover_interrupted_imports():
    with all_projects():
        return _recover_project_imports()


def _ensure_import_recovery():
    if application._import_recovery_done:
        return
    with application._import_guard:
        if not application._import_recovery_done:
            _recover_interrupted_imports()
            application._import_recovery_done = True
    _start_import_worker()


@app.post('/api/ai-actions')
def enqueue_ai_action():
    application._ai_request_required()
    data=request.get_json(silent=True) or {}
    if not isinstance(data,dict):return jsonify(error='Ungültiger KI-Auftrag.'),400
    action=data.get('action');ident=data.get('target')
    if action=='funding_check':
        if type(ident)is not int or db.session.get(features.FundingPlan,ident) is None:return jsonify(error='Förderplanung nicht gefunden.'),404
        endpoint='/api/funding/plans/'+str(ident)+'/check'
    elif action in ('self_work_consult','self_work_plan','glossary_explain'):
        endpoint={'self_work_consult':'/api/self-work/ai/consult','self_work_plan':'/api/self-work/ai/plan','glossary_explain':'/api/companion/glossary/explain'}[action]
    else:return jsonify(error='Unbekannte KI-Aktion.'),400
    payload=data.get('payload')
    if not isinstance(payload,dict) or len(json.dumps(payload))>150000 or payload.get('consent')is not True:return jsonify(error='Bitte Umfang und Übermittlung ausdrücklich bestätigen.'),400
    existing=db.session.scalars(select(ImportJob).where(ImportJob.kind=='ai_actions',ImportJob.status.in_(('Wartend','Läuft')))).all()
    for job in existing:
        meta=json.loads(job.extra_json or '{}')
        if meta.get('endpoint')==endpoint and meta.get('payload')==payload:return jsonify(job=_import_json(job)),200
    job=ImportJob(kind='ai_actions',batch_id=uuid4().hex,filename=str(data.get('title') or 'ChatGPT-Auftrag')[:240],stored_name='',analysis_mode='ai',model=str(payload.get('model') or '')[:100],
        extra_json=json.dumps(dict(endpoint=endpoint,payload=payload,action=action,target=ident),ensure_ascii=False),status='Wartend',stage='KI-Auftrag eingereiht')
    db.session.add(job);db.session.commit();application._import_queue.put(job.id);_start_import_worker()
    return jsonify(job=_import_json(job)),202

@app.get('/api/ai-actions/<int:ident>')
def ai_action_result(ident):
    job=db.session.get(ImportJob,ident)
    if not job or job.kind!='ai_actions':return jsonify(error='KI-Auftrag nicht gefunden.'),404
    meta=json.loads(job.extra_json or '{}')
    return jsonify(job=_import_json(job),result=meta.get('result'),action=meta.get('action'),target=meta.get('target'),input=meta.get('payload',{}))
