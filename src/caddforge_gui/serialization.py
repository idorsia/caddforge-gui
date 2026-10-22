"""Keep absent scientific measurements JSON-safe without inventing zeroes."""

from __future__ import annotations

import math
from typing import Any


def finite_json(value: Any) -> Any:
    """Replace non-finite numbers with null recursively at the presentation boundary."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {key: finite_json(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [finite_json(item) for item in value]
    return value
