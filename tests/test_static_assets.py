"""Static contracts after the classic pages were removed: React renders every page."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / 'static'


class StaticAssetTests(unittest.TestCase):
    def test_no_server_rendered_pages_or_bootstrap_remain(self):
        self.assertFalse((ROOT / 'templates').exists() and any((ROOT / 'templates').iterdir()))
        self.assertEqual(list(STATIC.glob('vendor-bootstrap*')), [])
        for removed in ('app.js', 'shell.js', 'ui.js', 'embed.js', 'phb-workflow.js'):
            self.assertFalse((STATIC / removed).exists(), removed)

    def test_only_the_retired_service_worker_is_plain_javascript(self):
        # Browser code is TypeScript in frontend/src and reaches static/ only through the build.
        self.assertEqual([path.name for path in STATIC.glob('*.js')], ['sw.js'])

    def test_print_pages_load_the_built_display_script(self):
        companion = (ROOT / 'project_companion.py').read_text()
        self.assertEqual(companion.count('<script type="module" src="/static/react/print.js">'), 2)
        self.assertNotIn('/static/presentation.js', companion)
        self.assertTrue((STATIC / 'react' / 'print.js').is_file())
        config = (ROOT / 'frontend' / 'vite.config.ts').read_text()
        self.assertIn("print: 'src/runtime/print.ts'", config)

    def test_react_index_has_no_remote_dependencies(self):
        html = (STATIC / 'react' / 'index.html').read_text()
        self.assertNotRegex(html, r'<script[^>]*src="https?://')
        self.assertNotRegex(html, r'<link[^>]*href="https?://')
        self.assertNotRegex(html, r'<img[^>]*src="https?://')

    def test_retired_service_worker_clears_caches_and_unregisters(self):
        worker = (STATIC / 'sw.js').read_text()
        self.assertIn('caches.delete(key)', worker)
        self.assertIn('self.registration.unregister()', worker)
        self.assertNotIn("addEventListener('fetch'", worker)

    def test_ci_checks_only_existing_scripts(self):
        pipeline = (ROOT / '.github/workflows/tests.yml').read_text()
        for script in re.findall(r'node (?:--check |--test )?((?:static|tests)/[\w./-]+\.c?js)', pipeline):
            self.assertTrue((ROOT / script).is_file(), script)

    def test_ocr_image_installs_german_language_data(self):
        docker = (ROOT / 'Dockerfile').read_text()
        self.assertIn('PHB_OCR_IMAGE=', docker)
        self.assertIn('tesseract-ocr-deu', docker)
        self.assertIn('poppler-utils', docker)
        self.assertIn('grep -qx deu', docker)


if __name__ == '__main__':
    unittest.main()
