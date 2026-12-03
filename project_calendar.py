"""Independent project appointments; existing construction schedules remain untouched.

Dates/times are local wall-clock values. End dates are inclusive, like the UI.
"""
from datetime import date, time, timedelta
import json
from hashlib import sha256
from calendar_work import LEGACY_WORK, clean_work, work_minutes
from multi_projects import current_project_id
from flask import jsonify, request
from sqlalchemy import select
from sqlalchemy.orm import selectinload


def register_project_calendar(app, db, Trade, Contractor, TimePerson, TimeEntry):
    class CalendarEvent(db.Model):
        __tablename__ = 'calendar_event'
        __table_args__ = (
            db.CheckConstraint('end_date >= start_date', name='ck_calendar_event_dates'),
        )
        id = db.Column(db.Integer, primary_key=True)
        title = db.Column(db.String(160), nullable=False)
        start_date = db.Column(db.Date, nullable=False, index=True)
        end_date = db.Column(db.Date, nullable=False, index=True)
        all_day = db.Column(db.Boolean, nullable=False, default=True)
        start_time = db.Column(db.Time, nullable=True)
        end_time = db.Column(db.Time, nullable=True)
        notes = db.Column(db.String(4000), nullable=False, default='')
        trades = db.relationship('CalendarEventTrade', cascade='all, delete-orphan', lazy='selectin')
        companies = db.relationship('CalendarEventCompany', cascade='all, delete-orphan', lazy='selectin', order_by='CalendarEventCompany.id')
        time_links = db.relationship('CalendarCompanyTime', cascade='all, delete-orphan', lazy='selectin', back_populates='event')
        preferences = db.relationship('CalendarPreferences', cascade='all, delete-orphan', uselist=False, lazy='selectin')

    class CalendarEventTrade(db.Model):
        __tablename__ = 'calendar_event_trade'
        __table_args__ = (db.UniqueConstraint('event_id', 'trade_id', name='uq_calendar_event_trade'),)
        id = db.Column(db.Integer, primary_key=True)
        event_id = db.Column(db.Integer, db.ForeignKey('calendar_event.id'), nullable=False, index=True)
        trade_id = db.Column(db.Integer, db.ForeignKey('trade.id'), nullable=False, index=True)
        trade = db.relationship(Trade, lazy='joined')

    class CalendarEventCompany(db.Model):
        __tablename__ = 'calendar_event_company'
        id = db.Column(db.Integer, primary_key=True)
        __table_args__ = (db.UniqueConstraint('event_id', 'contractor_id', name='uq_calendar_event_company'),)
        event_id = db.Column(db.Integer, db.ForeignKey('calendar_event.id'), nullable=False, index=True)
        contractor_id = db.Column(db.Integer, db.ForeignKey('contractor.id'), nullable=False, index=True)
        contractor = db.relationship(Contractor)

    class CalendarCompanyTime(db.Model):
        __tablename__ = 'calendar_company_time'
        __table_args__ = (db.UniqueConstraint('event_id', 'contractor_id', 'worked_on', name='uq_calendar_company_day'),)
        id = db.Column(db.Integer, primary_key=True)
        event_id = db.Column(db.Integer, db.ForeignKey('calendar_event.id'), nullable=False, index=True)
        contractor_id = db.Column(db.Integer, db.ForeignKey('contractor.id'), nullable=False, index=True)
        entry_id = db.Column(db.Integer, db.ForeignKey('time_entry.id'), nullable=False, unique=True)
        worked_on = db.Column(db.Date, nullable=False)
        flat_rate = db.Column(db.Boolean, nullable=False, default=False)
        event = db.relationship(CalendarEvent, back_populates='time_links')
        entry = db.relationship(TimeEntry, back_populates='calendar_source', single_parent=True, cascade='all, delete-orphan')

    def sync_hours(event):
        if not event.companies:
            event.time_links.clear()
            return
        if (event.end_date - event.start_date).days >= 366:
            raise ValueError('Ein Firmentermin darf höchstens 366 Kalendertage umfassen.')
        expected = work_minutes(event.start_date,event.end_date,event.all_day,event.start_time,event.end_time,work_rules(event))
        ids = {company.contractor_id for company in event.companies}
        event.time_links[:] = [link for link in event.time_links if link.worked_on in expected and link.contractor_id in ids]
        existing = {(link.contractor_id, link.worked_on): link for link in event.time_links}
        for ident in ids:
            contractor = db.session.get(Contractor, ident)
            person = db.session.scalar(select(TimePerson).where(TimePerson.kind == 'company',
                TimePerson.contractor_id == ident).order_by(TimePerson.id).limit(1))
            if person is None:
                person = TimePerson(kind='company', name=contractor.name[:160], contractor_id=ident, role='', notes='')
                db.session.add(person)
            for worked_on, minutes in expected.items():
                link = existing.get((ident, worked_on))
                if link is None:
                    link = CalendarCompanyTime(contractor_id=ident, worked_on=worked_on, entry=TimeEntry(worked_on=worked_on))
                    event.time_links.append(link)
                link.flat_rate = event.all_day
                link.entry.person_id = person.id if person.id else None
                if link.entry not in person.entries:
                    person.entries.append(link.entry)
                link.entry.minutes = minutes
                link.entry.description = event.title

    def text(value, label, limit, required=False):
        if not isinstance(value, str) or len(value.strip()) > limit or (required and not value.strip()):
            raise ValueError(label + ' fehlt oder ist zu lang.')
        return value.strip()

    def day(value):
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError('Bitte ein gültiges Datum angeben (JJJJ-MM-TT).')
        return date.fromisoformat(value)

    def clock(value):
        if not isinstance(value, str) or len(value) != 5 or time.fromisoformat(value).strftime('%H:%M') != value:
            raise ValueError('Bitte eine gültige Uhrzeit angeben (HH:MM).')
        return time.fromisoformat(value)

    def work_rules(event):
        raw=json.loads(event.preferences.work_json or '{}') if event.preferences else {}
        return clean_work(raw) if raw else dict(LEGACY_WORK)

    def targets_for(event,scope):
        if scope not in ('one','following','series'):raise ValueError('Ungültiger Serienumfang.')
        group=event.preferences.series if event.preferences else ''
        if scope=='one' or not group:return [event]
        items=db.session.scalars(select(CalendarEvent).join(CalendarEvent.preferences).where(
            CalendarEvent.preferences.property.mapper.class_.series==group).order_by(CalendarEvent.start_date,CalendarEvent.id)).all()
        return [x for x in items if scope=='series' or (x.start_date,x.id)>=(event.start_date,event.id)]

    def impact(items):
        state=[(e.id,e.title,e.start_date.isoformat(),e.end_date.isoformat(),e.notes,
                e.start_time.isoformat() if e.start_time else '',e.end_time.isoformat() if e.end_time else '',
                sorted(x.contractor_id for x in e.companies),[x.trade_id for x in e.trades],
                bool(not e.preferences or e.preferences.performed),work_rules(e),
                [(x.entry_id,x.entry.minutes,x.entry.person_id) for x in e.time_links]) for e in items]
        confirmed=sum(x.entry.minutes for e in items if not e.preferences or e.preferences.performed for x in e.time_links)
        planned=sum(x.entry.minutes for e in items if e.preferences and not e.preferences.performed for x in e.time_links)
        return dict(event_count=len(items),confirmed_minutes=confirmed,planned_minutes=planned,
                    token=sha256(json.dumps(state,sort_keys=True).encode()).hexdigest())

    @app.get('/api/calendar-events/<int:event_id>/impact')
    def calendar_impact(event_id):
        event=db.session.get(CalendarEvent,event_id)
        if not event:return jsonify(error='Termin nicht gefunden.'),404
        try:return jsonify(impact(targets_for(event,request.args.get('scope','one'))))
        except ValueError as exc:return jsonify(error=str(exc)),400

    @app.post('/api/calendar-hours/preview')
    def hours_preview():
        try:
            data=request.get_json(silent=True) or {}
            if not isinstance(data,dict):raise ValueError('Ungültige Vorschauwerte.')
            expected=work_minutes(day(data.get('start_date')),day(data.get('end_date')),data.get('all_day') is True,
                None if data.get('all_day') else clock(data.get('start_time')),
                None if data.get('all_day') else clock(data.get('end_time')),data.get('work',LEGACY_WORK))
            return jsonify(total_minutes=sum(expected.values()),days=[dict(day=k.isoformat(),minutes=v) for k,v in expected.items()])
        except (ValueError,TypeError) as exc:return jsonify(error=str(exc)),400

    def serialize(event):
        return dict(id=event.id, title=event.title, work=work_rules(event), hours=impact([event]), performed=event.preferences.performed if event.preferences else True, series=event.preferences.series if event.preferences else '', start_date=event.start_date.isoformat(),
                    end_date=event.end_date.isoformat(), all_day=event.all_day,
                    start_time=event.start_time.strftime('%H:%M') if event.start_time else '',
                    end_time=event.end_time.strftime('%H:%M') if event.end_time else '',
                    notes=event.notes, contractor_id=event.companies[0].contractor_id if event.companies else None,
                    contractor_ids=[x.contractor_id for x in event.companies],
                    companies=[dict(id=x.contractor_id,name=x.contractor.name,trade=x.contractor.trade) for x in event.companies],
                    company_name=' · '.join(x.contractor.name for x in event.companies),
                    company_trade=event.companies[0].contractor.trade if event.companies else '', trade_ids=[link.trade_id for link in event.trades],
                    trades=[dict(id=link.trade_id, name=link.trade.name) for link in event.trades if link.trade])

    @app.get('/api/calendar-events')
    def calendar_list():
        query = select(CalendarEvent).options(selectinload(CalendarEvent.trades))
        try:
            if 'from' in request.args or 'to' in request.args:
                first, last = day(request.args.get('from')), day(request.args.get('to'))
                if last < first or (last - first).days > 366:
                    raise ValueError('Bitte einen Zeitraum von höchstens einem Jahr auswählen.')
                query = query.where(CalendarEvent.start_date <= last, CalendarEvent.end_date >= first)
        except (ValueError, TypeError) as exc:
            return jsonify(error=str(exc)), 400
        response = jsonify(events=[serialize(e) for e in db.session.scalars(query.order_by(
            CalendarEvent.start_date, CalendarEvent.start_time, CalendarEvent.title, CalendarEvent.id))],
            companies=[dict(id=c.id, name=c.name, favorite=bool(c.favorite)) for c in db.session.scalars(select(Contractor).order_by(Contractor.name, Contractor.id))])
        response.headers['Cache-Control'] = 'no-store'
        return response

    @app.get('/api/calendar-events/<int:event_id>')
    def calendar_detail(event_id):
        event = db.session.get(CalendarEvent, event_id)
        if event is None:
            return jsonify(error='Termin nicht gefunden.'), 404
        return jsonify(event=serialize(event))

    @app.post('/api/calendar-events')
    @app.route('/api/calendar-events/<int:event_id>', methods=['PATCH', 'DELETE'])
    def calendar_save(event_id=None):
        from project_lifecycle import sqlite_write_lock
        sqlite_write_lock(db.session.connection())
        db.session.execute(select(db.metadata.tables['project']).where(db.metadata.tables['project'].c.id==current_project_id()).with_for_update())
        db.session.expire_all()
        event = db.session.get(CalendarEvent, event_id) if event_id else CalendarEvent(all_day=True, notes='')
        if event is None:
            return jsonify(error='Termin nicht gefunden.'), 404
        data=request.get_json(silent=True) or {}
        if not isinstance(data,dict):return jsonify(error='Ungültige Termineingaben.'),400
        try:
            targets=targets_for(event,data.get('scope','one'))
            preview=impact(targets) if event_id else {}
            if data.get('impact_token') and data['impact_token']!=preview['token']:
                return jsonify(error='Termine oder Stunden wurden inzwischen geändert. Bitte die Vorschau erneut öffnen.'),409
            if len(targets)>1 and not data.get('impact_token'):
                return jsonify(error='Serienänderung zunächst mit Vorschau bestätigen.'),409
            if request.method=='DELETE':
                action=data.get('time_action','keep')
                if action not in ('keep','delete'):raise ValueError('Stunden erhalten oder gemeinsam löschen wählen.')
                for target in targets:
                    if action=='keep' and (not target.preferences or target.preferences.performed):
                        for link in target.time_links:
                            old=link.entry
                            db.session.add(TimeEntry(person_id=old.person_id,worked_on=old.worked_on,minutes=old.minutes,
                                description=(old.description+' · Aus gelöschtem Kalendertermin übernommen')[:2000]))
                    db.session.delete(target)
                db.session.commit();return jsonify(ok=True,impact=preview)
            original_start=event.start_date or day(data.get('start_date'))
            original_end=event.end_date or day(data.get('end_date') or data.get('start_date'))
            start_delta=(day(data['start_date'])-original_start) if 'start_date' in data else timedelta()
            end_delta=(day(data['end_date'])-original_end) if data.get('end_date') else timedelta()
            for target in targets:
                fields={key:value for key,value in data.items() if key not in ('scope','impact_token')}
                if target.id!=event.id:
                    if 'start_date' in fields:fields['start_date']=(target.start_date+start_delta).isoformat()
                    if 'end_date' in fields:fields['end_date']=(target.end_date+end_delta).isoformat()
                apply_event(target,fields)
            db.session.commit()
            return jsonify(event=serialize(event),affected=len(targets)),200 if event_id else 201
        except (ValueError,TypeError) as exc:
            db.session.rollback();return jsonify(error=str(exc)),400

    def apply_event(event,data):
        try:
            if not isinstance(data, dict) or set(data) - {'title','start_date','end_date','all_day','start_time','end_time','notes','trade_ids','contractor_id','contractor_ids','performed','work'}:
                raise ValueError('Ungültige Termineingaben.')
            event.title = text(data.get('title', event.title), 'Titel', 160, True)
            event.start_date = day(data.get('start_date', event.start_date.isoformat() if event.start_date else None))
            event.end_date = day(data.get('end_date') or (event.end_date.isoformat() if event.end_date else event.start_date.isoformat()))
            if event.end_date < event.start_date:
                raise ValueError('Das Ende darf nicht vor dem Beginn liegen.')
            event.all_day = data.get('all_day', event.all_day)
            if type(event.all_day) is not bool:
                raise ValueError('Ganztägig muss ein Wahrheitswert sein.')
            if event.all_day:
                event.start_time = event.end_time = None
            else:
                event.start_time = clock(data.get('start_time', event.start_time.strftime('%H:%M') if event.start_time else None))
                event.end_time = clock(data.get('end_time', event.end_time.strftime('%H:%M') if event.end_time else None))
                if (event.end_date, event.end_time) <= (event.start_date, event.start_time):
                    raise ValueError('Das Terminende muss nach dem Beginn liegen.')
            event.notes = text(data.get('notes', event.notes), 'Notizen', 4000)
            if 'trade_ids' in data:
                ids = data['trade_ids']
                if not isinstance(ids, list) or len(ids) > 50 or any(type(x) is not int or x < 1 for x in ids) or len(ids) != len(set(ids)):
                    raise ValueError('Bitte gültige Gewerke auswählen.')
                if any(db.session.get(Trade, ident) is None for ident in ids):
                    raise ValueError('Bitte Gewerke aus diesem Projekt auswählen.')
                # Keep existing links to avoid delete/insert conflicts on unchanged pairs.
                event.trades[:] = [link for link in event.trades if link.trade_id in ids]
                current = {link.trade_id for link in event.trades}
                event.trades.extend(CalendarEventTrade(trade_id=ident) for ident in ids if ident not in current)
            if 'contractor_ids' in data or 'contractor_id' in data:
                if 'contractor_ids' in data and 'contractor_id' in data:
                    raise ValueError('Bitte nur eine Firmenzuordnung übermitteln.')
                ids = data.get('contractor_ids') if 'contractor_ids' in data else ([] if data['contractor_id'] is None else [data['contractor_id']])
                if not isinstance(ids, list) or len(ids) > 50 or any(type(x) is not int or x < 1 for x in ids) or len(ids) != len(set(ids)):
                    raise ValueError('Bitte gültige Firmen auswählen (maximal 50, ohne Duplikate).')
                if any(db.session.get(Contractor, ident) is None for ident in ids):
                    raise ValueError('Bitte Firmen aus diesem Projekt auswählen.')
                event.companies[:] = [link for link in event.companies if link.contractor_id in ids]
                current = {link.contractor_id for link in event.companies}
                event.companies.extend(CalendarEventCompany(contractor_id=ident) for ident in ids if ident not in current)
            if event.companies and event.trades:
                raise ValueError('Bitte entweder Firmen oder Gewerke verknüpfen.')
            if 'performed' in data:
                if type(data['performed']) is not bool:raise ValueError('Durchführung ausdrücklich bestätigen oder als geplant markieren.')
                if event.preferences:event.preferences.performed=data['performed']
                else:
                    model=db.Model.registry._class_registry['CalendarPreferences']
                    event.preferences=model(performed=data['performed'])
            if 'work' in data:
                model=db.Model.registry._class_registry['CalendarPreferences']
                if not event.preferences:event.preferences=model(performed=False)
                event.preferences.work_json=json.dumps(clean_work(data['work']))
            db.session.add(event)
            # Save the appointment and its derived daily entries in one transaction.
            with db.session.no_autoflush:
                sync_hours(event)
        except (ValueError, TypeError) as exc:
            db.session.rollback()
            raise ValueError(str(exc)) from exc

    return CalendarEvent, CalendarEventTrade, CalendarEventCompany, CalendarCompanyTime, serialize, sync_hours
