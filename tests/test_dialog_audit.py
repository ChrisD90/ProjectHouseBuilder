"""Cross-page dialog and workflow invariants; no database or NAS required."""
import re
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
TEMPLATES=ROOT/'templates'
STATIC=ROOT/'static'
PAGES=('index',)  # the legacy schedule is the last server-rendered page


class DialogAuditTests(unittest.TestCase):
    def test_every_named_dialog_has_a_resolvable_accessible_title(self):
        for page in PAGES:
            html=(TEMPLATES/(page+'.html')).read_text(encoding='utf-8')
            dialogs=list(re.finditer(r'<dialog\b[^>]*>',html))
            self.assertTrue(dialogs,page)
            ids=set(re.findall(r'\bid="([^"]+)"',html))
            for dialog in dialogs:
                tag=dialog.group()
                with self.subTest(page=page,dialog=tag):
                    self.assertRegex(tag,r'\bid="[^"]+"')
                    match=re.search(r'\baria-labelledby="([^"]+)"',tag)
                    self.assertIsNotNone(match,tag)
                    self.assertIn(match.group(1),ids)

    def test_hidden_attribute_always_wins_over_css_display_rules(self):
        css=(STATIC/'ui.css').read_text(encoding='utf-8')
        self.assertIn('body.phb-app [hidden]{display:none!important}',css)
        page=(TEMPLATES/'index.html').read_text(encoding='utf-8')
        self.assertIn('id="scheduleChatFab"',page)
        self.assertIn('id="aiScheduleChatPanel" hidden',page)



if __name__=='__main__':
    unittest.main()
