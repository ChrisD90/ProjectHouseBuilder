"""Offer page paths in page order, with the exact payloads the native offer pages send.

Amounts and positions arrive as plain decimal strings, positions keep their ids, and the
metadata form sends its amounts token. Every refused step must leave the data unchanged.
"""
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ['DATABASE_URL'] = 'sqlite:///:memory:'
from app import app, db, initialize, CostItem, Contractor
from sqlalchemy import select


def parsed_offer():
    return {'filename': 'elektro.pdf', 'family': 'Andere', 'vendor': 'Elektro Muster', 'number': 'EL-1',
            'issued': '22.10.2026', 'expires': '', 'gross': 238.0, 'net': 200.0, 'vat': 38.0, 'tax_rate': 19.0,
            'reconciled': False, 'warnings': ['Maschinell gelesen, prüfen'], 'groups': [],
            'positions': [{'number': '1', 'description': 'Leitungen', 'quantity': 2, 'unit': 'Stk.', 'unit_price': 50.0,
                           'net_amount': 100.0, 'optional_amount': None, 'optional': False, 'section': 'Elektro', 'page': 1},
                          {'number': '2', 'description': 'Dosen', 'quantity': 1, 'unit': 'Stk.', 'unit_price': 100.0,
                           'net_amount': 100.0, 'optional_amount': None, 'optional': False, 'section': 'Elektro', 'page': 1}]}


class OfferPageWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.ctx = app.app_context(); self.ctx.push()
        db.session.remove(); db.drop_all(); initialize()
        self.client = app.test_client()
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        files = Path(temp.name)
        started = patch('application.DOCUMENT_ROOT', files); started.start(); self.addCleanup(started.stop)
        self.company = Contractor(name='Elektro Muster', trade='Elektro'); db.session.add(self.company); db.session.commit()

    def tearDown(self):
        db.session.remove(); db.drop_all(); self.ctx.pop()

    def offer(self, ident):
        return next(o for o in self.client.get('/api/offers').json['offers'] if o['id'] == ident)

    def positions(self, offer):
        text = lambda value: '' if value is None else str(value)
        return [{'id': p['id'], 'number': p['number'], 'description': p['description'], 'section': p['section'] or '',
                 'quantity': text(p['quantity']), 'unit': p['unit'] or '', 'unit_price': text(p['unit_price']),
                 'net_amount': text(p['net_amount']), 'optional_amount': text(p['optional_amount']), 'page': text(p['page']),
                 'optional': p['optional'], 'own_work': p['own_work']} for p in offer['positions']]

    def pdf(self, marker=b''):
        from pypdf import PdfWriter
        writer = PdfWriter(); writer.add_blank_page(width=595, height=842)
        if marker: writer.add_metadata({'/Subject': marker.decode()})
        stream = io.BytesIO(); writer.write(stream)
        return stream.getvalue()

    def test_manual_offer_edit_positions_accept_complete_and_reverse(self):
        created = self.client.post('/api/offers/manual', json={
            'contractor_id': str(self.company.id), 'gross': '1190', 'amount_tax_rate': '19', 'net': '1000', 'vat': '190',
            'category': 'Elektro', 'budget_line_id': '', 'number': 'M-1', 'issued': '2026-11-01', 'expires': '', 'notes': ''})
        self.assertEqual(created.status_code, 201, created.json)
        ident = created.json['id']; offer = self.offer(ident)
        listing = self.client.get('/api/offers').json
        self.assertLessEqual({'offers', 'payment_totals', 'draft_versions', 'categories'}, set(listing))
        self.assertEqual((offer['status'], offer['vendor'], offer['gross']), ('Angebot', 'Elektro Muster', 1190))

        # The metadata form sends its amounts token; a stale token is refused without changes.
        stale = self.client.patch(f'/api/offers/{ident}/draft', json={'notes': 'alt', 'amounts_token': 'veraltet'})
        self.assertEqual(stale.status_code, 409)
        saved = self.client.patch(f'/api/offers/{ident}/draft', json={
            'contractor_id': str(self.company.id), 'category': 'Elektro', 'number': 'M-1', 'issued': '2026-11-01',
            'expires': '2026-12-31', 'gross': '1190', 'net': '1000', 'vat': '190', 'amount_tax_rate': '19',
            'notes': 'Geprüft', 'amounts_token': offer['positions_token']})
        self.assertEqual(saved.status_code, 200, saved.json)
        self.assertEqual((saved.json['offer']['notes'], saved.json['offer']['expires']), ('Geprüft', '2026-12-31'))
        mismatch = self.client.patch(f'/api/offers/{ident}/draft', json={
            'gross': '1190', 'net': '1000', 'vat': '100', 'amount_tax_rate': '19',
            'amounts_token': saved.json['offer']['positions_token']})
        self.assertEqual(mismatch.status_code, 400)
        self.assertEqual(self.offer(ident)['vat'], 190)

        # Positions dialog: the stored row keeps its id, a new row has none, totals follow.
        offer = self.offer(ident); rows = self.positions(offer)
        rows[0].update(net_amount='800', unit_price='800', description='Installation')
        rows.append({'number': '2', 'description': 'Zählerschrank', 'section': '', 'quantity': '2', 'unit': 'Stk.',
                     'unit_price': '150', 'net_amount': '300', 'optional_amount': '', 'page': '', 'optional': False, 'own_work': True})
        rows.append({'number': '3', 'description': 'Option', 'section': '', 'quantity': '', 'unit': '', 'unit_price': '',
                     'net_amount': '', 'optional_amount': '50', 'page': '', 'optional': True, 'own_work': False})
        stale = self.client.put(f'/api/offers/{ident}/positions', json={'positions': rows, 'tax_rate': '19', 'vat': '', 'positions_token': 'alt'})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(len(self.offer(ident)['positions']), 1)
        put = self.client.put(f'/api/offers/{ident}/positions', json={'positions': rows, 'tax_rate': '19', 'vat': '', 'positions_token': offer['positions_token']})
        self.assertEqual(put.status_code, 200, put.json)
        offer = put.json['offer']
        self.assertEqual((offer['net'], offer['vat'], offer['gross']), (1100, 209, 1309))
        self.assertEqual(offer['positions'][0]['id'], rows[0]['id'])
        self.assertEqual(offer['diy_estimate']['selected_gross'], 357)
        manual = self.positions(offer)
        put = self.client.put(f'/api/offers/{ident}/positions', json={'positions': manual, 'tax_rate': 'manual', 'vat': '100', 'positions_token': offer['positions_token']})
        self.assertEqual(put.status_code, 200, put.json)
        self.assertEqual((put.json['offer']['vat'], put.json['offer']['gross']), (100, 1200))
        offer = put.json['offer']

        # Acceptance without confirmation takes the offer total exactly; the status is fixed then.
        missing = self.client.post(f'/api/offers/{ident}/accept', data={'mode': 'offer'})
        self.assertEqual(missing.status_code, 400)
        accepted = self.client.post(f'/api/offers/{ident}/accept', data={'mode': 'offer', 'confirm': 'true'})
        self.assertEqual(accepted.status_code, 201, accepted.json)
        self.assertEqual(accepted.json['offer']['agreed_gross'], 1200)
        self.assertEqual(len(db.session.scalars(select(CostItem).where(CostItem.offer_id == ident)).all()), 1)
        self.assertEqual(self.client.patch(f'/api/offers/{ident}', json={'status': 'Abgelehnt'}).status_code, 409)
        self.assertEqual(self.client.post(f'/api/offers/{ident}/accept', data={'mode': 'offer', 'confirm': 'true'}).status_code, 409)
        self.assertFalse(self.offer(ident)['can_delete'])

        # Changed positions of an accepted order keep its binding value.
        offer = self.offer(ident); rows = self.positions(offer); rows[1]['net_amount'] = '400'; rows[1]['unit_price'] = '200'
        put = self.client.put(f'/api/offers/{ident}/positions', json={'positions': rows, 'tax_rate': '19', 'vat': '', 'positions_token': offer['positions_token']})
        self.assertEqual(put.status_code, 200, put.json)
        self.assertEqual((put.json['offer']['gross'], put.json['offer']['agreed_gross']), (1428, 1200))

        # Payment completion needs the exact confirmation body and is reversible.
        self.assertEqual(self.client.post(f'/api/offers/{ident}/payment-completion', json={'completed': True}).status_code, 400)
        done = self.client.post(f'/api/offers/{ident}/payment-completion', json={'completed': True, 'confirm': True})
        self.assertTrue(done.json['offer']['payment_completed'])
        undone = self.client.post(f'/api/offers/{ident}/payment-completion', json={'completed': False, 'confirm': True})
        self.assertFalse(undone.json['offer']['payment_completed'])

        # Reversal returns the offer to the comparison and removes its cost item.
        self.assertEqual(self.client.post(f'/api/offers/{ident}/reverse-acceptance', json={}).status_code, 400)
        reversed_ = self.client.post(f'/api/offers/{ident}/reverse-acceptance', json={'confirm': True})
        self.assertEqual(reversed_.status_code, 200, reversed_.json)
        self.assertEqual(self.offer(ident)['status'], 'Angebot')
        self.assertEqual(db.session.scalars(select(CostItem).where(CostItem.offer_id == ident)).all(), [])

        # A confirmation upload fixes a different agreed value and keeps the quoted total.
        confirmed = self.client.post(f'/api/offers/{ident}/accept', data={
            'mode': 'confirmation', 'confirm': 'true', 'agreed_gross': '1300',
            'confirmation': (io.BytesIO(self.pdf()), 'bestaetigung.pdf')}, content_type='multipart/form-data')
        self.assertEqual(confirmed.status_code, 201, confirmed.json)
        self.assertEqual((confirmed.json['offer']['agreed_gross'], confirmed.json['offer']['gross']), (1300, 1428))

    def test_pdf_draft_review_promote_reject_relist_and_delete(self):
        with patch('services.offers._analyse_pdf_offer', return_value=(parsed_offer(), 'Elektro Muster Leitungen')):
            imported = self.client.post('/api/offers/import', data={'file': (io.BytesIO(self.pdf()), 'elektro.pdf')}, content_type='multipart/form-data')
        self.assertIn(imported.status_code, (200, 201), imported.json)
        ident = imported.json.get('id') or imported.json['offer']['id']
        offer = self.offer(ident)
        self.assertEqual((offer['status'], offer['warnings']), ('Entwurf', ['Maschinell gelesen, prüfen']))
        self.assertTrue(offer['can_delete'])

        # The review saves fields and positions together; a bad amount leaves everything as it was.
        rows = self.positions(offer); rows[1]['net_amount'] = 'abc'
        bad = self.client.patch(f'/api/offers/{ident}/draft', json={'contractor_id': str(self.company.id), 'category': 'Elektro', 'positions': rows})
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(len(self.offer(ident)['positions']), 2)
        rows = self.positions(offer); rows.pop()
        rows.append({'number': '3', 'description': 'Neue Leitung', 'section': '', 'quantity': '1', 'unit': '', 'unit_price': '100',
                     'net_amount': '100', 'optional_amount': '', 'page': '', 'optional': False, 'own_work': False})
        draft = self.client.patch(f'/api/offers/{ident}/draft', json={
            'contractor_id': str(self.company.id), 'gross': '238', 'amount_tax_rate': '19', 'net': '200', 'vat': '38',
            'category': 'Elektro', 'budget_line_id': '', 'number': 'EL-1', 'issued': '2026-10-22', 'expires': '', 'notes': '', 'positions': rows})
        self.assertEqual(draft.status_code, 200, draft.json)
        self.assertEqual([p['description'] for p in draft.json['offer']['positions']], ['Leitungen', 'Neue Leitung'])

        promoted = self.client.patch(f'/api/offers/{ident}', json={'status': 'Angebot'})
        self.assertEqual(promoted.status_code, 200, promoted.json)
        locked = self.client.patch(f'/api/offers/{ident}/draft', json={'positions': self.positions(self.offer(ident))})
        self.assertEqual(locked.status_code, 409)
        self.assertEqual(self.client.patch(f'/api/offers/{ident}', json={'status': 'Abgelehnt'}).status_code, 200)
        self.assertEqual(self.client.patch(f'/api/offers/{ident}', json={'status': 'Angebot'}).status_code, 200)
        offer = self.offer(ident)
        self.assertFalse(offer['can_delete'])
        self.assertEqual(self.client.delete(f'/api/offers/{ident}').status_code, 409)

        # A fresh draft can be deleted together with its original.
        with patch('services.offers._analyse_pdf_offer', return_value=(parsed_offer(), 'anders')):
            second = self.client.post('/api/offers/import', data={'file': (io.BytesIO(self.pdf(b'zwei')), 'zwei.pdf')}, content_type='multipart/form-data')
        other = second.json.get('id') or second.json['offer']['id']
        self.assertEqual(self.client.delete(f'/api/offers/{other}').status_code, 200)
        self.assertEqual([o['id'] for o in self.client.get('/api/offers').json['offers']], [ident])

    def test_own_work_selection_and_attachments_from_the_offer_page(self):
        created = self.client.post('/api/offers/manual', json={'contractor_id': str(self.company.id), 'gross': '238', 'amount_tax_rate': '19',
                                                               'net': '200', 'vat': '38', 'category': 'Elektro'})
        ident = created.json['id']; offer = self.offer(ident)
        rows = self.positions(offer); rows[0].update(net_amount='100', unit_price='100')
        rows.append({'number': '2', 'description': 'Schlitze', 'section': '', 'quantity': '1', 'unit': '', 'unit_price': '100',
                     'net_amount': '100', 'optional_amount': '', 'page': '', 'optional': False, 'own_work': False})
        offer = self.client.put(f'/api/offers/{ident}/positions', json={'positions': rows, 'tax_rate': '19', 'vat': '', 'positions_token': offer['positions_token']}).json['offer']
        second = offer['positions'][1]['id']
        self.assertEqual(self.client.patch(f'/api/offers/{ident}/diy', json={'position_ids': [987654]}).status_code, 400)
        diy = self.client.patch(f'/api/offers/{ident}/diy', json={'position_ids': [second]})
        self.assertEqual(diy.json['offer']['diy_estimate']['remaining_gross'], 119)
        self.assertEqual(diy.json['offer']['gross'], 238)

        upload = self.client.post(f'/api/offers/{ident}/attachments', data={'file': (io.BytesIO(b'Notiz'), 'notiz.txt')}, content_type='multipart/form-data')
        self.assertIn(upload.status_code, (200, 201), upload.json)
        attachments = self.offer(ident)['attachments']
        self.assertEqual([a['filename'] for a in attachments], ['notiz.txt'])
        self.assertTrue(attachments[0]['view_url'])
        self.assertEqual(self.client.delete(f"/api/offers/{ident}/attachments/{attachments[0]['id']}").status_code, 200)
        self.assertEqual(self.offer(ident)['attachments'], [])


if __name__ == '__main__':
    unittest.main()
