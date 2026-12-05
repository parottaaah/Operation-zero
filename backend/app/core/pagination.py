"""Cursor pagination helpers.

Cursors are opaque base64 values of ``<iso-timestamp>|<uuid>``. Keyset pagination
keeps queries bounded and stable while new rows are written.

A list endpoint that accepts filters also passes a ``cursor_scope`` fingerprint. The
fingerprint is appended to the cursor, and a cursor minted for one filter set is
rejected when presented with another: otherwise re-using a cursor after changing the
filters would silently skip or repeat rows. Cursors without a scope (every endpoint
that passes none) keep the original two-part format and stay valid.
"""

from __future__ import annotations

import base64
import binascii
import uuid
from datetime import datetime
from typing import Any

from app.core.errors import ValidationFailed


def encode_cursor(timestamp: datetime, row_id: uuid.UUID, scope: str | None = None) -> str:
    raw = f"{timestamp.isoformat()}|{row_id}"
    if scope:
        raw = f"{raw}|{scope}"
    return base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii").rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID, str | None]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        parts = raw.split("|", 2)
        if len(parts) == 2:
            ts_raw, id_raw = parts
            scope = None
        else:
            ts_raw, id_raw, scope = parts
        return datetime.fromisoformat(ts_raw), uuid.UUID(id_raw), scope
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise ValidationFailed("invalid pagination cursor") from exc


def paginate(
    session,
    model: Any,
    *,
    filters: list,
    order_column,
    limit: int,
    cursor: str | None,
    id_column=None,
    cursor_scope: str | None = None,
):
    """Return ``(rows, next_cursor)`` for a descending keyset pagination query.

    ``cursor_scope`` binds the cursor to the filter set it was minted for. Pass the
    same value on every page of one filtered listing.
    """
    id_column = id_column if id_column is not None else model.id
    query = session.query(model).filter(*filters)
    if cursor:
        ts, row_id, cursor_filters = decode_cursor(cursor)
        if (cursor_filters or None) != (cursor_scope or None):
            raise ValidationFailed("pagination cursor does not match these filters")
        query = query.filter((order_column < ts) | ((order_column == ts) & (id_column < row_id)))
    rows = query.order_by(order_column.desc(), id_column.desc()).limit(limit + 1).all()
    has_more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = (
        encode_cursor(order_column_value(rows[-1], order_column), rows[-1].id, cursor_scope)
        if has_more
        else None
    )
    return rows, next_cursor


def order_column_value(row: Any, order_column) -> datetime:
    key = getattr(order_column, "key", None) or "created_at"
    return getattr(row, key)


__all__ = ["encode_cursor", "decode_cursor", "paginate"]
