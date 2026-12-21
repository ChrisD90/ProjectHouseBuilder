"""The receipt detail page's request sequences keep bookings and payments consistent."""
import os
import unittest
os.environ['DATABASE_URL']='sqlite:///:memory:'
from app import app,db,initialize,Receipt,ReceiptFinancingPayment,Contractor,EquityAccount
import app as backend
import application


class ReceiptDetailWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.scope=app.app_context();self.scope.push()
        db.session.remove();db.drop_all();initialize();self.client=app.test_client()
        company=Contractor(name='Elektro Muster',trade='Elektro')
        equity=EquityAccount(name='Baukonto',opening_balance=500,reserve=0)
        db.session.add_all([company,equity]);db.session.commit()
        self.company,self.equity=company.id,equity.id

    def tearDown(self):
        db.session.remove();db.drop_all();self.scope.pop()

    def draft(self,**fields):
        row=Receipt(digest='d-'+str(len(fields))+fields.get('invoice_number',''),original_name='rechnung.pdf',
                    stored_name='rechnung-'+fields.get('invoice_number','x')+'.pdf',status='Entwurf',**fields)
        db.session.add(row);db.session.commit();return row.id

    def receipt(self,rid):return self.client.get('/api/receipts/'+str(rid)).json
    def available(self):return self.client.get('/api/financing').json['equity'][0]['balance']['available']
    def payments(self,rid):
        return list(db.session.scalars(db.select(ReceiptFinancingPayment).where(ReceiptFinancingPayment.receipt_id==rid)))

    def test_editor_context_lists_every_assignment_choice(self):
        rid=self.draft(invoice_number='E-1')
        result=self.client.get(f'/api/receipts/{rid}/editor')
        self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(result.json['receipt']['id'],rid)
        for key in ('categories','trades','self_work_plans','context'):self.assertIn(key,result.json)
        for key in ('items','contractors','offers','budget_lines'):self.assertIn(key,result.json['context'])
        self.assertEqual(self.client.get('/api/receipts/999999/editor').status_code,404)

    def test_invoice_draft_book_pay_assign_and_undo_in_page_order(self):
        rid=self.draft(invoice_number='R-1',supplier='Elektro Muster',document_date='2026-11-03',gross_amount=200)
        saved=self.client.patch(f'/api/receipts/{rid}',json={'kind':'Rechnung','notes':'Zwischenstand','assignment_type':'','reviewed':False})
        self.assertEqual(saved.status_code,200,saved.json);self.assertEqual(saved.json['status'],'Entwurf')
        # A blank assignment stays bookable for legacy data; the page itself asks for one.
        refused=self.client.patch(f'/api/receipts/{rid}',json={'assignment_type':'Betrieb','contractor_id':None,'book_now':True,'reviewed':True})
        self.assertEqual(refused.status_code,400);self.assertEqual(self.receipt(rid)['status'],'Entwurf')
        booked=self.client.patch(f'/api/receipts/{rid}',json={'kind':'Rechnung','assignment_type':'Betrieb','contractor_id':self.company,
            'cost_item_id':None,'self_work_id':None,'advance_deduction':'0','book_now':True,'reviewed':True})
        self.assertEqual(booked.status_code,200,booked.json);self.assertEqual(booked.json['status'],'Gebucht')
        self.assertEqual(booked.json['paid_amount'],0);self.assertEqual(self.payments(rid),[])
        partial=self.client.post('/api/financing/payments',json={'receipt_id':rid,'source':'unassigned','amount':80,'payment_date':'2026-11-04'})
        self.assertEqual(partial.status_code,201,partial.json)
        self.assertEqual(self.client.post('/api/financing/payments',json={'receipt_id':rid,'source':'equity','equity_id':self.equity,'amount':121,'payment_date':'2026-11-04'}).status_code,400)
        self.assertEqual(self.receipt(rid)['paid_amount'],80);self.assertEqual(self.available(),500)
        rest=self.client.post('/api/financing/payments',json={'receipt_id':rid,'source':'equity','equity_id':self.equity,'amount':120,'payment_date':'2026-11-05'})
        self.assertEqual(rest.status_code,201,rest.json);self.assertEqual(self.available(),380)
        assigned=self.client.post('/api/financing/payments/assign',json={'receipt_id':rid,'payment_id':partial.json['id'],'source':'equity','equity_id':self.equity,'amount':80,'payment_date':'2026-11-04'})
        self.assertEqual(assigned.status_code,200,assigned.json)
        self.assertEqual(self.receipt(rid)['paid_amount'],200);self.assertEqual(self.receipt(rid)['unassigned_amount'],0);self.assertEqual(self.available(),300)
        self.assertEqual(self.client.post(f'/api/receipts/{rid}/unbook').status_code,409)
        self.assertEqual(self.client.delete(f'/api/receipts/{rid}').status_code,409)
        lowered=self.client.patch(f'/api/receipts/{rid}',json={'gross_amount':'150'})
        self.assertEqual(lowered.status_code,400);self.assertEqual(self.receipt(rid)['gross_amount'],200)
        for payment in self.payments(rid):
            self.assertEqual(self.client.delete('/api/financing/payments/'+str(payment.id)).status_code,200)
        self.assertEqual(self.receipt(rid)['paid_amount'],0);self.assertEqual(self.available(),500)
        self.assertEqual(self.client.post(f'/api/receipts/{rid}/unbook').status_code,200)
        self.assertEqual(self.receipt(rid)['status'],'Entwurf')

    def test_till_booking_needs_a_source_and_books_payment_together(self):
        rid=self.draft(invoice_number='K-1',kind='Kassenzettel',supplier='Baumarkt',document_date='2026-11-03',gross_amount=50,assignment_type='Eigenleistung')
        missing=self.client.post(f'/api/receipts/{rid}/book-till',json={'kind':'Kassenzettel','book_now':True})
        self.assertEqual(missing.status_code,400);self.assertEqual(self.receipt(rid)['status'],'Entwurf');self.assertEqual(self.payments(rid),[])
        over=self.client.post(f'/api/receipts/{rid}/book-till',json={'kind':'Kassenzettel','gross_amount':'600','till_financing':{'source':'equity','equity_id':self.equity}})
        self.assertEqual(over.status_code,400,over.json)
        self.assertEqual(self.receipt(rid)['status'],'Entwurf');self.assertEqual(self.receipt(rid)['gross_amount'],50);self.assertEqual(self.payments(rid),[])
        booked=self.client.post(f'/api/receipts/{rid}/book-till',json={'kind':'Kassenzettel','assignment_type':'Eigenleistung','till_financing':{'source':'equity','equity_id':self.equity},'book_now':True,'reviewed':True})
        self.assertEqual(booked.status_code,200,booked.json)
        self.assertEqual(booked.json['status'],'Gebucht');self.assertEqual(booked.json['paid_amount'],50);self.assertEqual(self.available(),450)
        unassigned=self.draft(invoice_number='K-2',kind='Kassenzettel',supplier='Baumarkt',document_date='2026-11-03',gross_amount=20,assignment_type='Eigenleistung')
        result=self.client.post(f'/api/receipts/{unassigned}/book-till',json={'kind':'Kassenzettel','till_financing':{'source':'unassigned'}})
        self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(result.json['paid_amount'],20);self.assertEqual(result.json['unassigned_amount'],20);self.assertEqual(self.available(),450)

    def test_draft_delete_removes_original_but_booked_and_paid_drafts_stay(self):
        rid=self.draft(invoice_number='D-1')
        original=application.RECEIPT_ROOT/'rechnung-D-1.pdf';original.parent.mkdir(parents=True,exist_ok=True);original.write_bytes(b'%PDF-1.4')
        paid=self.draft(invoice_number='D-2',gross_amount=10)
        db.session.add(ReceiptFinancingPayment(receipt_id=paid,source='unassigned',amount=10,payment_date='2026-11-03'));db.session.commit()
        self.assertEqual(self.client.delete(f'/api/receipts/{paid}').status_code,409)
        self.assertIsNotNone(db.session.get(Receipt,paid))
        self.assertEqual(self.client.delete(f'/api/receipts/{rid}').status_code,200)
        self.assertFalse(original.exists());self.assertIsNone(db.session.get(Receipt,rid))


if __name__=='__main__':unittest.main()
