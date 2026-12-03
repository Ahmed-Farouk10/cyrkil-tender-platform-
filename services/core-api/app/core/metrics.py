"""Prometheus metrics for HTTP latency and CYRKIL governance invariants (Layer 09)."""

from prometheus_client import Counter, Histogram

HTTP_REQUEST_DURATION = Histogram(
    "cyrkil_http_request_duration_seconds",
    "HTTP request latency by route template (p50/p95/p99 via histogram_quantile).",
    ["method", "route", "status"],
)
EXPORT_LOCK_BLOCKS = Counter(
    "cyrkil_export_lock_blocks_total",
    "Bid exports blocked with 409 STALE_VERSION_APPROVAL_BLOCKED.",
)
OPTIMISTIC_LOCK_CONFLICTS = Counter(
    "cyrkil_optimistic_lock_conflicts_total",
    "Bid section transitions rejected with 409 OPTIMISTIC_LOCK_CONFLICT.",
)
ROLE_DENIALS = Counter(
    "cyrkil_role_denials_total",
    "Section approvals and official exports rejected with 403 ROLE_NOT_PERMITTED.",
)
OUTBOX_DELIVERED = Counter(
    "cyrkil_outbox_delivered_total",
    "Outbox events accepted by the delivery webhook.",
)
OUTBOX_DELIVERY_FAILURES = Counter(
    "cyrkil_outbox_delivery_failures_total",
    "Failed outbox delivery attempts (retried until the event is marked FAILED).",
)
ADDENDUM_DIFF_DURATION = Histogram(
    "cyrkil_addendum_diff_duration_seconds",
    "Time to compute a tender version (addendum) diff.",
)
