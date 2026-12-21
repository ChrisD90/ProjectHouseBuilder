"""Project-only backup/restore must preserve every other row and original file."""
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import sqlalchemy as sa
os.environ['DATABASE_URL']='sqlite:///:memory:'
import app as b
import application
import project_backups as backups
from multi_projects import project_context


class ProjectBackupTest(unittest.TestCase):
    def setUp(self):
        self.context=b.app.app_context();self.context.push()
        b.db.session.remove();b.db.drop_all();b.initialize()
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)/'app';self.root.mkdir()
        self.store=Path(self.temp.name)/'backups';self.store.mkdir()
        self.config={'folder':self.store,'keep':2,'relative_folder':str(self.store)}
        for key,value in [('ROOT',self.root),('_BACKUP_RESTORE_UPLOADS',self.root/'private'/'restore-staging')]:
            p=patch.object(application,key,value);p.start();self.addCleanup(p.stop)
        p=patch('services.administration._backup_config',return_value=self.config);p.start();self.addCleanup(p.stop)
        self.client=b.app.test_client()
        self.other=self.client.post('/api/projects',json={'title':'Anderes Projekt'}).json['project']['id']
        self.ids={}
        for owner in (1,self.other):
            with project_context(owner):
                company=b.Contractor(name='Firma '+str(owner),trade='Sonstiges')
                loan=b.Loan(name='Kredit '+str(owner),principal=1000)
                doc=b.Document(original_name='Angebot.pdf',stored_name=f'offer-{owner}.pdf',kind='Angebot')
                receipt=b.Receipt(digest='same',original_name='Rechnung.pdf',stored_name=f'receipt-{owner}.pdf',supplier='Lieferant '+str(owner),status='Gebucht',gross_amount=100,paid_amount=20)
                b.db.session.add_all([company,loan,doc,receipt]);b.db.session.flush()
                offer=b.Offer(vendor=company.name,digest='same',filename='Angebot.pdf',document_id=doc.id,contractor_id=company.id,gross=100,status='Angebot')
                b.db.session.add(offer);b.db.session.flush()
                cost=b.CostItem(title='Kosten '+str(owner),category='Sonstiges',offer_id=offer.id,contractor_id=company.id)
                b.db.session.add(cost);b.db.session.flush();doc.cost_item_id=cost.id;receipt.cost_item_id=cost.id
                payment=b.ReceiptFinancingPayment(receipt_id=receipt.id,source='loan',loan_id=loan.id,amount=20,payment_date='2026-11-01')
                todo=b.ProjectWork(kind='todo',title='Notieren '+str(owner),body='Details',source_type='offer',source_id=offer.id)
                b.db.session.add_all([payment,todo]);b.db.session.commit()
                self.ids[owner]={'doc':doc.id,'receipt':receipt.id,'loan':loan.id,'todo':todo.id,'cost':cost.id}
                for directory,name in [('documents',doc.stored_name),('receipts',receipt.stored_name)]:
                    path=self.root/'private'/directory/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(('Original '+str(owner)+' '+directory).encode())
        (self.root/'private'/'backup-settings.json').write_text('GLOBAL SETTINGS')
        (self.root/'private'/'auth.json').write_text('GLOBAL AUTH')

    def tearDown(self):
        b.db.session.remove();b.db.drop_all();self.context.pop()

    def headers(self,owner=1):return {'X-PHB-Project':str(owner)}

    def test_company_favorites_round_trip_and_old_backup_defaults(self):
        company=self.client.get('/api/costs').json['contractors'][0]['id']
        path='/api/contractors/'+str(company)+'/favorite'
        self.assertEqual(self.client.patch(path,json={'favorite':True}).status_code,200)
        foreign=self.snapshot(self.other);archive=self.create()
        self.client.patch(path,json={'favorite':False})
        self.assertEqual(self.start_restore(archive)['state'],'done')
        self.assertTrue(next(c for c in self.client.get('/api/costs').json['contractors'] if c['id']==company)['favorite'])
        def legacy(data):
            for row in data['tables']['contractor']:row.pop('favorite',None)
        self.rewrite(archive,legacy)
        self.assertEqual(self.start_restore(archive)['state'],'done')
        self.assertFalse(next(c for c in self.client.get('/api/costs').json['contractors'] if c['id']==company)['favorite'])
        self.assertEqual(self.snapshot(self.other),foreign)

    def snapshot(self,owner):
        b.db.session.remove()
        with b.db.engine.connect() as c:
            return {name:[dict(r) for r in c.execute(sa.select(table).where(table.c.project_id==owner)).mappings()] for name,table in backups.owned_tables(b.db).items()}

    def create(self,owner=1):
        response=self.client.post('/api/backup/create',headers=self.headers(owner),json={})
        self.assertEqual(response.status_code,201,response.json)
        self.assertEqual(response.json['project_id'],owner)
        return backups.selected(self.config,owner,response.json['filename'])

    def start_restore(self,path,owner=1):
        inspect=self.client.post('/api/backup/inspect',headers=self.headers(owner),json={'filename':path.name})
        self.assertEqual(inspect.status_code,200,inspect.json)
        with patch('application.Thread') as worker:
            response=self.client.post('/api/backup/restore',headers=self.headers(owner),json={'ref':inspect.json['ref'],'confirmation':'BACKUP WIEDERHERSTELLEN'})
            self.assertEqual(response.status_code,202,response.json)
            self.assertEqual(self.client.get('/api/project',headers=self.headers(owner)).status_code,503)
            other=self.other if owner==1 else 1
            self.assertEqual(self.client.get('/api/project',headers=self.headers(other)).status_code,200)
            self.assertEqual(self.client.get('/api/backup/restore/status',headers=self.headers(other)).json['state'],'idle')
            values=worker.call_args.kwargs
        values['target'](*values['args'])
        return self.client.get('/api/backup/restore/status',headers=self.headers(owner)).json

    def rewrite(self,path,edit):
        with zipfile.ZipFile(path) as z:
            files={name:z.read(name) for name in z.namelist()}
        data=json.loads(files['project-data.json']);edit(data)
        files['project-data.json']=json.dumps(data).encode()
        manifest=json.loads(files['backup-manifest.json'])
        manifest['files']['project-data.json']={'bytes':len(files['project-data.json']),'sha256':hashlib.sha256(files['project-data.json']).hexdigest()}
        files['backup-manifest.json']=json.dumps(manifest).encode()
        with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
            for name,value in files.items():z.writestr(name,value)

    def test_hours_round_trip_and_old_archive_defaults_are_project_scoped(self):
        ids={}
        for owner in (1,self.other):
            headers=self.headers(owner)
            person=self.client.post('/api/time-people',headers=headers,json={'name':'Helfer '+str(owner)}).json['person']
            entry=self.client.post('/api/time-entries',headers=headers,json={'person_id':person['id'],'minutes':95,'worked_on':'2026-11-11'}).json['entry']
            ids[owner]=(person['id'],entry['id'])
        path=self.create();other=self.snapshot(self.other)
        self.client.patch('/api/time-entries/'+str(ids[1][1]),json={'minutes':180})
        result=self.start_restore(path);self.assertEqual(result['state'],'done',result)
        b.db.session.remove()
        self.assertEqual(self.client.get('/api/time-tracking').json['people'][0]['total_minutes'],95)
        self.assertEqual(self.snapshot(self.other),other)
        self.rewrite(path,lambda data:[data['tables'].pop(name) for name in ('time_person','time_entry')])
        _,rows=backups.load_rows(path,b.db,1)
        self.assertEqual(rows['time_person'],[]);self.assertEqual(rows['time_entry'],[])
        with b.project_context(1):
            backups.clear_rows(b.db.session.connection(),b.db,1);b.db.session.commit()
        self.assertEqual(self.client.get('/api/time-tracking').json['people'],[])
        self.assertEqual(self.snapshot(self.other),other)

    def test_document_inbox_metadata_is_project_scoped_and_external_files_stay_external(self):
        incoming=Path(self.temp.name)/'incoming';incoming.mkdir()
        original=incoming/'offen.txt';original.write_text('Noch zu prüfen')
        import os,time
        os.utime(original,(time.time()-60,time.time()-60))
        for owner in (1,self.other):
            response=self.client.post('/api/document-inbox/configure',headers=self.headers(owner),json={'folder':str(incoming),'interval_minutes':10})
            self.assertEqual(response.status_code,200,response.json)
        path=self.create();other=self.snapshot(self.other)
        with zipfile.ZipFile(path) as archive:
            data=json.loads(archive.read('project-data.json'))
            self.assertEqual(len(data['tables']['document_inbox_item']),1)
            self.assertFalse(any('offen.txt' in name for name in archive.namelist()))
        result=self.start_restore(path);self.assertEqual(result['state'],'done',result)
        b.db.session.remove();self.assertEqual(self.snapshot(self.other),other)
        self.assertEqual(self.client.get('/api/document-inbox').json['count'],1)
        self.rewrite(path,lambda data:[data['tables'].pop(name) for name in ('document_inbox_config','document_inbox_item')])
        _,rows=backups.load_rows(path,b.db,1);self.assertEqual(rows['document_inbox_item'],[])
        with b.project_context(1):
            backups.clear_rows(b.db.session.connection(),b.db,1);b.db.session.commit()
        self.assertEqual(self.client.get('/api/document-inbox').json['count'],0)
        self.assertTrue(original.exists());self.assertEqual(self.snapshot(self.other),other)

    def test_pre_0031_archive_adds_only_known_job_lease_defaults(self):
        job=b.ImportJob(batch_id='a'*32,kind='documents',filename='Alt.pdf',stored_name='already-processed.pdf',status='Fertig',analysis_mode='local')
        b.db.session.add(job);b.db.session.commit();ident=job.id
        path=self.create()
        def old_schema(data):
            for row in data['tables']['import_job']:
                row.pop('lease_owner');row.pop('lease_until')
        self.rewrite(path,old_schema)
        _,rows=backups.load_rows(path,b.db,1)
        self.assertEqual(rows['import_job'][0]['lease_owner'],'')
        result=self.start_restore(path)
        self.assertEqual(result['state'],'done',result)
        # Restore runs in its own app context, just as in the background thread.
        b.db.session.remove()
        restored=b.db.session.get(b.ImportJob,ident)
        self.assertEqual(restored.status,'Fertig');self.assertEqual(restored.lease_owner,'');self.assertIsNone(restored.lease_until)

    def test_pre_0032_archive_adds_only_empty_self_work_table(self):
        path=self.create()
        self.rewrite(path,lambda data:data['tables'].pop('self_work_plan'))
        _,rows=backups.load_rows(path,b.db,1)
        self.assertEqual(rows['self_work_plan'],[])
        self.rewrite(path,lambda data:data['tables'].pop('task'))
        with self.assertRaisesRegex(ValueError,'Schema'):
            backups.load_rows(path,b.db,1)

    def test_archives_lists_and_retention_contain_only_selected_project(self):
        other=self.create(self.other)
        for _ in range(4):path=self.create()
        with zipfile.ZipFile(path) as z:
            self.assertEqual(set(z.namelist()),{'project-data.json','backup-manifest.json','private/documents/offer-1.pdf','private/receipts/receipt-1.pdf'})
            payload=json.loads(z.read('project-data.json'))
            self.assertEqual(payload['project']['id'],1)
            self.assertTrue(all(r['project_id']==1 for rows in payload['tables'].values() for r in rows))
        self.assertTrue(other.exists())
        for owner,count in ((1,2),(self.other,1)):
            response=self.client.get('/api/backup/status',headers=self.headers(owner)).json
            self.assertEqual(response['scope'],'project');self.assertEqual(response['count'],count)
            self.assertTrue(all(x['filename'].startswith(f'PHB_Project_{owner}_') for x in response['backups']))
        self.assertEqual(self.client.post('/api/backup/inspect',json={'filename':other.name}).status_code,400)
        with other.open('rb') as f:
            self.assertEqual(self.client.post('/api/backup/inspect',data={'file':(f,'other.zip')}).status_code,400)
        self.assertEqual(self.client.post('/api/backup/create',headers=self.headers(9999),json={}).status_code,404)

    def test_restore_replaces_only_owner_and_preserves_other_project_money_and_files(self):
        path=self.create()
        expected=self.snapshot(1);other=self.snapshot(self.other)
        with project_context(1):
            row=b.db.session.get(b.ProjectWork,self.ids[1]['todo']);row.title='Nach Backup geändert'
            b.db.session.add(b.ProjectWork(title='Später hinzugefügt',kind='note'))
            b.db.session.get(b.Loan,self.ids[1]['loan']).principal=9999
            b.db.session.commit()
        # Retention prunes the selected oldest backup while creating the safety snapshot.
        self.create()
        result=self.start_restore(path)
        self.assertEqual(result['state'],'done',result)
        self.assertEqual(self.snapshot(1),expected)
        self.assertEqual(self.snapshot(self.other),other)
        self.assertEqual((self.root/f'private/receipts/receipt-{self.other}.pdf').read_bytes(),f'Original {self.other} receipts'.encode())
        self.assertEqual((self.root/'private'/'auth.json').read_text(),'GLOBAL AUTH')
        self.assertEqual(len(self.client.get('/api/projects').json['projects']),2)

    def test_archived_project_backup_stays_scoped_and_preserves_live_archive_state(self):
        response=self.client.patch(f'/api/projects/{self.other}',json={'archived':True})
        self.assertEqual(response.status_code,200,response.json)
        stamp=response.json['project']['archived_at']
        path=self.create(self.other);first=self.snapshot(1)
        with zipfile.ZipFile(path) as archive:
            payload=json.loads(archive.read('project-data.json'))
            self.assertEqual(payload['project']['id'],self.other)
            self.assertTrue(payload['project']['archived_at'])
            self.assertTrue(all(row['project_id']==self.other for rows in payload['tables'].values() for row in rows))
        self.assertEqual(self.start_restore(path,self.other)['state'],'done')
        self.assertEqual(self.client.get(f'/api/projects/{self.other}').json['project']['archived_at'],stamp)
        self.assertEqual(self.snapshot(1),first)
        self.client.patch(f'/api/projects/{self.other}',json={'archived':False})
        self.assertEqual(self.start_restore(path,self.other)['state'],'done')
        self.assertFalse(self.client.get(f'/api/projects/{self.other}').json['project']['archived'])

    def test_deleted_project_backup_cannot_be_used_for_new_project(self):
        row=self.client.post('/api/projects',json={'title':'Leeres Projekt'}).json['project']
        owner=row['id'];path=self.create(owner)
        response=self.client.delete(f'/api/projects/{owner}',json={'confirmed':True,'confirmation':row['title']})
        self.assertEqual(response.status_code,200,response.json)
        self.assertTrue(path.is_file())
        new=self.client.post('/api/projects',json={'title':'Neuer Besitzer'}).json['project']['id']
        self.assertGreater(new,owner)
        with path.open('rb') as upload:
            response=self.client.post('/api/backup/inspect',headers=self.headers(new),data={'file':(upload,'old-project.zip')})
        self.assertEqual(response.status_code,400,response.json)
        self.assertEqual(self.client.get('/api/backup/status',headers=self.headers(owner)).status_code,404)

    def test_second_project_worker_keeps_owner_and_does_not_default_to_first(self):
        path=self.create(self.other);expected=self.snapshot(self.other);first=self.snapshot(1)
        with project_context(self.other):
            b.db.session.get(b.Loan,self.ids[self.other]['loan']).principal=5555;b.db.session.commit()
        result=self.start_restore(path,self.other)
        self.assertEqual(result['state'],'done',result)
        self.assertEqual(self.snapshot(self.other),expected);self.assertEqual(self.snapshot(1),first)

    def test_primary_key_collision_is_rejected_even_without_a_foreign_key(self):
        path=self.create();before=self.snapshot(1);other=self.snapshot(self.other)
        category=other['category'][0]['id']
        self.rewrite(path,lambda data:data['tables']['category'][0].update({'id':category}))
        result=self.start_restore(path)
        self.assertEqual(result['state'],'failed',result)
        self.assertEqual(self.snapshot(1),before);self.assertEqual(self.snapshot(self.other),other)

    def test_cross_project_ids_and_foreign_keys_fail_before_deletion(self):
        for field in ('id','cost_item_id'):
            path=self.create();before=self.snapshot(1);other=self.snapshot(self.other)
            self.rewrite(path,lambda data:data['tables']['document'][0].update({field:self.ids[self.other]['doc' if field=='id' else 'cost']}))
            result=self.start_restore(path)
            self.assertEqual(result['state'],'failed',result)
            self.assertEqual(self.snapshot(1),before);self.assertEqual(self.snapshot(self.other),other)

    def test_file_failure_rolls_back_records_and_originals(self):
        path=self.create();before=self.snapshot(1);other=self.snapshot(self.other)
        real=Path.replace
        def fail(source,target):
            if '/incoming/' in str(source) and str(source).endswith('receipt-1.pdf'):raise OSError('synthetic write failure')
            return real(source,target)
        with patch.object(Path,'replace',fail):
            with self.assertRaises(OSError):backups.restore(path,b.db,self.root,1)
        self.assertEqual(self.snapshot(1),before);self.assertEqual(self.snapshot(self.other),other)
        self.assertEqual((self.root/'private/documents/offer-1.pdf').read_bytes(),b'Original 1 documents')
        self.assertEqual((self.root/'private/receipts/receipt-1.pdf').read_bytes(),b'Original 1 receipts')

    def test_same_basename_in_other_document_area_is_not_owned(self):
        with project_context(self.other):
            row=b.db.session.get(b.Document,self.ids[self.other]['doc']);row.stored_name='receipt-1.pdf';b.db.session.commit()
        foreign=self.root/'private/documents/receipt-1.pdf';foreign.write_bytes(b'OTHER PROJECT')
        paths=backups.files_for_project(b.db,self.root,1)
        self.assertNotIn(foreign,paths)
        path=self.create()
        with zipfile.ZipFile(path) as z:self.assertNotIn('private/documents/receipt-1.pdf',z.namelist())

    def test_required_missing_file_and_symlink_refuse_backup(self):
        file=self.root/'private/receipts/receipt-1.pdf';file.unlink()
        self.assertEqual(self.client.post('/api/backup/create',json={}).status_code,409)
        file.symlink_to(self.root/f'private/receipts/receipt-{self.other}.pdf')
        self.assertEqual(self.client.post('/api/backup/create',json={}).status_code,409)
        self.assertEqual(backups.existing(self.config,1),[])

    def test_revision_0028_project_backup_restores_without_new_empty_planning_tables(self):
        path=self.create();expected=self.snapshot(1);other=self.snapshot(self.other)
        self.rewrite(path,lambda data:[data['tables'].pop(name) for name in ('funding_plan','funding_plan_offer')])
        result=self.start_restore(path)
        self.assertEqual(result['state'],'done',result)
        self.assertEqual(self.snapshot(1),expected);self.assertEqual(self.snapshot(self.other),other)

    def test_tampered_and_full_system_archives_are_rejected(self):
        path=self.create()
        with zipfile.ZipFile(path,'a') as z:z.writestr('private/auth.json','FORBIDDEN')
        with self.assertRaises(ValueError):backups.verify(path,1)
        with zipfile.ZipFile(path,'w') as z:z.writestr('backup-manifest.json',json.dumps({'format':'projecthousebuilder-sqlite-backup','version':1}))
        response=self.client.post('/api/backup/inspect',json={'filename':path.name})
        self.assertEqual(response.status_code,400)
        self.assertIn('Systemsicherungen',response.json['error'])

    def test_calendar_restore_is_scoped_and_older_backup_has_no_events(self):
        for owner in (1, self.other):
            trade = self.client.get('/api/trades', headers=self.headers(owner)).json['trades'][0]
            response = self.client.post('/api/calendar-events', headers=self.headers(owner), json={
                'title': 'Termin '+str(owner), 'start_date': '2026-11-20', 'end_date': '2026-11-21',
                'all_day': False, 'start_time': '09:00', 'end_time': '16:00', 'trade_ids': [trade['id']]})
            self.assertEqual(response.status_code, 201, response.json)
        before_other = self.snapshot(self.other)
        path = self.create()
        ident = self.client.get('/api/calendar-events').json['events'][0]['id']
        self.client.delete('/api/calendar-events/'+str(ident))
        self.assertEqual(self.start_restore(path)['state'], 'done')
        restored = self.client.get('/api/calendar-events').json['events'][0]
        self.assertEqual(restored['title'], 'Termin 1')
        self.assertEqual(restored['start_time'], '09:00')
        self.assertEqual(len(restored['trades']), 1)
        self.assertEqual(self.snapshot(self.other), before_other)
        self.rewrite(path, lambda data: [data['tables'].pop(name) for name in ('calendar_event', 'calendar_event_trade')])
        self.assertEqual(self.start_restore(path)['state'], 'done')
        self.assertEqual(self.client.get('/api/calendar-events').json['events'], [])
        self.assertEqual(self.snapshot(self.other), before_other)

    def test_calendar_company_hours_round_trip_without_touching_other_projects(self):
        ids = {}
        for owner in (1, self.other):
            company = self.client.get('/api/costs', headers=self.headers(owner)).json['contractors'][0]['id']
            response = self.client.post('/api/calendar-events', headers=self.headers(owner), json={
                'title': 'Firmentermin '+str(owner), 'start_date': '2026-11-20', 'end_date': '2026-11-21',
                'all_day': True, 'contractor_id': company})
            self.assertEqual(response.status_code, 201, response.json)
            ids[owner] = response.json['event']['id']
        other = self.snapshot(self.other); path = self.create()
        self.client.delete('/api/calendar-events/'+str(ids[1]))
        self.assertEqual(self.start_restore(path)['state'], 'done')
        person = self.client.get('/api/time-tracking').json['people'][0]
        self.assertEqual(person['total_minutes'], 960)
        entries = self.client.get('/api/time-people/'+str(person['id'])).json['entries']
        self.assertEqual(len(entries), 2)
        self.assertTrue(all(e['calendar_flat_rate'] and e['calendar_event_id'] == ids[1] for e in entries))
        self.assertEqual(self.snapshot(self.other), other)
        # The restored links remain live and remove only their derived time entries.
        # Deleting an event keeps confirmed hours as independent copies by default
        # (time_action='keep'); request removal of the derived entries explicitly.
        deleted = self.client.delete('/api/calendar-events/'+str(ids[1]), json={'time_action': 'delete'})
        self.assertEqual(deleted.status_code, 200, deleted.json)
        self.assertEqual(self.client.get('/api/time-people/'+str(person['id'])).json['entries'], [])
        self.assertEqual(self.snapshot(self.other), other)

    def test_companion_round_trip_retains_documents_planning_and_terms_only_in_owner(self):
        root_patch=patch('application.PROJECT_DOCUMENT_ROOT',self.root/'private'/'project-documents');root_patch.start();self.addCleanup(root_patch.stop)
        project_doc=self.client.post('/api/project-documents',data={'title':'Plan','category':'Sonstiges','area':'Allgemein','file':(io.BytesIO(b'Lokale Dokumentation'),'Notiz.txt')},content_type='multipart/form-data')
        self.assertEqual(project_doc.status_code,201,project_doc.json);did=project_doc.json['document']['id']
        row=self.client.post('/api/companion/records',json={'kind':'journal','title':'Bautag','body':'Vorher','data':{'document_ids':[did]}}).json['record']
        glossary=self.client.post('/api/companion/records',json={'kind':'glossary','title':'Eigene Notiz','data':{'category':'tool','source_url':'https://example.org/handwerk'}}).json['record']
        settings=dict(width=4000,height=3000,tileWidth=600,tileHeight=300,joint=3,edge=5,reserve=10,
                      rotated=False,pattern='half',start='center',offsetX=0,offsetY=0)
        settings['contour']=[{'x':0,'y':0},{'x':4000,'y':0},{'x':4000,'y':1500},{'x':2000,'y':1500},{'x':2000,'y':3000},{'x':0,'y':3000}]
        geometry={key:settings[key] for key in ('width','height','contour')}
        room=self.client.post('/api/companion/records',json={'kind':'room','title':'Bad','data':{'geometry':geometry}}).json['record']
        from PIL import Image
        buffer=io.BytesIO();Image.new('RGB',(2,2),'green').save(buffer,format='PNG');raw_image=buffer.getvalue()
        uploaded=self.client.post('/api/project-documents',data={'title':'Fliesenmuster','file':(io.BytesIO(raw_image),'tile.png')},content_type='multipart/form-data')
        self.assertEqual(uploaded.status_code,201,uploaded.json);image_id=uploaded.json['document']['id']
        product={'id':'tile-one','name':'Feinsteinzeug','url':'https://example.org/tile','price':4.25,'image_document_id':image_id}
        tile=self.client.post('/api/companion/records',json={'kind':'tile_plan','title':'Fliesen Bad','data':{'settings':settings,'room_id':room['id'],'tile_products':[product]}}).json['record']
        osb_settings={**settings,'tileWidth':2500,'tileHeight':675,'edge':15,'joint':0,'pattern':'half','start':'corner','osb':dict(installation='floating',profile='tg',thickness=22,minStagger=400,joistSpacing=625,joistOffset=0,joistWidth=60)}
        osb=self.client.post('/api/companion/records',json={'kind':'osb_plan','title':'OSB Bad','data':{'settings':osb_settings,'room_id':room['id'],'tile_products':[product]}})
        self.assertEqual(osb.status_code,201,osb.json);osb_id=osb.json['record']['id']
        company=self.client.get('/api/costs').json['contractors'][0]['id']
        event=self.client.post('/api/calendar-events',json={'title':'Geplante Montage','start_date':'2026-11-20','end_date':'2026-11-20','contractor_id':company,'performed':False}).json['event']
        terms='/api/receipts/'+str(self.ids[1]['receipt'])+'/terms'
        self.assertEqual(self.client.put(terms,json={'percent':2,'until':'2026-11-30'}).status_code,200)
        other=self.snapshot(self.other);path=self.create()
        self.client.patch('/api/companion/records/'+str(row['id']),json={'body':'Nachher'})
        self.client.delete('/api/companion/records/'+str(tile['id']))
        self.client.patch('/api/calendar-events/'+str(event['id']),json={'performed':True})
        self.assertEqual(self.start_restore(path)['state'],'done')
        restored={x['id']:x for x in self.client.get('/api/companion').json['records']}
        self.assertEqual(restored[glossary['id']]['data'],glossary['data'])
        self.assertEqual(restored[row['id']]['body'],'Vorher')
        self.assertEqual(restored[tile['id']]['data']['settings'],settings)
        self.assertEqual(restored[tile['id']]['data']['tile_products'],[product])
        self.assertEqual(restored[osb_id]['data']['settings'],osb_settings)
        self.assertEqual(restored[osb_id]['data']['tile_products'],[product])
        self.assertIn(image_id,restored[tile['id']]['data']['document_ids'])
        preview=self.client.get('/api/project-documents/'+str(image_id)+'/preview')
        self.assertEqual(preview.status_code,200);self.assertEqual(preview.data,raw_image);preview.close()
        self.assertEqual(restored[tile['id']]['data']['room_id'],room['id'])
        self.assertEqual(restored[room['id']]['data']['geometry'],geometry)
        self.assertEqual(self.client.get(terms).json['percent'],2)
        person=self.client.get('/api/time-tracking').json['people'][0]
        self.assertEqual((person['total_minutes'],person['planned_minutes']),(0,480))
        self.assertEqual(self.snapshot(self.other),other)
        self.assertEqual(self.client.delete('/api/project-documents/'+str(did)).status_code,409)
        package=self.client.post('/api/companion/package',json={'document_ids':[did],'title':'Terminmappe'})
        self.assertEqual(package.status_code,200)
        with zipfile.ZipFile(io.BytesIO(package.data)) as archive:
            self.assertIn('Inhalt.html',archive.namelist());self.assertEqual(len(archive.namelist()),2)
        package.close()
        # Reject a forged room reference before deleting or replacing any project data.
        before=self.snapshot(1);other_before=self.snapshot(self.other)
        def foreign_room(data):
            target=next(x for x in data['tables']['companion_record'] if x['id']==tile['id'])
            metadata=json.loads(target['data_json']);metadata['room_id']=999999
            target['data_json']=json.dumps(metadata)
        self.rewrite(path,foreign_room)
        self.assertEqual(self.start_restore(path)['state'],'failed')
        self.assertEqual(self.snapshot(1),before);self.assertEqual(self.snapshot(self.other),other_before)
