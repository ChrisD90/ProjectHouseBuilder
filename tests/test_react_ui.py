"""Flask serves the built React app for every browser route."""
import unittest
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

    def test_classic_mode_is_gone_and_legacy_deep_links_open_react(self):
        client=app.test_client()
        for path in ('/?_classic=1','/?legacy_schedule=1','/?task_id=1','/?phase_id=1','/kosten?_classic=1&_embedded=1'):
            with self.subTest(path=path):
                response=client.get(path)
                self.assertEqual(response.status_code,200)
                self.assertIn('id="root"',response.text)
                self.assertNotIn('id="phbSidebar"',response.text)
