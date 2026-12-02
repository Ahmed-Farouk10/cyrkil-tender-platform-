"""SSRF protection and external URL allowlist validation."""

import ipaddress
from urllib.parse import urlparse

ALLOWED_HOSTS = {"api.ted.europa.eu"}


class SsrfViolationError(ValueError):
    """Raised when an external URL violates the SSRF allowlist policy."""


def _is_blocked_ip(host: str) -> bool:
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return (
        ip.is_loopback
        or ip.is_private
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def validate_external_url(url: str) -> str:
    """Validate that an external URL uses HTTPS and targets an allowlisted public host."""
    parsed = urlparse(url)
    if parsed.scheme.lower() != "https":
        raise SsrfViolationError(f"Only HTTPS URLs are allowed: {url}")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise SsrfViolationError(f"Missing hostname in URL: {url}")

    if hostname in {"localhost", "localhost.localdomain"} or _is_blocked_ip(hostname):
        raise SsrfViolationError(f"Blocked internal/private host: {hostname}")

    if hostname not in ALLOWED_HOSTS:
        raise SsrfViolationError(f"Host not in SSRF allowlist: {hostname}")

    return url
