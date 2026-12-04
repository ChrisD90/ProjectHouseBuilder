"""Position edits preserve project boundaries, selected IDs and binding order values."""
import json,os,unittest
os.environ['DATABASE_URL']='sqlite:///:memory:'
import app as b
from multi_projects import project_context

class OfferPositionsLiveTest(unittest.TestCase):
    def setUp(self):
        self.ctx=b.app.app_context();self.ctx.push();b.db.session.remove();b.db.drop_all();b.initialize();self.client=b.app.test_client()
    def tearDown(self):b.db.session.remove();b.db.drop_all();self.ctx.pop()
    def create(self):
        response=self.client.post('/api/offers/manual',json={'vendor':'Testfirma','gross':119,'net':100,'vat':19,'category':'Sonstiges'})
        self.assertEqual(response.status_code,201,response.json);return response.json['offer']
    def save(self,offer,rows,**extra):
        return self.client.put('/api/offers/'+str(offer['id'])+'/positions',json={'positions':rows,'tax_rate':19,'positions_token':offer['positions_token'],**extra})
    def test_positions_drive_totals_and_preserve_selected_ids(self):
        offer=self.create();ident=offer['positions'][0]['id']
        funding=b.Funding(name='Förderplanung');b.db.session.add(funding);b.db.session.flush()
        b.db.session.add(b.FundingPlan(funding_id=funding.id));b.db.session.flush()
        link=b.FundingPlanOffer(funding_id=funding.id,offer_id=offer['id'],position_ids=json.dumps([ident]));b.db.session.add(link);b.db.session.commit()
        rows=[{**offer['positions'][0],'description':'Leistung korrigiert','net_amount':'105.55'},dict(description='Zusatzleistung',net_amount='10.01',optional=False),dict(description='Option',net_amount='900',optional=True)]
        response=self.save(offer,rows,tax_rate=7);self.assertEqual(response.status_code,200,response.json)
        changed=response.json['offer'];self.assertEqual((changed['net'],changed['vat'],changed['gross']),(115.56,8.09,123.65))
        self.assertEqual(changed['positions'][0]['id'],ident);self.assertEqual(json.loads(link.position_ids),[ident])
        blocked=self.save(changed,[dict(description='Ersatz',net_amount='100')]);self.assertEqual(blocked.status_code,400)
        self.assertIn('Förderplanung',blocked.json['error'])
        stale=self.save(offer,rows);self.assertEqual(stale.status_code,409)
        self.assertEqual(self.client.patch('/api/offers/'+str(offer['id'])+'/draft',json={'gross':'999'}).status_code,409)
    def test_invalid_or_foreign_edits_do_not_change_data_and_order_value_stays_fixed(self):
        offer=self.create();original=offer['positions'][0]
        accepted=self.client.post('/api/offers/'+str(offer['id'])+'/accept',data={'confirm':'true','mode':'offer'})
        self.assertEqual(accepted.status_code,201,accepted.json)
        offer=accepted.json['offer']
        for rows in ([],[dict(description='Nur optional',net_amount='1',optional=True)],[{**original,'id':999999}],[{**original,'net_amount':'NaN'}]):
            result=self.save(offer,rows);self.assertEqual(result.status_code,400,result.json)
        other=self.client.post('/api/projects',json={'title':'Anderes Projekt'}).json['project']['id']
        response=self.client.put('/api/offers/'+str(offer['id'])+'/positions',headers={'X-PHB-Project':str(other)},json={})
        self.assertEqual(response.status_code,404)
        result=self.save(offer,[{**original,'net_amount':'200'}]);self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(result.json['offer']['gross'],238);self.assertEqual(result.json['offer']['agreed_gross'],119)
        item=b.db.session.scalar(b.select(b.CostItem).where(b.CostItem.offer_id==offer['id']));self.assertEqual(item.committed,119)
    def test_backfill_only_adds_missing_rows_preserving_all_projects_and_amounts(self):
        first=self.create();second=self.create()
        owner=self.client.post('/api/projects',json={'title':'Garten'}).json['project']['id']
        response=self.client.post('/api/offers/manual',headers={'X-PHB-Project':str(owner)},json={'vendor':'Gartenfirma','gross':119,'net':100,'vat':19,'category':'Sonstiges'})
        self.assertEqual(response.status_code,201,response.json);foreign=response.json['offer']
        b.db.session.commit()
        from offer_positions import backfill
        with b.db.engine.begin() as connection:
            table=b.OfferPosition.__table__
            connection.execute(table.delete().where(table.c.offer_id.in_([first['id'],foreign['id']])))
            self.assertEqual(backfill(connection,owner=1),1)
            self.assertEqual(backfill(connection),1);self.assertEqual(backfill(connection),0)
        b.db.session.expire_all()
        self.assertEqual([p.id for p in b.db.session.get(b.Offer,second['id']).positions],[second['positions'][0]['id']])
        self.assertEqual(b.db.session.get(b.Offer,first['id']).gross,119)
        with project_context(owner):
            obj=b.db.session.get(b.Offer,foreign['id']);self.assertEqual(obj.gross,119);self.assertEqual(len(obj.positions),1);self.assertEqual(obj.positions[0].project_id,owner)

    def test_editor_totals_preserve_positions_and_order_with_atomic_conflict_checks(self):
        offer=self.create();ident=offer['positions'][0]['id']
        def edit(current, **changes):
            return self.client.patch('/api/offers/'+str(offer['id'])+'/draft',json={
                'amounts_token':current['positions_token'],'amount_tax_rate':'19',
                'gross':238,'net':200,'vat':38,**changes})
        changed=edit(offer);self.assertEqual(changed.status_code,200,changed.json)
        current=changed.json['offer'];self.assertEqual(current['positions'][0]['id'],ident)
        self.assertEqual(current['positions'][0]['net_amount'],200)
        self.assertEqual(current['positions'][0]['unit_price'],200)
        stale=edit(offer,notes='must not persist');self.assertEqual(stale.status_code,409)
        failed=edit(current,gross=240,net=201,vat=39,category='invalid')
        self.assertEqual(failed.status_code,400,failed.json)
        b.db.session.expire_all();obj=b.db.session.get(b.Offer,offer['id'])
        self.assertEqual((obj.gross,obj.net,obj.positions[0].net_amount),(238,200,200))
        self.assertNotEqual(obj.notes,'must not persist')
        accepted=self.client.post('/api/offers/'+str(offer['id'])+'/accept',data={'confirm':'true','mode':'offer'})
        self.assertEqual(accepted.status_code,201,accepted.json)
        free=edit(accepted.json['offer'],amount_tax_rate='0',gross=200,net=200,vat=0)
        self.assertEqual(free.status_code,200,free.json);self.assertEqual(free.json['offer']['gross'],200)
        self.assertEqual(free.json['offer']['agreed_gross'],238)
        split=self.save(free.json['offer'],[{**free.json['offer']['positions'][0],'net_amount':100},dict(description='Zweite Position',net_amount=100)],tax_rate=0)
        self.assertEqual(split.status_code,200,split.json)
        blocked=edit(split.json['offer']);self.assertEqual(blocked.status_code,200,blocked.json)
        # Total correction must preserve the detailed OCR values and their IDs.
        original=blocked.json['offer']['positions']
        corrected=edit(blocked.json['offer'],gross=357,net=300,vat=57)
        self.assertEqual(corrected.status_code,200,corrected.json)
        self.assertEqual(corrected.json['offer']['positions'],original)
        self.assertFalse(corrected.json['offer']['reconciled'])
        self.assertEqual(corrected.json['offer']['agreed_gross'],238)
        b.db.session.expire_all();self.assertEqual(b.db.session.get(b.Offer,offer['id']).net,300)
        metadata=edit(corrected.json['offer'],gross=357,net=300,vat=57,notes='Keep corrected total')
        self.assertEqual(metadata.status_code,200,metadata.json)
        self.assertFalse(metadata.json['offer']['reconciled'])
        # Also editable when a single uploaded position has a non-unit quantity.
        single=self.save(metadata.json['offer'],[{**original[0],'quantity':5,'unit_price':20,'net_amount':100}])
        self.assertEqual(single.status_code,200,single.json)
        changed=edit(single.json['offer'],gross=238,net=200,vat=38)
        self.assertEqual(changed.status_code,200,changed.json)
        self.assertEqual(changed.json['offer']['positions'],single.json['offer']['positions'])
