"""Multiple companies per appointment; preserve existing generated time entries."""
from alembic import op
import sqlalchemy as sa
revision='0049'
down_revision='0048'
branch_labels=None
depends_on=None


def upgrade():
    connection=op.get_bind()
    unique=sa.inspect(connection).get_unique_constraints('calendar_event_company')
    old=next((x for x in unique if x['column_names']==['event_id']),None)
    if old:
        with op.batch_alter_table('calendar_event_company',naming_convention={'uq':'uq_%(table_name)s_%(column_0_name)s'}) as batch:
            batch.drop_constraint(old['name'] or 'uq_calendar_event_company_event_id',type_='unique')
            batch.create_unique_constraint('uq_calendar_event_company',['event_id','contractor_id'])
    if 'contractor_id' not in {x['name'] for x in sa.inspect(connection).get_columns('calendar_company_time')}:
        op.add_column('calendar_company_time',sa.Column('contractor_id',sa.Integer(),nullable=True))
        connection.execute(sa.text('''UPDATE calendar_company_time SET contractor_id = (
            SELECT company.contractor_id FROM calendar_event_company AS company
            WHERE company.event_id = calendar_company_time.event_id)'''))
        if connection.execute(sa.text('SELECT COUNT(*) FROM calendar_company_time WHERE contractor_id IS NULL')).scalar():
            raise RuntimeError('Kalenderstunden ohne Firmenzuordnung gefunden. Migration wurde abgebrochen; Daten bleiben erhalten.')
        with op.batch_alter_table('calendar_company_time') as batch:
            batch.drop_constraint('uq_calendar_company_day',type_='unique')
            batch.alter_column('contractor_id',existing_type=sa.Integer(),nullable=False)
            batch.create_foreign_key('fk_calendar_time_contractor','contractor',['contractor_id'],['id'])
            batch.create_unique_constraint('uq_calendar_company_day',['event_id','contractor_id','worked_on'])
            batch.create_index('ix_calendar_company_time_contractor_id',['contractor_id'])


def downgrade():
    raise RuntimeError('Bitte ein geprüftes vollständiges Backup wiederherstellen.')
