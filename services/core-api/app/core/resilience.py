"""Outbound HTTP timeout, retry with exponential backoff + jitter, and circuit breaker."""

import asyncio
from collections.abc import Awaitable, Callable
import random
import time
from typing import Literal, TypeVar

import httpx

from app.config import settings

T = TypeVar("T")
CircuitState = Literal["CLOSED", "OPEN", "HALF_OPEN"]


class CircuitOpenError(RuntimeError):
    """Raised when a call is rejected because the circuit breaker is OPEN."""


def build_http_timeout(total_seconds: float | None = None) -> httpx.Timeout:
    """Build a bounded httpx.Timeout from settings or explicit override."""
    timeout = total_seconds if total_seconds is not None else settings.http_timeout_seconds
    return httpx.Timeout(timeout, connect=min(3.0, timeout))


async def retry_with_backoff(
    fn: Callable[[], Awaitable[T]],
    max_attempts: int = 3,
    base_delay: float = 0.2,
    retry_exceptions: tuple[type[BaseException], ...] = (Exception,),
) -> T:
    """Execute async callable with exponential backoff and full jitter."""
    if max_attempts < 1:
        raise ValueError("max_attempts must be >= 1")

    last_exc: BaseException | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            return await fn()
        except retry_exceptions as exc:
            last_exc = exc
            if attempt >= max_attempts:
                break
            delay = base_delay * (2 ** (attempt - 1))
            jitter = random.uniform(0.0, delay * 0.5)
            await asyncio.sleep(delay + jitter)

    assert last_exc is not None
    raise last_exc


class CircuitBreaker:
    """Async three-state circuit breaker (CLOSED -> OPEN -> HALF_OPEN)."""

    def __init__(
        self,
        failure_threshold: int | None = None,
        recovery_seconds: float | None = None,
    ) -> None:
        self.failure_threshold = (
            failure_threshold if failure_threshold is not None else settings.cb_failure_threshold
        )
        self.recovery_seconds = (
            recovery_seconds if recovery_seconds is not None else settings.cb_recovery_seconds
        )
        self._state: CircuitState = "CLOSED"
        self._failure_count: int = 0
        self._opened_at: float = 0.0

    @property
    def state(self) -> CircuitState:
        """Current circuit state, transitioning OPEN -> HALF_OPEN after recovery_seconds."""
        if self._state == "OPEN" and (time.monotonic() - self._opened_at) >= self.recovery_seconds:
            self._state = "HALF_OPEN"
        return self._state

    async def call(self, fn: Callable[[], Awaitable[T]]) -> T:
        """Invoke async callable through the circuit breaker."""
        if self.state == "OPEN":
            raise CircuitOpenError("Circuit breaker is OPEN")

        try:
            result = await fn()
        except CircuitOpenError:
            raise
        except Exception:
            self._failure_count += 1
            if self._state == "HALF_OPEN" or self._failure_count >= self.failure_threshold:
                self._state = "OPEN"
                self._opened_at = time.monotonic()
            raise

        self._failure_count = 0
        self._state = "CLOSED"
        return result
