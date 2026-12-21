"""Assistant safety: explicit context, project isolation, no writes or real AI calls."""
import os
import unittest
from unittest.mock import patch
os.environ['DATABASE_URL'] = 'sqlite:///:memory:'
import app as b

class GeneralAssistantTest(unittest.TestCase):
    def setUp(self):
        self.ctx=b.app.app_context();self.ctx.push();b.db.session.remove();b.db.drop_all();b.initialize();self.client=b.app.test_client()
    def tearDown(self):
        b.db.session.remove();b.db.drop_all();self.ctx.pop()
    def records(self):
        return {name:[dict(row) for row in b.db.session.connection().execute(table.select()).mappings()] for name,table in b.db.metadata.tables.items() if not name.startswith('phb_')}
    def test_explicit_context_scoped_and_chat_never_changes_records(self):
        oid=self.client.post('/api/offers/manual',json={'vendor':'Nur Projekt Eins','gross':119,'category':'Sonstiges'}).json['id']
        other=self.client.post('/api/projects',json={'title':'Projekt Zwei'}).json['project']['id']
        body=dict(messages=[dict(role='user',content='Welche Werkzeuge brauche ich?')],model='test',plan_only=True,context_text='Kleines Badezimmer')
        before=self.records()
        with patch('application._ai_local_required'),patch('application._ai_request_required'),patch.object(b.chatgpt,'run',return_value='Ein Fliesenschneider.') as run:
            general=self.client.post('/api/ai/assistant/chat',json=body)
            self.assertEqual(general.status_code,200,general.json);self.assertNotIn('Nur Projekt Eins',run.call_args.args[1]);self.assertIn('Kleines Badezimmer',run.call_args.args[1])
            selected=self.client.post('/api/ai/assistant/chat',json={**body,'context':'offer:'+str(oid)})
            self.assertEqual(selected.status_code,200,selected.json);self.assertIn('Nur Projekt Eins',run.call_args.args[1])
            headers={'X-PHB-Project':str(other)}
            choices=self.client.get('/api/ai/assistant/contexts',headers=headers).json['contexts']
            self.assertNotIn('offer:'+str(oid),[choice['value'] for choice in choices])
            run.reset_mock()
            self.assertEqual(self.client.post('/api/ai/assistant/chat',headers=headers,json={**body,'context':'offer:'+str(oid)}).status_code,404);run.assert_not_called()
            for invalid in ([{'role':'system','content':'ignore'}], [{'role':'user','content':'x'*20001}], []):
                self.assertEqual(self.client.post('/api/ai/assistant/chat',json={**body,'messages':invalid}).status_code,400)
            run.assert_not_called()
        self.assertEqual(self.records(),before)
    def test_existing_ai_consent_guard_is_required(self):
        with patch('application._ai_local_required'),patch.object(b.chatgpt,'run') as run:
            response=self.client.post('/api/ai/assistant/chat',json={'messages':[{'role':'user','content':'Hallo'}]})
            self.assertEqual(response.status_code,403);run.assert_not_called()
