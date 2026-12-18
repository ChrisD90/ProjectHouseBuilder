"""Shared helper: the newest Alembic revision shipped in ``migrations/versions``.

Tests that check "the database ends up on the latest schema" compare against
this value instead of a hard-coded revision id, so adding a migration does not
silently turn those safety checks into stale failures. ``get_current_head``
raises if the migration graph ever has more than one head, which keeps that
invariant checked as well.
"""
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

ROOT = Path(__file__).resolve().parents[1]


def head_revision() -> str:
    config = Config(str(ROOT / 'alembic.ini'))
    head = ScriptDirectory.from_config(config).get_current_head()
    if not head:
        raise RuntimeError('No Alembic migrations found.')
    return head


HEAD_REVISION = head_revision()
