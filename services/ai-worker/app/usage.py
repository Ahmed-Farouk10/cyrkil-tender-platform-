"""Tokens spent by the model calls behind one response. Counted here, priced in core-api (no rates in this service).

A request starts a fresh list; every model call the request makes appends to it. A cache hit makes no call, so it adds
nothing. The list is per asyncio task, so concurrent requests never mix their counts.
"""

from contextvars import ContextVar
from typing import Any

_CALLS: ContextVar[list[dict[str, Any]] | None] = ContextVar("ai_usage_calls", default=None)


def start_usage() -> None:
    _CALLS.set([])


def record_usage(model: str, input_tokens: int, output_tokens: int, measured: bool) -> None:
    calls = _CALLS.get()
    if calls is not None:
        calls.append(
            {"model": model, "input_tokens": max(0, int(input_tokens)), "output_tokens": max(0, int(output_tokens)),
             "measured": measured}
        )


def usage_summary() -> dict[str, Any] | None:
    """Summed over the request's calls, or None when no call was made (for example a cache hit)."""
    calls = _CALLS.get() or []
    if not calls:
        return None
    return {
        "model": calls[-1]["model"],
        "input_tokens": sum(c["input_tokens"] for c in calls),
        "output_tokens": sum(c["output_tokens"] for c in calls),
        "calls": len(calls),
        "measured": all(c["measured"] for c in calls),
    }
