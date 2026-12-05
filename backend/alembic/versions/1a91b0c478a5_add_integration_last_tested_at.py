"""add integration last tested at

Revision ID: 1a91b0c478a5
Revises: 5ccac1b7640c
Create Date: 2026-12-05 17:13:50.359858
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '1a91b0c478a5'
down_revision: str | None = '5ccac1b7640c'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Nullable column: existing rows keep NULL, so no backfill is required."""
    with op.batch_alter_table("integrations", schema=None) as batch_op:
        batch_op.add_column(sa.Column("last_tested_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("integrations", schema=None) as batch_op:
        batch_op.drop_column("last_tested_at")
