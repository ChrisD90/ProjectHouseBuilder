"""Offer detail route serves the React shell; the API keeps the project boundary."""
import os,unittest
os.environ['DATABASE_URL']='sqlite:///:memory:'
import app as b

class OfferDetailPageTest(unittest.TestCase):
    def setUp(self):
        self.ctx=b.app.app_context();self.ctx.push();b.db.session.remove();b.db.drop_all();b.initialize();self.client=b.app.test_client()
    def tearDown(self):b.db.session.remove();b.db.drop_all();self.ctx.pop()
    def test_detail_route_serves_react_shell_and_api_denies_foreign_project(self):
        offer=self.client.post('/api/offers/manual',json={'vendor':'Eigener Betrieb','net':100,'vat':19,'gross':119,'category':'Sonstiges'}).json['offer']
        response=self.client.get('/angebote/'+str(offer['id']))
        self.assertEqual(response.status_code,200)
        self.assertIn('id="root"',response.get_data(as_text=True))
        other=self.client.post('/api/projects',json={'title':'Anderes Projekt'}).json['project']['id']
        foreign={'X-PHB-Project':str(other)}
        listed=self.client.get('/api/offers',headers=foreign).json
        self.assertNotIn(offer['id'],[row['id'] for row in listed['offers']])
        self.assertEqual(self.client.get('/api/offers/'+str(offer['id'])+'/versions',headers=foreign).status_code,404)
        self.assertEqual(self.client.patch('/api/offers/'+str(offer['id']),json={'notes':'x'},headers=foreign).status_code,404)
        self.assertEqual(b.db.session.get(b.Offer,offer['id']).gross,119)
        self.assertNotEqual(b.db.session.get(b.Offer,offer['id']).notes,'x')