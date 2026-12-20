"""The new app frame and retained workflows share authenticated server APIs."""
import unittest
from pathlib import Path
from app import app

class ReactUITest(unittest.TestCase):
    def test_browser_routes_serve_built_react_app(self):
        client=app.test_client()
        for path in ('/','/kosten','/angebote','/belege','/finanzierung','/energieplanung','/stammdaten','/dokumente','/daten','/aufgaben'):
            with self.subTest(path=path):
                response=client.get(path)
                self.assertEqual(response.status_code,200)
                self.assertIn('id="root"',response.text)
                self.assertIn('/static/react/assets/',response.text)
                self.assertNotIn('id="phbSidebar"',response.text)
                self.assertIn('no-store',response.headers['Cache-Control'])

    def test_legacy_schedule_remains_available_without_nested_app_frame(self):
        response=app.test_client().get('/?_classic=1&_embedded=1')
        self.assertIn('id="gantt"',response.text)
        self.assertNotIn('id="root"',response.text)
        self.assertIn('/static/embed.js',response.text)
        self.assertIn('/static/embed.css',response.text)
    def test_classic_pages_are_gone_and_embed_bridge_stays_safe(self):
        client=app.test_client()
        for path in ('/kosten','/angebote','/belege','/finanzierung','/stammdaten','/dokumente','/daten'):
            with self.subTest(path=path):
                self.assertIn('id="root"',client.get(path+'?_classic=1').text)
        self.assertIn('id="phbSidebar"',client.get('/?_classic=1').text)
        source=(Path(__file__).resolve().parents[1]/'static/embed.js').read_text()
        self.assertNotIn('new Proxy',source)
        self.assertNotIn('eval(',source)