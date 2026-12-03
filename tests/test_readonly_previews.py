"""Pure planning previews must not acquire the global write lock or persist edits."""
import os,unittest
from unittest.mock import patch
os.environ['DATABASE_URL']='sqlite:///:memory:'
import app as b

class ReadOnlyPreviewTest(unittest.TestCase):
    def test_calendar_and_scenario_preview_use_no_write_lock(self):
        with b.app.app_context():
            b.db.session.remove();b.db.drop_all();b.initialize();client=b.app.test_client()
            row=client.post('/api/finance-scenarios',json={'title':'Unveränderte Planung'}).json['scenario']
            path='/api/finance-scenarios/'+str(row['id'])
            body=dict(revision=row['revision'],title='Nur Vorschau',notes='',reserve=row['data']['reserve'],lines=[])
            with patch('request_safety.sqlite_write_lock') as lock:
                self.assertEqual(client.post('/api/calendar-hours/preview',json=dict(start_date='2026-12-03',end_date='2026-12-03',all_day=True)).status_code,200)
                self.assertEqual(client.post(path+'/preview',json=body).status_code,200)
                lock.assert_not_called()
            self.assertEqual(client.get(path).json['scenario']['title'],row['title'])
            self.assertEqual(client.get(path).json['scenario']['revision'],row['revision'])
            b.db.session.remove();b.db.drop_all()
