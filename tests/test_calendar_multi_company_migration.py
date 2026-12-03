"""Migrate actual legacy SQLite constraints/data, keeping IDs and working old backups."""
import importlib.util
import unittest
from pathlib import Path
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

class CalendarMultiCompanyMigrationTest(unittest.TestCase):
    def test_legacy_rows_survive_and_new_companies_can_share_a_day(self):
        spec=importlib.util.spec_from_file_location('calendar_multi_migration',Path(__file__).parents[1]/'migrations/versions/0049_calendar_multiple_companies.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        engine=sa.create_engine('sqlite:///:memory:')
        with engine.begin() as c:
            for sql in (
                'CREATE TABLE contractor (id INTEGER PRIMARY KEY)',
                'CREATE TABLE calendar_event (id INTEGER PRIMARY KEY)',
                'CREATE TABLE time_entry (id INTEGER PRIMARY KEY)',
                'CREATE TABLE calendar_event_company (id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL UNIQUE REFERENCES calendar_event(id), contractor_id INTEGER NOT NULL REFERENCES contractor(id), project_id INTEGER NOT NULL)',
                'CREATE TABLE calendar_company_time (id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES calendar_event(id), entry_id INTEGER NOT NULL UNIQUE REFERENCES time_entry(id), worked_on DATE NOT NULL, flat_rate BOOLEAN NOT NULL, project_id INTEGER NOT NULL, CONSTRAINT uq_calendar_company_day UNIQUE(event_id,worked_on))',
                'INSERT INTO contractor VALUES (1),(2)', 'INSERT INTO calendar_event VALUES (7)', 'INSERT INTO time_entry VALUES (9),(10)',
                'INSERT INTO calendar_event_company VALUES (5,7,1,1)',
                "INSERT INTO calendar_company_time VALUES (3,7,9,'2026-12-03',1,1)",
            ):c.execute(sa.text(sql))
            with Operations.context(MigrationContext.configure(c,opts={'render_as_batch':True})):module.upgrade()
            row=c.execute(sa.text('SELECT * FROM calendar_company_time')).mappings().one()
            self.assertEqual((row['id'],row['event_id'],row['entry_id'],row['contractor_id']),(3,7,9,1))
            self.assertEqual(c.execute(sa.text('SELECT id FROM calendar_event_company')).scalar(),5)
            c.execute(sa.text('INSERT INTO calendar_event_company VALUES (6,7,2,1)'))
            c.execute(sa.text("INSERT INTO calendar_company_time (id,event_id,entry_id,worked_on,flat_rate,project_id,contractor_id) VALUES (4,7,10,'2026-12-03',1,1,2)"))
            with Operations.context(MigrationContext.configure(c,opts={'render_as_batch':True})):module.upgrade()
            self.assertEqual(c.execute(sa.text('SELECT COUNT(*) FROM calendar_company_time')).scalar(),2)
        engine.dispose()
