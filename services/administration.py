"""Administration services. Dependencies are imported explicitly.

Routes register when features.py imports this module; other modules import its
functions explicitly. No imports of app.py are required.
"""
import application
import ipaddress
import secrets
import shutil
import sqlite3
import tempfile
import time
import zipfile
from application import DATABASE_URL, app, get_restore_state, set_restore_state
from database import db
from domain_models import Category, ImportJob, Project, Setting
from flask import jsonify, request, send_file
from json import JSONDecodeError
from multi_projects import current_project_id, project_context, project_files
from pathlib import Path
from receipt_parser import CATEGORIES
from sqlalchemy import select
from uuid import uuid4


@app.get('/api/project-archive.zip')
def project_archive():
    """Download a complete project backup without requiring a configured server folder."""
    import project_backups
    temporary = tempfile.TemporaryDirectory(prefix='phb-project-download-')
    try:
        path = project_backups.create(db, application.ROOT, current_project_id(), {'folder': Path(temporary.name), 'keep': 2})
        response = send_file(path, mimetype='application/zip', as_attachment=True, download_name=path.name)
        response.call_on_close(temporary.cleanup)
        return response
    except (ValueError, OSError, zipfile.BadZipFile) as exc:
        temporary.cleanup()
        return (jsonify(error='Projektbackup nicht erstellt: ' + str(exc)), 409)



@app.post('/api/data/reset')
def reset_all_project_data():
    """Clear only the selected project after a mandatory verified project backup.

        Keep schema and Alembic history so upgrades continue to work. Never touch
        backup archives or the backup configuration. Only permit calls from localhost.
        """
    if db.engine.url.get_backend_name() != 'sqlite' or db.engine.url.database in (None, ':memory:'):
        return (jsonify(error='Der vollständige Reset ist nur für die lokale SQLite-Version freigeschaltet.'), 409)
    try:
        localhost = ipaddress.ip_address(request.remote_addr or '').is_loopback
    except ValueError:
        localhost = False
    origin = request.headers.get('Origin')
    if not localhost or request.headers.get('X-PHB-Reset') != '1' or (origin and origin.rstrip('/') != request.host_url.rstrip('/')):
        return (jsonify(error='Reset nur über die lokale Datenverwaltung erlaubt.'), 403)
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or body.get('confirmation') != 'ALLE DATEN LÖSCHEN':
        return (jsonify(error='Bitte den Bestätigungstext vollständig eingeben.'), 400)
    if not application._BACKUP_RESTORE_LOCK.acquire(blocking=False):
        return (jsonify(error='Es läuft bereits ein Reset oder eine Wiederherstellung.'), 409)
    owner = current_project_id()
    set_restore_state({'state': 'resetting', 'project_id': owner, 'message': 'Projekt wird gesichert und zurückgesetzt.', 'result': None})
    try:
        return _reset_current_project()
    finally:
        set_restore_state({'state': 'idle', 'project_id': owner, 'message': '', 'result': None})
        application._BACKUP_RESTORE_LOCK.release()


def _reset_current_project():
    import backup_manager
    if Path(db.engine.url.database).resolve() != backup_manager.db_path().resolve():
        return (jsonify(error='Backup-Datenbank und aktive Datenbank stimmen nicht überein.'), 409)
    try:
        archive = _project_backup_create()
        _verify_project_backup(archive)
    except (ValueError, OSError, sqlite3.DatabaseError, zipfile.BadZipFile) as exc:
        return (jsonify(error='Keine Daten gelöscht: Projektbackup fehlgeschlagen: ' + str(exc)), 409)
    if db.session.scalar(select(ImportJob.id).where(ImportJob.status.in_(['Wartend', 'Läuft'])).limit(1)):
        return (jsonify(error='Bitte laufende Projekt-Uploads vor dem Zurücksetzen abwarten.'), 409)
    private = application.ROOT / 'private'
    quarantine = application.ROOT / ('.reset-quarantine-' + uuid4().hex)
    try:
        quarantine.mkdir(parents=True, exist_ok=False)
        for path in project_files(db, application.ROOT):
            if path.is_symlink():
                raise ValueError('Unsicherer Dateilink im Projekt.')
            destination = quarantine / path.relative_to(private)
            destination.parent.mkdir(parents=True, exist_ok=True)
            path.replace(destination)
        import project_backups
        project_backups.clear_rows(db.session.connection(), db, current_project_id())
        db.session.add(Setting(key='start', value='2027-03-01'))
        db.session.add(Setting(key='initial_budget', value='0'))
        db.session.add(Setting(key='project_initialized', value='1'))
        for idx, name in enumerate(CATEGORIES):
            db.session.add(Category(name=name, sort_order=idx))
        db.session.commit()
    except Exception:
        db.session.rollback()
        if quarantine.exists():
            for path in quarantine.rglob('*'):
                if path.is_file():
                    destination = private / path.relative_to(quarantine)
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    path.replace(destination)
            shutil.rmtree(quarantine)
        app.logger.exception('Projekt-Reset abgebrochen. Backup: %s', archive)
        return (jsonify(error='Reset fehlgeschlagen. Der Datenbankvorgang wurde zurückgenommen. Backup: ' + str(archive)), 500)
    warning = None
    if quarantine.exists():
        try:
            shutil.rmtree(quarantine)
        except OSError:
            warning = 'Die Daten sind zurückgesetzt. Alte Dateien konnten nicht bereinigt werden: ' + str(quarantine)
    return jsonify(ok=True, backup=str(archive), warning=warning)


@app.errorhandler(500)
def server_error(err):
    db.session.rollback()
    return (jsonify(error='Interner Fehler: Bitte Serverkonsole prüfen.'), 500)


def _backup_pg():
    return not DATABASE_URL.startswith('sqlite:')


def _backup_config():
    if _backup_pg():
        import server_backups
        return server_backups.configuration()
    import backup_manager
    cfg = backup_manager.load_config()
    return {'folder': cfg['folder'], 'keep': cfg['keep'], 'relative_folder': str(cfg['folder'])}


def _backup_archive_by_name(name, owner=None):
    import project_backups
    return project_backups.selected(_backup_config(), current_project_id() if owner is None else owner, name)


def _project_backup_create():
    import project_backups
    return project_backups.create(db, application.ROOT, current_project_id(), _backup_config())


def _verify_project_backup(path, owner=None):
    import project_backups
    return project_backups.verify(path, current_project_id() if owner is None else owner)


def _verify_selected_backup(path):
    if _backup_pg():
        import server_backups
        return server_backups.verify(path)
    import backup_manager
    return backup_manager.verify_backup(path)


def _backup_create():
    if _backup_pg():
        import server_backups
        return server_backups.create(db.engine.url)
    import backup_manager
    return backup_manager.make_backup()


def _backup_before_project_upgrade():
    """A first NAS upgrade must also work before the user has saved backup settings."""
    if _backup_pg():
        import server_backups
        if server_backups.SETTINGS.is_file():
            archive = _backup_create()
        else:
            folder = server_backups._root() / 'migration-safety'
            if folder.is_symlink():
                raise ValueError('Sicherheitsbackup-Ziel darf kein Symlink sein.')
            folder.mkdir(mode=448, exist_ok=True)
            archive = server_backups.create(db.engine.url, folder=folder)
    else:
        import backup_manager
        if backup_manager.CONFIG_PATH.is_file():
            archive = _backup_create()
        else:
            folder = Path.home() / '.local' / 'share' / 'ProjectHouseBuilder' / 'migration-backups'
            if folder.is_symlink():
                raise ValueError('Sicherheitsbackup-Ziel darf kein Symlink sein.')
            folder.mkdir(mode=448, parents=True, exist_ok=True)
            archive = backup_manager.make_backup(folder=folder)
    _verify_selected_backup(archive)
    app.logger.warning('Geprüftes Sicherheitsbackup vor Projektmigration: %s', archive)
    return archive


@app.get('/api/ocr/status')
def ocr_status():
    from receipt_parser import ocr_diagnostics
    return jsonify(ocr_diagnostics())


@app.get('/api/backup/status')
def backup_status():
    try:
        cfg = _backup_config()
        import project_backups
        entries = project_backups.existing(cfg, current_project_id())
        root = None
        if _backup_pg():
            import server_backups
            root = str(server_backups._root())
        return jsonify(configured=True, backend='postgres' if _backup_pg() else 'sqlite', folder=str(project_backups.folder(cfg, current_project_id())), relative_folder=cfg['relative_folder'], scope='project', project_id=current_project_id(), project_title=db.session.get(Project, current_project_id()).title, storage_root=root, keep=cfg['keep'], count=len(entries), latest=entries[0]['filename'] if entries else None, backups=entries)
    except (ValueError, OSError, KeyError, JSONDecodeError) as exc:
        return jsonify(configured=False, backend='postgres' if _backup_pg() else 'sqlite', error=str(exc), backups=[])


@app.post('/api/backup/native-folder')
def backup_native_folder():
    from urllib.parse import urlsplit
    from native_folder_picker import choose_folder
    from process_lock import ProcessLock
    if _backup_pg():
        return jsonify(error='Bitte einen erreichbaren Sicherungsordner auf dem NAS angeben.'),409
    peer=request.environ.get('werkzeug.proxy_fix.orig',{}).get('REMOTE_ADDR',request.remote_addr)
    if peer not in ('127.0.0.1','::1') or request.remote_addr not in ('127.0.0.1','::1') or urlsplit(request.host_url).hostname not in ('127.0.0.1','localhost','::1'):
        return jsonify(error='Der Systemdialog ist nur bei einer lokal auf diesem PC laufenden App verfügbar.'),409
    data=request.get_json(silent=True) or {}
    if not isinstance(data,dict) or set(data)-{'folder'}:return jsonify(error='Ungültige Ordnerauswahl.'),400
    lock=ProcessLock(lambda:application.ROOT/'private'/'.document-inbox-native-dialog.lock')
    if not lock.acquire(blocking=False):return jsonify(error='Eine System-Ordnerauswahl ist bereits geöffnet.'),409
    try:
        initial=data.get('folder','')
        if not isinstance(initial,str) or len(initial)>2048:raise ValueError('Ungültiger Ordnerpfad.')
        if initial and not Path(initial).is_dir():initial=''
        db.session.rollback()
        folder=choose_folder(initial,title='Sicherungsordner auswählen')
        if folder is None:return jsonify(cancelled=True)
        if not Path(folder).is_dir():raise ValueError('Ungültiger Ordner.')
        return jsonify(cancelled=False,folder=folder)
    except (OSError,ValueError) as exc:return jsonify(error=str(exc)),409
    finally:lock.release()


@app.get('/api/backup/folders')
def backup_folders():
    if not _backup_pg():
        return (jsonify(error='Auf dem Mac den vollständigen lokalen Ordnerpfad eingeben.'), 409)
    import server_backups
    try:
        return jsonify(server_backups.browse(request.args.get('folder', '')))
    except (ValueError, OSError) as exc:
        return (jsonify(error=str(exc)), 400)


@app.post('/api/backup/configure')
def backup_configure():
    body = request.get_json(silent=True) or {}
    try:
        folder = body.get('folder', '')
        keep = int(body.get('keep', 30))
        if _backup_pg():
            import server_backups
            target = server_backups.configure(folder, keep)
        else:
            import backup_manager
            target = backup_manager.configure(folder, keep)
        return jsonify(ok=True, folder=str(target))
    except (ValueError, OSError, TypeError) as exc:
        return (jsonify(error='Backupziel nicht gespeichert: ' + str(exc)), 400)


@app.post('/api/backup/create')
def create_manual_backup():
    if application._BACKUP_RESTORE_LOCK.locked():
        return (jsonify(error='Wiederherstellung läuft. Keine Sicherung möglich.'), 409)
    try:
        path = _project_backup_create()
        return (jsonify(ok=True, scope='project', project_id=current_project_id(), filename=path.name, verified=True, bytes=path.stat().st_size), 201)
    except (ValueError, OSError, sqlite3.DatabaseError, zipfile.BadZipFile) as exc:
        return (jsonify(error='Backup nicht erstellt: ' + str(exc)), 409)


@app.post('/api/backup/inspect')
def backup_inspect():
    try:
        if 'file' in request.files:
            upload = request.files['file']
            if not (upload.filename or '').lower().endswith('.zip'):
                raise ValueError('Bitte ein ZIP-Backup auswählen.')
            application._BACKUP_RESTORE_UPLOADS.mkdir(mode=448, parents=True, exist_ok=True)
            if application._BACKUP_RESTORE_UPLOADS.is_symlink():
                raise ValueError('Unsicherer Upload-Zielpfad.')
            application._BACKUP_RESTORE_UPLOADS.chmod(448)
            for old in application._BACKUP_RESTORE_UPLOADS.glob('*.zip'):
                if old.is_file() and (not old.is_symlink()) and (time.time() - old.stat().st_mtime > 86400):
                    old.unlink(missing_ok=True)
            key = secrets.token_hex(16)
            archive = application._BACKUP_RESTORE_UPLOADS / (key + '.zip')
            try:
                with archive.open('xb') as output:
                    size = 0
                    while True:
                        block = upload.stream.read(1024 * 1024)
                        if not block:
                            break
                        size += len(block)
                        if size > 1024 ** 3:
                            raise ValueError('Maximal 1 GB Uploadgröße.')
                        output.write(block)
                manifest = _verify_project_backup(archive)
            except Exception:
                archive.unlink(missing_ok=True)
                raise
            return jsonify(ok=True, ref='upload:' + key, created=manifest.get('created'), files=len(manifest.get('files', {})), verified=True, project_id=current_project_id(), project_title=manifest.get('project_title'), scope='project')
        body = request.get_json(silent=True) or {}
        archive = _backup_archive_by_name(body.get('filename', ''))
        manifest = _verify_project_backup(archive)
        return jsonify(ok=True, ref='stored:' + archive.name, created=manifest.get('created'), files=len(manifest.get('files', {})), verified=True, project_id=current_project_id(), project_title=manifest.get('project_title'), scope='project')
    except (ValueError, OSError, zipfile.BadZipFile, KeyError) as exc:
        return (jsonify(error='Sicherung nicht bestätigt: ' + str(exc)), 400)


def _restore_archive(ref, owner=None):
    if isinstance(ref, str) and ref.startswith('stored:'):
        return _backup_archive_by_name(ref[7:], owner)
    if isinstance(ref, str) and ref.startswith('upload:'):
        import re
        key = ref[7:]
        if re.fullmatch('[a-f0-9]{32}', key):
            archive = application._BACKUP_RESTORE_UPLOADS / (key + '.zip')
            if archive.is_file() and (not archive.is_symlink()):
                return archive
    raise ValueError('Bitte zuerst ein Backup prüfen.')


def _run_restore(ref, owner):
    try:
        with app.app_context(), project_context(owner):
            import project_backups
            archive = _restore_archive(ref, owner)
            with tempfile.TemporaryDirectory(prefix='phb-project-restore-source-') as temporary:
                staged = Path(temporary) / 'project.zip'
                shutil.copy2(archive, staged)
                project_backups.load_rows(staged, db, owner)
                safety = _project_backup_create()
                outcome = project_backups.restore(staged, db, application.ROOT, owner)
                outcome['safety_backup'] = safety.name
        set_restore_state({'state': 'done', 'project_id': owner, 'message': 'Projekt wiederhergestellt. Andere Projekte bleiben unverändert.', 'result': outcome})
    except Exception:
        app.logger.exception('Projektwiederherstellung fehlgeschlagen.')
        set_restore_state({'state': 'failed', 'project_id': owner, 'message': 'Projektwiederherstellung fehlgeschlagen. Änderungen wurden zurückgenommen; Serverprotokoll enthält Details.', 'result': None})
    finally:
        if isinstance(ref, str) and ref.startswith('upload:'):
            try:
                _restore_archive(ref, owner).unlink(missing_ok=True)
            except Exception:
                pass
        application._BACKUP_RESTORE_LOCK.release()


@app.post('/api/backup/restore')
def backup_restore_start():
    body = request.get_json(silent=True) or {}
    if body.get('confirmation') != 'BACKUP WIEDERHERSTELLEN':
        return (jsonify(error='Zur Bestätigung BACKUP WIEDERHERSTELLEN eingeben.'), 400)
    try:
        archive = _restore_archive(body.get('ref', ''))
        _verify_project_backup(archive)
        _backup_config()
    except (ValueError, OSError, KeyError, zipfile.BadZipFile) as exc:
        return (jsonify(error='Keine Wiederherstellung gestartet: ' + str(exc)), 409)
    if db.session.scalar(select(ImportJob.id).where(ImportJob.status.in_(('Wartend', 'Läuft'))).limit(1)):
        return (jsonify(error='Es laufen noch Dokumentenimporte. Bitte zuerst abschließen und danach wiederherstellen.'), 409)
    if not application._BACKUP_RESTORE_LOCK.acquire(blocking=False):
        return (jsonify(error='Es läuft bereits eine Wiederherstellung.'), 409)
    set_restore_state({'state': 'running', 'project_id': current_project_id(), 'message': 'Sicherheitsbackup, Prüfung und Wiederherstellung laufen.', 'result': None})
    try:
        application.Thread(target=_run_restore, args=(body['ref'], current_project_id()), daemon=True, name='phb-restore').start()
    except Exception:
        application._BACKUP_RESTORE_LOCK.release()
        set_restore_state(dict(state='failed',project_id=current_project_id(),message='Wiederherstellung konnte nicht gestartet werden.',result=None))
        return jsonify(error='Wiederherstellung konnte nicht gestartet werden. Keine Änderungen vorgenommen.'),500
    return (jsonify(started=True), 202)


@app.get('/api/backup/restore/status')
def backup_restore_status():
    if get_restore_state().get('project_id') != current_project_id():
        return jsonify(state='idle', project_id=current_project_id(), message='', result=None)
    return jsonify(get_restore_state())
