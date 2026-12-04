"""Routing rules: webhook host allowlist, env-key rule, message formatting and the no-send-without-key rule. Pure, no database."""

import asyncio
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from app.modules.alerts import delivery, service
from app.modules.alerts.rules import (
    channel_body,
    is_routing_env_key,
    resolve_webhook,
    route_target,
    routed_text,
    webhook_host_allowed,
)
from app.modules.saved_searches.rules import closing_utc_of, routed_payload
from app.modules.saved_searches.schemas import CreateRoutingRuleRequest, MatchedNotice

SLACK_URL = "https://hooks.slack.com/services/T000/B000/XXXX"
TEAMS_URL = "https://contoso.webhook.office.com/webhookb2/abc@def/IncomingWebhook/ghi/jkl"
LOGIC_URL = "https://prod-12.westeurope.logic.azure.com/workflows/abc/triggers/manual/paths/invoke"


@pytest.mark.parametrize("url", [SLACK_URL, TEAMS_URL, LOGIC_URL])
def test_allowed_webhook_hosts_are_accepted(url: str) -> None:
    assert webhook_host_allowed(url) is True


@pytest.mark.parametrize(
    "url",
    [
        "http://hooks.slack.com/services/x",
        "https://hooks.slack.com.evil.com/services/x",
        "https://hooks.slack.com@evil.com/services/x",
        "https://evilwebhook.office.com/x",
        "https://logic.azure.com.evil.net/x",
        "https://evil.example.com/hooks.slack.com",
        "ftp://hooks.slack.com/x",
        "not a url",
        "",
    ],
)
def test_look_alike_or_non_https_hosts_are_refused(url: str) -> None:
    assert webhook_host_allowed(url) is False


@pytest.mark.parametrize("key", ["ROUTING_WEBHOOK_COMMERCIAL", "ROUTING_WEBHOOK_TEAM_2"])
def test_routing_env_keys_are_accepted(key: str) -> None:
    assert is_routing_env_key(key) is True


@pytest.mark.parametrize(
    "key", ["DATABASE_URL", "ROUTING_WEBHOOK_", "routing_webhook_lower", "ROUTING_WEBHOOK_x", "OUTBOX_WEBHOOK_URL"]
)
def test_other_env_keys_are_refused(key: str) -> None:
    assert is_routing_env_key(key) is False


def test_missing_key_resolves_to_not_connected_and_no_url() -> None:
    assert resolve_webhook("ROUTING_WEBHOOK_COMMERCIAL", {}) == (None, "NOT_CONNECTED")


def test_blank_key_value_counts_as_not_connected() -> None:
    assert resolve_webhook("ROUTING_WEBHOOK_COMMERCIAL", {"ROUTING_WEBHOOK_COMMERCIAL": "   "}) == (
        None,
        "NOT_CONNECTED",
    )


def test_disallowed_url_in_key_is_refused_not_sent() -> None:
    env = {"ROUTING_WEBHOOK_COMMERCIAL": "https://hooks.slack.com.evil.com/x"}
    assert resolve_webhook("ROUTING_WEBHOOK_COMMERCIAL", env) == (None, "URL_HOST_NOT_ALLOWED")


def test_connected_key_resolves_to_its_url() -> None:
    env = {"ROUTING_WEBHOOK_COMMERCIAL": f"﻿  {SLACK_URL}\n"}
    assert resolve_webhook("ROUTING_WEBHOOK_COMMERCIAL", env) == (SLACK_URL, None)


def test_inactive_rule_waits_and_sends_nothing() -> None:
    env = {"ROUTING_WEBHOOK_COMMERCIAL": SLACK_URL}
    assert route_target(False, "ROUTING_WEBHOOK_COMMERCIAL", env) == (None, "RULE_INACTIVE")


def test_slack_and_teams_bodies() -> None:
    assert channel_body("SLACK", "hi") == {"text": "hi"}
    teams = channel_body("TEAMS", "hi")
    assert teams["@type"] == "MessageCard"
    assert teams["text"] == "hi"


def test_routed_text_escapes_source_text_and_marks_missing_facts() -> None:
    payload = {"title": "Pumps <@here> & valves", "buyer": None, "country": "FR", "deadline": None, "link": None}
    text = routed_text(payload)
    assert "Pumps &lt;@here&gt; &amp; valves" in text
    assert "Buyer: not published" in text
    assert "Closes: not published" in text
    assert "<" not in text and ">" not in text


def test_closing_is_utc_only_when_the_deadline_names_a_timezone() -> None:
    assert closing_utc_of("2026-12-10T12:00:00+02:00") == "2026-12-10T10:00:00+00:00"
    assert closing_utc_of("2026-12-10T12:00:00Z") == "2026-12-10T12:00:00+00:00"
    assert closing_utc_of("2026-12-10") is None
    assert closing_utc_of("2026-12-10T12:00:00") is None
    assert closing_utc_of(None) is None


def test_routed_payload_carries_the_match_without_a_tender_id() -> None:
    notice = MatchedNotice(
        portal="TED_EU",
        external_ref="123-2026",
        title="Submersible pumps",
        deadline="2026-12-10T12:00:00Z",
        buyer_name="Ministry of Water",
        country="FR",
        official_url="https://ted.europa.eu/notice/123",
    )
    rule_id = uuid4()
    payload = routed_payload(rule_id, notice)
    assert payload["rule_id"] == str(rule_id)
    assert payload["tender_id"] is None
    assert payload["buyer"] == "Ministry of Water"
    assert payload["closing_utc"] == "2026-12-10T12:00:00+00:00"
    assert payload["link"] == "https://ted.europa.eu/notice/123"


def test_routing_key_outside_the_prefix_is_rejected_by_the_request_schema() -> None:
    with pytest.raises(ValidationError):
        CreateRoutingRuleRequest(channel="SLACK", label="Commercial", webhook_env_key="DATABASE_URL")
    ok = CreateRoutingRuleRequest(channel="TEAMS", label=" Commercial ", webhook_env_key="ROUTING_WEBHOOK_COMMERCIAL")
    assert ok.label == "Commercial"


def test_send_routed_posts_nothing_when_the_key_is_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    rule = SimpleNamespace(
        active=True, channel="SLACK", webhook_env_key="ROUTING_WEBHOOK_MISSING_IN_TEST", tenant_id=UUID(int=1)
    )
    sent: list[str] = []

    async def fake_get_rule(session: object, tenant_id: UUID, rule_id: UUID) -> SimpleNamespace:
        return rule

    async def fake_send(url: str, body: dict) -> None:
        sent.append(url)
        return None

    monkeypatch.setattr(service.repository, "get_routing_rule", fake_get_rule)
    monkeypatch.setattr(delivery, "send_message", fake_send)
    monkeypatch.delenv("ROUTING_WEBHOOK_MISSING_IN_TEST", raising=False)
    event = SimpleNamespace(
        tenant_id=UUID(int=1), payload_json={"rule_id": str(uuid4()), "title": "x"}
    )
    code = asyncio.run(service._send_routed(None, event))  # type: ignore[arg-type]
    assert code == "NOT_CONNECTED"
    assert sent == []


def test_checked_at_send_time_not_at_rule_time() -> None:
    # The owner can set the key after the rule exists; the environment is read when sending.
    assert route_target(True, "ROUTING_WEBHOOK_LATER", {}) == (None, "NOT_CONNECTED")
    assert route_target(True, "ROUTING_WEBHOOK_LATER", {"ROUTING_WEBHOOK_LATER": SLACK_URL}) == (SLACK_URL, None)

