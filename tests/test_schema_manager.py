"""Integration coverage for schema upgrades and fail-closed backups."""
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import backup_manager
import schema_manager
from migration_head import HEAD_REVISION


class SchemaUpgradeTests(unittest.TestCase):
    def test_0048_adds_only_scenario_storage_after_verified_backup(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            connection.execute('DROP TABLE finance_scenario')
            connection.execute("UPDATE alembic_version SET version_num='0047'")
            connection.execute("INSERT INTO offer (id,project_id,digest,vendor,filename,category,status,net,vat,gross,notes,warnings,reconciled,payment_completed) VALUES (902,1,'preserve','Betrieb','original.pdf','Sonstiges','Angenommen',100,19,119,'Behalten','[]',0,1)")
        self.setup_backup();messages=[];result=schema_manager.upgrade_database(progress=messages.append)
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertTrue(Path(result['backup']).is_file())
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM finance_scenario'),[(0,)])
        self.assertEqual(self.db_rows('SELECT net,vat,gross,notes,payment_completed FROM offer WHERE id=902'),[(100,19,119,'Behalten',1)])
        self.assertTrue(any('Sicherheitsbackup' in message for message in messages))
        self.assertIn('Datenbankupdate erfolgreich abgeschlossen.',messages)

    def test_0047_adds_manual_payment_flag_without_changing_order_values(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            connection.execute("ALTER TABLE offer DROP COLUMN payment_completed")
            connection.execute("UPDATE alembic_version SET version_num='0046'")
            connection.execute("INSERT INTO offer (id,project_id,digest,vendor,filename,category,status,net,vat,gross,notes,warnings,reconciled) VALUES (901,1,'old','Altbestand','original.pdf','Sonstiges','Angenommen',100,19,119,'Behalten','[]',0)")
        self.setup_backup();result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertTrue(Path(result['backup']).is_file())
        self.assertEqual(self.db_rows('SELECT payment_completed,net,vat,gross,notes,status FROM offer WHERE id=901'),[(0,100,19,119,'Behalten','Angenommen')])

    def test_0043_adds_baseline_without_modifying_amounts_or_existing_positions(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            for ident in (901,902):
                connection.execute("INSERT INTO offer (id,project_id,digest,vendor,filename,category,status,net,vat,gross,notes,warnings,reconciled) VALUES (?,1,?,'Altbestand','original.pdf','Sonstiges','Angebot',100,19,119,'Unverändert','[]',0)",(ident,str(ident)))
            connection.execute("INSERT INTO offer_position (id,project_id,offer_id,number,section,description,net_amount,optional,own_work) VALUES (900,1,902,'A','','Originalposition',100,0,1)")
            connection.execute("UPDATE alembic_version SET version_num='0042'")
        self.setup_backup();result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertTrue(Path(result['backup']).is_file())
        self.assertEqual(self.db_rows('SELECT net,vat,gross,notes,filename FROM offer WHERE id=901'),[(100,19,119,'Unverändert','original.pdf')])
        self.assertEqual(self.db_rows('SELECT net_amount,project_id FROM offer_position WHERE offer_id=901'),[(100,1)])
        self.assertEqual(self.db_rows('SELECT id,description,own_work FROM offer_position WHERE offer_id=902'),[(900,'Originalposition',1)])
        schema_manager.upgrade_database()
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM offer_position WHERE offer_id=901'),[(1,)])

    def test_0042_additive_workflow_fields_preserve_existing_rows(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            connection.execute('ALTER TABLE calendar_preferences DROP COLUMN work_json')
            connection.execute('ALTER TABLE finance_loan_drawdown DROP COLUMN payouts_json')
            connection.execute('ALTER TABLE self_work_plan DROP COLUMN calendar_event_id')
            connection.execute("UPDATE alembic_version SET version_num='0041'")
            connection.execute("INSERT INTO contractor (id,name,trade,phone) VALUES (902,'Erhalten','Elektro','01234')")
        self.setup_backup();result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT name,phone FROM contractor WHERE id=902'),[('Erhalten','01234')])
        with sqlite3.connect(self.db) as connection:
            for table,column in [('calendar_preferences','work_json'),('finance_loan_drawdown','payouts_json'),('self_work_plan','calendar_event_id')]:
                self.assertIn(column,{row[1] for row in connection.execute('PRAGMA table_info('+table+')')})

    def test_0041_adds_favorites_without_changing_existing_companies(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            connection.execute('ALTER TABLE contractor DROP COLUMN favorite')
            connection.execute("UPDATE alembic_version SET version_num='0040'")
            connection.execute("INSERT INTO contractor (id,name,trade,phone) VALUES (901,'Bestandsfirma','Elektro','01234')")
        self.setup_backup()
        result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT name,trade,phone,favorite FROM contractor WHERE id=901'),[('Bestandsfirma','Elektro','01234',0)])

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'application'
        self.root.mkdir()
        self.db = self.root / 'sanierung.db'
        self.backups = Path(self.temp.name) / 'sync'
        self.backups.mkdir()
        self.patcher = patch.dict(os.environ, {'DATABASE_URL': 'sqlite:///' + str(self.db)})
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.root_patcher = patch.object(backup_manager, 'ROOT', self.root)
        self.root_patcher.start()
        self.addCleanup(self.root_patcher.stop)
        self.config_patch = patch.object(backup_manager, 'CONFIG_PATH', self.root / 'config.json')
        self.config_patch.start()
        self.addCleanup(self.config_patch.stop)

    def setup_backup(self):
        backup_manager.configure(str(self.backups))

    def test_0032_adds_only_independent_planning_storage(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            connection.execute('DROP TABLE self_work_plan')
            connection.execute("UPDATE alembic_version SET version_num='0031'")
            connection.execute("INSERT INTO cost_item (id,title,category,kind,state,estimate,offer,committed,paid,own_hours,own_hourly,notes,selected) VALUES (901,'Bestehende Kosten','Sonstiges','Fremdleistung','Schätzung',1234.56,0,0,0,0,0,'',0)")
        self.setup_backup()
        result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT id,title,estimate FROM cost_item WHERE id=901'),[(901,'Bestehende Kosten',1234.56)])
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM self_work_plan'),[(0,)])

    def test_0026_adds_work_and_funding_context_without_changing_old_grant(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as conn:
            for table in ('funding_document','funding_assessment','offer_acceptance_reversal','project_work'):
                conn.execute('DROP TABLE '+table)
            conn.execute("UPDATE alembic_version SET version_num='0025'")
            conn.execute("INSERT INTO funding (id,name,expected,confirmed,received,notes) VALUES (17,'Bestehender Zuschuss',4000,3000,2000,'Behalten')")
        self.setup_backup()
        result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION)
        self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT name,expected,confirmed,received FROM funding WHERE id=17'), [('Bestehender Zuschuss',4000,3000,2000)])
        for table in ('project_work','funding_assessment','funding_document','offer_acceptance_reversal'):
            self.assertEqual(self.db_rows('SELECT COUNT(*) FROM '+table),[(0,)])

    def test_0027_preserves_legacy_ids_and_scopes_unique_keys(self):
        import sqlalchemy as sa
        from app import db
        from project_schema import SCOPED_UNIQUE
        engine=sa.create_engine('sqlite:///'+str(self.db))
        legacy=sa.MetaData()
        with engine.begin() as connection:
            tables={}
            for name,table in db.metadata.tables.items():
                if name=='project':continue
                columns=[column._copy() for column in table.columns if column.name!='project_id']
                tables[name]=sa.Table(name,legacy,*columns)
                if name in SCOPED_UNIQUE:
                    tables[name].append_constraint(sa.UniqueConstraint(SCOPED_UNIQUE[name],name='uq_legacy_'+name))
            legacy.create_all(connection)
            connection.execute(tables['setting'].insert().values(key='start',value='2020-04-01'))
            connection.execute(tables['category'].insert().values(id=77,name='Mein Gewerk'))
            connection.execute(tables['task'].insert().values(id=88,code='AP-001',name='Bestehendes Arbeitspaket'))
            connection.execute(sa.text('CREATE TABLE alembic_version (version_num TEXT PRIMARY KEY)'))
            connection.execute(sa.text("INSERT INTO alembic_version VALUES ('0026')"))
        engine.dispose();self.setup_backup()
        result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION);self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT id,code,name,project_id FROM task'),[(88,'AP-001','Bestehendes Arbeitspaket',1)])
        self.assertEqual(self.db_rows('SELECT project_id,key,value FROM setting'),[(1,'start','2020-04-01')])
        self.assertEqual(self.db_rows('SELECT id,name,project_id FROM category'),[(77,'Mein Gewerk',1)])
        with sqlite3.connect(self.db) as connection:
            connection.execute("INSERT INTO project (id,title,kind,description,created_at) VALUES (2,'Garten','Garten','','2026-11-01')")
            connection.execute("INSERT INTO setting (project_id,key,value) VALUES (2,'start','2028-01-01')")
            connection.execute("INSERT INTO category (name,sort_order,project_id) VALUES ('Mein Gewerk',0,2)")
        self.assertEqual(len(self.db_rows("SELECT name FROM category WHERE name='Mein Gewerk'")),2)

    def test_0016_preserves_existing_invoice_and_payment_values(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as connection:
            connection.execute('DROP TABLE receipt_cancellation')
            connection.execute("UPDATE alembic_version SET version_num='0015'")
            connection.execute("INSERT INTO receipt (id,digest,original_name,stored_name,supplier,status,gross_amount,paid_amount,created_at) VALUES (91,'keep','Alt.pdf','alt.pdf','Bestehende Firma','Gebucht',200,50,'2026-10-25 12:00:00')")
            connection.execute("INSERT INTO finance_receipt_payment (receipt_id,source,amount,payment_date,notes) VALUES (91,'unassigned',50,'2026-10-25','Bestehende Zahlung')")
        self.setup_backup()
        result=schema_manager.upgrade_database()
        self.assertEqual(result['revision'],HEAD_REVISION)
        self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT supplier,status,gross_amount,paid_amount FROM receipt WHERE id=91'),
                         [('Bestehende Firma','Gebucht',200,50)])
        self.assertEqual(self.db_rows('SELECT source,amount,notes FROM finance_receipt_payment WHERE receipt_id=91'),
                         [('unassigned',50,'Bestehende Zahlung')])
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM receipt_cancellation'),[(0,)])

    def test_0015_adds_planning_tables_and_preserves_existing_funding(self):
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as conn:
            conn.execute('DROP TABLE funding_detail')
            conn.execute('DROP TABLE cost_plan_import')
            conn.execute("UPDATE alembic_version SET version_num='0014'")
            conn.execute("INSERT INTO funding (id,name,expected,confirmed,received,notes) VALUES (7,'Altbestand',5000,3000,1000,'Bewilligung behalten')")
            conn.execute("INSERT INTO budget_line (code,category,title,estimate,kind,active,is_group,sort_order) VALUES ('ALT','Dach','Bestehende Planung',1234.56,'Fremdleistung',1,0,1)")
        self.setup_backup()
        result = schema_manager.upgrade_database()
        self.assertEqual(result['revision'], HEAD_REVISION)
        self.assertIsNotNone(result['backup'])
        self.assertEqual(self.db_rows('SELECT name,expected,confirmed,received,notes FROM funding'),
                         [('Altbestand',5000,3000,1000,'Bewilligung behalten')])
        self.assertEqual(self.db_rows('SELECT title,estimate FROM budget_line'), [('Bestehende Planung',1234.56)])
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM funding_detail'), [(0,)])
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM cost_plan_import'), [(0,)])

    def db_rows(self, sql):
        with sqlite3.connect(self.db) as conn:
            return conn.execute(sql).fetchall()

    def test_fresh_database_creates_tables_without_backup(self):
        result = schema_manager.upgrade_database()
        self.assertEqual(result['status'], 'upgraded')
        self.assertEqual(result['revision'], HEAD_REVISION)
        self.assertEqual(self.db_rows('SELECT version_num FROM alembic_version'), [(HEAD_REVISION,)])
        self.assertTrue(self.db_rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='finance_loan_drawdown'"))
        self.assertTrue(self.db_rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='finance_loan_drawdown_item'"))
        self.assertTrue(self.db_rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='finance_event_document'"))
        self.assertTrue(self.db_rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='finance_loan_usage'"))
        self.assertTrue(self.db_rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='receipt_cancellation_reversal'"))
        drawdown_columns={row[1]:row for row in self.db_rows('PRAGMA table_info(finance_loan_drawdown)')}
        self.assertTrue({'status','data_json','mapping_json','preview_name','submitted_at','confirmed_at'} <= set(drawdown_columns))
        self.assertEqual(drawdown_columns['event_id'][3],0)
        self.assertIn('payout_type',drawdown_columns)
        self.assertIn('document_type',[row[1] for row in self.db_rows('PRAGMA table_info(finance_loan_document)')])
        self.assertIn('drawdown_profile_json',[row[1] for row in self.db_rows('PRAGMA table_info(finance_loan)')])
        self.assertIn(('build_phase',),self.db_rows("SELECT name FROM sqlite_master WHERE type='table' AND name='build_phase'"))
        task_columns=[row[1] for row in self.db_rows('PRAGMA table_info(task)')]
        self.assertIn('phase_id',task_columns)
        self.assertIn('planned_end',task_columns)
        self.assertIn(('receipt',), self.db_rows("SELECT name FROM sqlite_master WHERE type='table' AND name='receipt'"))
        self.assertFalse(list(self.backups.glob('*.zip')))

    def test_idempotent_start_does_not_need_backup(self):
        schema_manager.upgrade_database()
        result = schema_manager.upgrade_database()
        self.assertEqual(result['status'], 'current')
        self.assertIsNone(result['backup'])

    def make_legacy_database(self):
        with sqlite3.connect(self.db) as conn:
            conn.execute('CREATE TABLE task (id INTEGER PRIMARY KEY, code TEXT)')
            conn.execute("INSERT INTO task (id,code) VALUES (41,'LEGACY')")
            conn.execute('CREATE TABLE cost_item (id INTEGER PRIMARY KEY, title TEXT)')
            conn.execute("INSERT INTO cost_item (id,title) VALUES (19,'alte Schätzung')")
        docs = self.root / 'private' / 'receipts'
        docs.mkdir(parents=True)
        (docs / 'rechnung.pdf').write_bytes(b'PDF legacy data')

    def test_legacy_database_preserved_and_backed_up(self):
        self.make_legacy_database()
        self.setup_backup()
        r = schema_manager.upgrade_database()
        self.assertEqual(r['status'], 'upgraded')
        self.assertEqual(self.db_rows('SELECT code FROM task WHERE id=41'), [('LEGACY',)])
        self.assertEqual(self.db_rows('SELECT title FROM cost_item WHERE id=19'), [('alte Schätzung',)])
        self.assertIn('contractor_id', [row[1] for row in self.db_rows('PRAGMA table_info(task)')])
        self.assertIn('selected', [row[1] for row in self.db_rows('PRAGMA table_info(cost_item)')])
        info = backup_manager.verify_backup(Path(r['backup']))
        self.assertIn('private/receipts/rechnung.pdf', info['files'])
        self.assertEqual(self.db_rows('SELECT version_num FROM alembic_version'), [(HEAD_REVISION,)])

    def test_existing_database_without_backup_target_is_untouched(self):
        self.make_legacy_database()
        with self.assertRaises(ValueError):
            schema_manager.upgrade_database()
        self.assertEqual(self.db_rows('SELECT code FROM task'), [('LEGACY',)])
        self.assertEqual(self.db_rows("SELECT name FROM sqlite_master WHERE type='table' AND name='alembic_version'"), [])

    def test_unavailable_sync_folder_blocks_upgrade(self):
        self.make_legacy_database()
        self.setup_backup()
        self.backups.rename(self.root / 'gone')
        with self.assertRaises(ValueError):
            schema_manager.upgrade_database()
        self.assertEqual(self.db_rows('SELECT code FROM task'), [('LEGACY',)])

    def test_future_revision_blocks_downgrade(self):
        with sqlite3.connect(self.db) as conn:
            conn.execute('CREATE TABLE alembic_version (version_num TEXT PRIMARY KEY)')
            conn.execute("INSERT INTO alembic_version VALUES ('2099_future_version')")
        with self.assertRaises(RuntimeError):
            schema_manager.upgrade_database()

    def test_upgrade_from_previous_version_keeps_paid_receipt(self):
        self.setup_backup()
        schema_manager.upgrade_database()
        with sqlite3.connect(self.db) as con:
            con.execute("INSERT INTO receipt (digest,original_name,stored_name,supplier,document_date,status,paid_amount,gross_amount,category,kind,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        ('a'*64,'rechnung.pdf','alt.pdf','Sanitärfirma','2026-10-21','Gebucht',100,200,'Sanitär','Rechnung','2026-10-22 12:00:00'))
            con.execute("UPDATE alembic_version SET version_num = '0001'")
            con.execute("DROP TABLE finance_receipt_payment")
            con.execute("DROP TABLE finance_event")
            con.execute("DROP TABLE finance_equity")
            con.execute("DROP TABLE finance_loan")
        state = schema_manager.upgrade_database()
        self.assertEqual(state['status'], 'upgraded')
        self.assertIsNotNone(state['backup'])
        self.assertEqual(self.db_rows('SELECT supplier,paid_amount,gross_amount FROM receipt'), [('Sanitärfirma',100,200)])
        self.assertEqual(self.db_rows('SELECT version_num FROM alembic_version'), [(HEAD_REVISION,)])
        self.assertIn(('finance_loan',), self.db_rows("SELECT name FROM sqlite_master WHERE name='finance_loan'"))

    def test_reject_postgresql_in_mac_migrator(self):
        with patch.dict(os.environ, {'DATABASE_URL': 'postgresql://user:pass@localhost/test'}):
            with self.assertRaises(ValueError):
                schema_manager.upgrade_database()

    def test_reject_corrupt_database_before_backup(self):
        self.db.write_bytes(b'not sqlite')
        self.setup_backup()
        with self.assertRaises(sqlite3.DatabaseError):
            schema_manager.upgrade_database()
        self.assertFalse(list(self.backups.glob('*.zip')))


if __name__ == '__main__':
    unittest.main()


class OfferSchemaMigrationTests(unittest.TestCase):
    """A real file DB at Alembic revision 0002 remains intact after 0004."""

    def test_upgrade_preserves_existing_quotes_and_disables_legacy_preaccept_selections(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)/'app';root.mkdir()
            db_file=root/'sanierung.db';sync=Path(td)/'cloud';sync.mkdir()
            with sqlite3.connect(db_file) as con:
                con.execute('CREATE TABLE alembic_version (version_num TEXT PRIMARY KEY)')
                con.execute("INSERT INTO alembic_version VALUES ('0002')")
                con.execute('CREATE TABLE offer (id INTEGER PRIMARY KEY, status TEXT NOT NULL, vendor TEXT, net REAL, gross REAL, vat REAL)')
                con.execute("INSERT INTO offer (id,status,vendor) VALUES (1,'Angebot','Testfirma'),(2,'Angenommen','Andere Firma')")
                con.execute('CREATE TABLE cost_item (id INTEGER PRIMARY KEY, offer_id INTEGER, selected INTEGER, state TEXT, paid REAL, committed REAL)')
                con.execute("INSERT INTO cost_item VALUES (11,1,1,'Angebot',0,0),(12,2,1,'Beauftragt',0,300)")
            import backup_manager, schema_manager
            with (patch.dict(os.environ,{'DATABASE_URL':'sqlite:///'+str(db_file)}),
                  patch.object(backup_manager,'ROOT',root),
                  patch.object(backup_manager,'CONFIG_PATH',root/'backup_config.json')):
                backup_manager.configure(str(sync))
                result=schema_manager.upgrade_database()
                self.assertEqual(result['revision'],HEAD_REVISION)
                backup_manager.verify_backup(Path(result['backup']))
            with sqlite3.connect(db_file) as con:
                self.assertEqual(con.execute('SELECT version_num FROM alembic_version').fetchone()[0],HEAD_REVISION)
                offer_columns={row[1] for row in con.execute('PRAGMA table_info(offer)')}
                self.assertTrue({'category','budget_line_id','notes'} <= offer_columns)
                self.assertEqual(con.execute('SELECT vendor FROM offer WHERE id=1').fetchone()[0],'Testfirma')
                self.assertEqual(con.execute('SELECT selected,state FROM cost_item WHERE id=11').fetchone(),(0,'Alternative'))
                self.assertEqual(con.execute('SELECT selected,state,committed FROM cost_item WHERE id=12').fetchone(),(1,'Beauftragt',300))


class RetiredSpreadsheetMigrationTests(unittest.TestCase):
    def test_old_spreadsheet_tables_are_removed_but_budget_lines_survive(self):
        with tempfile.TemporaryDirectory() as td:
            project=Path(td)/'project';project.mkdir()
            db_file=project/'sanierung.db'
            sync=Path(td)/'cloud';sync.mkdir()
            import backup_manager, schema_manager
            with (patch.dict(os.environ, {'DATABASE_URL':'sqlite:///'+str(db_file)}),
                  patch.object(backup_manager,'ROOT',project),
                  patch.object(backup_manager,'CONFIG_PATH',project/'config.json')):
                schema_manager.upgrade_database()  # fresh at revision 0004
                with sqlite3.connect(db_file) as con:
                    con.execute("INSERT INTO budget_line (code, category, title, estimate, kind, active, is_group, sort_order) VALUES ('ABC','Elektro','Manueller Posten',153.2,'Fremdleistung',1,0,9)")
                    con.execute("ALTER TABLE budget_line ADD COLUMN marker TEXT")
                    con.execute("ALTER TABLE budget_line ADD COLUMN source_row INTEGER")
                    con.execute('CREATE TABLE historical_estimate (id INTEGER PRIMARY KEY, name TEXT)')
                    con.execute("INSERT INTO historical_estimate VALUES (1,'alte Vorlage')")
                    con.execute("INSERT INTO setting (key,value) VALUES ('excel_budget_initialized','1')")
                    con.execute("UPDATE alembic_version SET version_num='0003'")
                backup_manager.configure(str(sync))
                result=schema_manager.upgrade_database()
                self.assertEqual(result['revision'],HEAD_REVISION)
                self.assertTrue(Path(result['backup']).exists())
                with sqlite3.connect(db_file) as con:
                    cols={row[1] for row in con.execute('PRAGMA table_info(budget_line)')}
                    self.assertNotIn('marker',cols)
                    self.assertNotIn('source_row',cols)
                    self.assertEqual(con.execute("SELECT title,estimate FROM budget_line WHERE code='ABC'").fetchone(),('Manueller Posten',153.2))
                    self.assertFalse(con.execute("SELECT name FROM sqlite_master WHERE name='historical_estimate'").fetchall())
                    self.assertFalse(con.execute("SELECT value FROM setting WHERE key='excel_budget_initialized'").fetchall())
