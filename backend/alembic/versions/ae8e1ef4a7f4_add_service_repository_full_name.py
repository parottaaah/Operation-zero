"""add service repository full name

Revision ID: ae8e1ef4a7f4
Revises: 1a91b0c478a5
Create Date: 2026-12-05 17:16:38.824466
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = 'ae8e1ef4a7f4'
down_revision: str | None = '1a91b0c478a5'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Nullable column: existing services keep NULL (no repository linked yet)."""
    with op.batch_alter_table("services", schema=None) as batch_op:
        batch_op.add_column(sa.Column("repository_full_name", sa.String(length=200), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("services", schema=None) as batch_op:
        batch_op.drop_column("repository_full_name")
