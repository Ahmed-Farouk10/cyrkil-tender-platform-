"""Pure rules of supply-route alerts: which supply options a change makes worth re-checking. No I/O."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlsplit

RouteChange = Literal["requirement", "origin_eligibility", "duty"]


@dataclass(frozen=True)
class OptionRef:
    option_id: str
    origin_country: str


def affected_option_ids(
    change: RouteChange,
    options: Sequence[OptionRef],
    *,
    origin_country: str | None = None,
    option_id: str | None = None,
) -> list[str]:
    """A requirement touches every option, an origin only the options from that country, a duty only its option."""
    if change == "requirement":
        return [option.option_id for option in options]
    if change == "origin_eligibility":
        return [option.option_id for option in options if option.origin_country == origin_country]
    return [option.option_id for option in options if option.option_id == option_id]


# Routing: a rule sends to a webhook named by an env key. Pure: no I/O, the caller passes the environment.
ROUTING_ENV_KEY = re.compile(r"ROUTING_WEBHOOK_[A-Z0-9_]{1,50}")
# Waiting codes keep the event pending until the owner connects the channel or re-activates the rule.
WAITING_CODES = frozenset({"NOT_CONNECTED", "RULE_INACTIVE"})
# Final codes fail the event at once: the target is refused or gone, and retrying cannot change that.
FINAL_CODES = frozenset({"RULE_REMOVED", "URL_HOST_NOT_ALLOWED"})
_ALLOWED_WEBHOOK_HOSTS = frozenset({"hooks.slack.com"})
_ALLOWED_WEBHOOK_SUFFIXES = (".webhook.office.com", ".logic.azure.com")


def is_routing_env_key(key: str) -> bool:
    """Only ROUTING_WEBHOOK_* keys can be read, so a rule can never send another secret out."""
    return ROUTING_ENV_KEY.fullmatch(key) is not None


def webhook_host_allowed(url: str) -> bool:
    """https only, and only Slack or Microsoft Teams hosts; a look-alike such as hooks.slack.com.evil.com is refused."""
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
    except ValueError:
        return False
    if parts.scheme != "https" or not host:
        return False
    return host in _ALLOWED_WEBHOOK_HOSTS or host.endswith(_ALLOWED_WEBHOOK_SUFFIXES)


def resolve_webhook(env_key: str, environ: Mapping[str, str]) -> tuple[str | None, str | None]:
    """(url, None) when connected, else (None, code). The URL is returned only to the sender, never to a response."""
    url = (environ.get(env_key) or "").lstrip("\ufeff").strip()
    if not url:
        return None, "NOT_CONNECTED"
    if not webhook_host_allowed(url):
        return None, "URL_HOST_NOT_ALLOWED"
    return url, None


def route_target(active: bool, env_key: str, environ: Mapping[str, str]) -> tuple[str | None, str | None]:
    """Where a routed event goes now: (url, None) to send, else (None, code) with nothing sent."""
    if not active:
        return None, "RULE_INACTIVE"
    return resolve_webhook(env_key, environ)


def _escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def routed_text(payload: Mapping[str, Any]) -> str:
    """One line for a routed match; missing facts read as not published, and source text is escaped."""
    closing = payload.get("closing_utc") or payload.get("deadline") or "not published"
    parts = [
        "CYRKIL Tenders: new match",
        str(payload.get("title") or "Untitled notice"),
        f"Buyer: {payload.get('buyer') or 'not published'}",
        f"Country: {payload.get('country') or 'not published'}",
        f"Closes: {closing}",
        f"Link: {payload.get('link') or 'not published'}",
    ]
    return _escape(" | ".join(parts))


def channel_body(channel: str, text: str) -> dict[str, Any]:
    """Slack takes {text}; Teams takes a plain MessageCard with the same text."""
    if channel == "TEAMS":
        return {
            "@type": "MessageCard",
            "@context": "https://schema.org/extensions",
            "summary": "CYRKIL tender match",
            "text": text,
        }
    return {"text": text}
