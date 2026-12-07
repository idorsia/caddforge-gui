"""Bounded, byte-exact tiles of worker-published row-major float64 matrices."""

from __future__ import annotations

import math
import struct
from pathlib import Path
from typing import Any


def matrix_tile(item: dict[str, Any], root: Path, row: int, column: int) -> dict[str, Any]:
    """Read at most 64 by 64 cells; reject malformed or unowned resources."""
    rows, columns = item.get("rows"), item.get("columns")
    if any(type(n) is not int or not 1 <= n <= 10000 for n in (rows, columns)):
        raise ValueError("Invalid matrix dimensions")
    path = Path(item["path"])
    path = (path if path.is_absolute() else root / path).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Matrix must be a recorded job artifact")
    if path.stat().st_size != rows * columns * 8:
        raise ValueError("Matrix byte count does not match its dimensions")
    row, column = min(max(0, row), rows - 1), min(max(0, column), columns - 1)
    height, width = min(64, rows - row), min(64, columns - column)
    values = []
    with path.open("rb") as stream:
        for i in range(row, row + height):
            stream.seek((i * columns + column) * 8)
            data = stream.read(width * 8)
            if len(data) != width * 8:
                raise ValueError("Matrix changed during preview")
            values.append(
                [v if math.isfinite(v) else None for v in struct.unpack(f"<{width}d", data)]
            )
    return {
        "label": item.get("label", "Matrix"),
        "values": values,
        "adjacent_states": item.get("adjacent_states") is True,
        "rows": [str(i) for i in range(row, row + height)],
        "columns": [str(i) for i in range(column, column + width)],
        "row_offset": row,
        "column_offset": column,
        "total_rows": rows,
        "total_columns": columns,
    }
