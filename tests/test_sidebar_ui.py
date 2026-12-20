"""UI regression tests for the legacy schedule shell (the last Bootstrap page).

These tests intentionally avoid touching the SQLite database and uploaded files.
"""
import re
import unittest
from pathlib import Path
from jinja2 import Environment, FileSystemLoader

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / 'templates'
STATIC = ROOT / 'static'


class SidebarUITest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = Environment(loader=FileSystemLoader(TEMPLATES))

    def render(self, page):
        return self.env.get_template(page + '.html').render()

    def test_legacy_schedule_has_one_shared_navigation_and_topbar(self):
        content = self.render('index')
        self.assertEqual(content.count('id="phbSidebar"'), 1)
        self.assertEqual(content.count('class="phb-topbar"'), 1)
        self.assertEqual(content.count('id="phbMain"'), 1)
        self.assertIn('aria-label="Hauptnavigation"', content)
        self.assertIn('id="phbMenu"', content)
        self.assertIn('id="phbSidebarScrim"', content)
        self.assertIn('/static/shell.js', content)
        self.assertIn('/static/shell.css', content)
        self.assertIn('/static/vendor-bootstrap-5.3.6.min.css', content)
        self.assertNotIn('/logout', content)
        self.assertEqual(content.count('aria-current="page"'), 1)
        self.assertNotIn('← Zum Gantt-Plan', content)
    def test_navigation_has_one_central_master_data_and_backup_destination(self):
        rendered = self.render('index')
        for target in ('/', '/kosten', '/angebote', '/belege',
                       '/finanzierung', '/stammdaten', '/dokumente', '/daten'):
            self.assertIn('href="' + target + '"', rendered)
        self.assertNotIn('/kosten#kontakte', rendered)
        self.assertNotIn('/finanzierung#sicherung', rendered)
        self.assertNotIn('id="phbExports"', rendered)
    def test_existing_interactive_form_ids_are_unchanged(self):
        html = self.render('index')
        for identifier in ('projectStart', 'newTask', 'taskForm', 'gantt'):
            with self.subTest(id=identifier):
                self.assertIn('id="' + identifier + '"', html)
    def test_project_start_is_in_gantt_header_and_has_no_save_button(self):
        page=self.render('index')
        self.assertNotIn('id="saveStart"',page)
        header=page.split('class="gantt-panel-header"',1)[1].split('class="gantt-panel-actions"',1)[0]
        self.assertIn('id="projectStart"',header)
        script=(STATIC/'app.js').read_text()
        self.assertIn("$('projectStart').onblur=async",script)
        self.assertIn('input.value=before',script)
        self.assertNotIn('!await phaseFlow.cancel()',script)

    def test_schedule_chat_is_gated_and_history_collapsed_by_default(self):
        page=self.render('index')
        for marker in (
            'id="aiSchedulePanel" hidden',
            'id="initialScheduleDialog"',
            'id="openInitialSchedule"',
            'id="initialScheduleReady"',
            'id="initialScheduleGenerate"',
            'id="aiScheduleChatPanel" hidden',
            'id="scheduleHistoryDialog"',
            'id="scheduleChatApprove"',
            'id="scheduleChatReject"',
            '/static/schedule_chat.js'
        ):
            self.assertIn(marker,page)
        self.assertIn('/static/initial_schedule.js',page)
        js=(STATIC/'app.js').read_text()
        self.assertIn("project.tasks.length===0",js)
        self.assertIn("window.PHBAI?.connected()",js)
        initial=(STATIC/'initial_schedule.js').read_text()
        self.assertIn("'/api/ai/schedule/intake'",initial)
        self.assertIn("'/api/ai/schedule/suggest'",initial)
        self.assertIn('user_ready:userReady',initial)
        self.assertIn("dialog:'initialScheduleDialog'",initial)
        self.assertNotIn('id="aiScheduleNeeds"',page)
        assistant=(STATIC/'schedule_chat.js').read_text()
        self.assertIn("selection()",assistant)
        self.assertIn("confirm:approve",assistant)
        self.assertIn("openScheduleHistory",assistant)

    def test_floating_schedule_chat_toggle_closes_on_outside_click_and_escape(self):
        page=self.render('index')
        self.assertIn('id="scheduleChatFab"',page)
        self.assertIn('aria-controls="aiScheduleChatPanel"',page)
        self.assertIn('aria-expanded="false"',page)
        self.assertIn('aria-haspopup="dialog"',page)
        self.assertIn('id="aiScheduleChatPanel" hidden',page)
        self.assertIn('role="dialog" aria-modal="false"',page)
        self.assertIn('id="scheduleChatPreview" hidden',page)
        self.assertIn('id="scheduleHistoryDialog"',page)
        self.assertIn('href="/static/icons/ui-icons.svg#message-circle"',page)
        self.assertIn('id="message-circle"', (STATIC/'icons'/'ui-icons.svg').read_text())

        script=(STATIC/'schedule_chat.js').read_text()
        self.assertIn("fab.addEventListener('click'",script)
        self.assertIn("document.addEventListener('pointerdown'",script)
        self.assertIn("!panel.contains(event.target) && !fab.contains(event.target)",script)
        self.assertIn("event.key==='Escape'",script)
        self.assertIn("document.addEventListener('focusin'",script)
        self.assertIn("fab.setAttribute('aria-expanded',String(isOpen))",script)
        self.assertIn("fab.hidden=!canChat",script)
        self.assertIn("panel.hidden=!isOpen",script)
        self.assertIn("setPopoverOpen(false,true)",script)
        self.assertIn("pendingId",script)
        self.assertIn("scheduleChatApprove",script)

        css=(STATIC/'schedule_chat.css').read_text()
        self.assertIn(".schedule-chat-fab[aria-expanded=true]",css)
        self.assertIn(".schedule-chat-popover",css)
        self.assertIn("position:fixed",css)
        self.assertIn("calc(100vw - 24px)",css)
        self.assertIn("var(--ui-surface)",css)
        self.assertIn(".schedule-chat-fab",(STATIC/'ui.js').read_text())

    def test_chatgpt_planner_floats_outside_toolbar_only_when_connected(self):
        page=self.render('index')
        self.assertIn('id="scheduleChatFab"',page)
        self.assertIn('ChatGPT-Planung</span>',page)
        self.assertIn('id="scheduleChatClose"',page)
        self.assertIn('id="aiScheduleChatPanel" hidden',page)
        gantt_toolbar=page.index('id="openTaskList"')
        chat_button=page.index('id="scheduleChatFab"')
        self.assertLess(gantt_toolbar,chat_button)
        self.assertGreater(chat_button,page.index('<div class="ganttwrap"'))
        css=(STATIC/'schedule_chat.css').read_text()
        self.assertIn('.schedule-chat-fab[hidden]',css)
        self.assertIn('.schedule-chat-popover[hidden]',css)
        self.assertIn('body.phb-app.phb-page-zeitplan .schedule-chat-fab',css)
        self.assertIn('position:fixed;inset:auto 24px 24px auto',css)
        js=(STATIC/'schedule_chat.js').read_text()
        self.assertIn('panel.hidden=true;',js)
        self.assertIn('fab.hidden=true;',js)
        self.assertIn("scheduleChatClose').addEventListener('click'",js)
        self.assertNotIn("scheduleHistoryDetails').addEventListener",js)
        self.assertIn('historyFlow.open()',js)

    def test_ocr_image_installs_german_language_data(self):
        docker=(ROOT/'Dockerfile').read_text()
        self.assertIn('PHB_OCR_IMAGE=',docker)
        self.assertIn('tesseract-ocr-deu',docker)
        self.assertIn('poppler-utils',docker)
        self.assertIn('grep -qx deu',docker)
    def test_schedule_chat_can_reference_project_documents(self):
        schedule=self.render('index')
        self.assertIn('id="scheduleChatDocuments"',schedule)
        script=(STATIC/'schedule_chat.js').read_text()
        self.assertIn('document_ids:[...selectedDocuments]',script)
    def test_company_assignment_searchable_accordion_without_close_x(self):
        page=self.render('index')
        self.assertIn('id="companyProposalsDialog"',page)
        self.assertIn('id="companySearch"',page)
        self.assertIn('id="companySearchCount"',page)
        self.assertIn('id="companySelectionCount"',page)
        self.assertIn('id="companyProposalsCancel"',page)
        self.assertIn('id="companyProposalsApply"',page)
        self.assertNotIn('id="companyProposalsClose"',page)
        js=(STATIC/'app.js').read_text()
        self.assertIn('<details class="company-task-group"',js)
        self.assertIn('class="company-task-summary"',js)
        self.assertIn('data-company-group',js)
        self.assertIn('data-task-search',js)
        self.assertIn("companySearch').addEventListener('input',filterCompanies)",js)
        self.assertIn('function filterCompanyTasks(group)',js)
        self.assertIn('other.checked=false',js)
        self.assertIn('updateCompanySelectionCounts()',js)
        self.assertIn("companyProposalsCancel').onclick=",js)
        self.assertNotIn("companyProposalsClose').onclick",js)
        css=(STATIC/'style.css').read_text()
        self.assertIn('.company-task-group[hidden]',css)
        self.assertIn('.company-task-choice[hidden]',css)
        self.assertIn('.company-task-choices{',css)

    def test_schedule_task_dialog_has_no_close_x_and_worker_stays_network_first(self):
        plan=self.render('index')
        self.assertIn('id="complete"',plan)
        self.assertNotIn('id="close" title="Schließen"',plan)
        worker=(STATIC/'sw.js').read_text()
        self.assertIn('event.respondWith(fetch(event.request)',worker)
    def test_global_import_progress_and_review_notifications_are_available_on_legacy_schedule(self):
        html=self.render('index')
        self.assertEqual(html.count('id="phbImportCenter"'),1)
        self.assertEqual(html.count('id="phbImportToast"'),1)
        self.assertEqual(html.count('src="/static/import_jobs.js"'),1)
        topbar=html.index('class="phb-topbar-right"')
        self.assertLess(topbar,html.index('id="phbImportCenter"'))
        self.assertLess(html.index('id="phbThemeMode"'),html.index('id="phbChatGPTButton"'))
        self.assertLess(html.index('id="phbChatGPTButton"'),html.index('id="phbImportCenter"'))
        self.assertNotIn('Privater Betrieb',html)
        script=(STATIC/'import_jobs.js').read_text()
        self.assertIn('review_url',script)
        self.assertIn('/api/import-jobs',script)
        self.assertIn('Notification.permission',script)
        self.assertIn("'phbImportDismissAll'",script)
        self.assertIn("'/api/import-jobs/'+id+'/dismiss'",script)
    def test_task_list_and_history_are_on_demand_and_do_not_take_page_space(self):
        page=self.render('index')
        self.assertIn('id="openTaskList"',page)
        self.assertIn('id="taskListDialog"',page)
        self.assertIn('id="openScheduleHistory"',page)
        self.assertIn('id="scheduleHistoryDialog"',page)
        self.assertNotIn('<section class="panel tablepanel">',page)
        js=(STATIC/'app.js').read_text()
        self.assertIn('taskListFlow.open()',js)
        history=(STATIC/'schedule_chat.js').read_text()
        self.assertIn('historyFlow.open()',history)

    def test_pwa_cache_includes_offline_shell_and_never_api_or_html(self):
        worker = (STATIC / 'sw.js').read_text()
        for static_path in ('/static/shell.css', '/static/shell.js',
                            '/static/vendor-bootstrap-5.3.6.min.css',
                            '/static/icons/ui-icons.svg', '/static/schedule_chat.js'):
            self.assertIn(static_path, worker)
        for cached in re.findall(r"'(/static/[^'?]+)", worker):
            if not cached.startswith('/static/react/'):  # cached assets must still exist
                self.assertTrue((ROOT / cached.lstrip("/")).is_file(), cached)
        self.assertNotIn("'/api/", worker)
        self.assertIn("url.pathname.startsWith('/static/')", worker)
    def test_bundle_contains_license_and_no_remote_dependencies(self):
        css = (STATIC / 'vendor-bootstrap-5.3.6.min.css').read_text()
        self.assertIn('Bootstrap  v5.3.6', css)
        self.assertIn('MIT', (STATIC / 'vendor-bootstrap-LICENSE.txt').read_text())
        shell = (STATIC / 'shell.js').read_text()
        self.assertNotIn('fetch(', shell)
        self.assertIn("'Escape'", shell)
        self.assertIn('phb-nav-open', shell)
        self.assertIn('aria-current', shell)
        html = self.render('index')
        # Navigational links to an official account settings page are fine.
        # Only remote static dependencies (CDNs, scripts, CSS, images) are banned.
        self.assertNotRegex(html, r'<script[^>]*src="https?://')
        self.assertNotRegex(html, r'<link[^>]*href="https?://')
        self.assertNotRegex(html, r'<img[^>]*src="https?://')


if __name__ == '__main__':
    unittest.main()
