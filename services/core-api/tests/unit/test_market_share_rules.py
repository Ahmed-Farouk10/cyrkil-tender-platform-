"""Market share of imported awards: count share, and value share kept apart per currency."""

from decimal import Decimal

from app.modules.analytics.rules import WinnerShare, market_shares


def _share(shares: list[WinnerShare], winner: str) -> WinnerShare:
    return next(s for s in shares if s.winner == winner)


def test_count_share_is_each_winners_part_of_the_named_awards() -> None:
    shares, unnamed = market_shares(
        [
            ("Acme", "EUR", Decimal("100")),
            ("Acme", "EUR", Decimal("100")),
            ("Acme", "EUR", Decimal("100")),
            ("Beta", "EUR", Decimal("50")),
            (None, "EUR", Decimal("999")),
        ]
    )
    assert unnamed == 1
    assert _share(shares, "Acme").award_count == 3
    assert _share(shares, "Acme").count_share == Decimal("0.7500")
    assert _share(shares, "Beta").count_share == Decimal("0.2500")
    assert shares[0].winner == "Acme"


def test_value_share_is_computed_per_currency_and_never_mixes_currencies() -> None:
    # Acme wins 300 EUR of 400 EUR, and 1000 USD of 1000 USD. Beta wins 100 EUR only.
    shares, _ = market_shares(
        [
            ("Acme", "EUR", Decimal("300")),
            ("Acme", "USD", Decimal("1000")),
            ("Beta", "EUR", Decimal("100")),
        ]
    )
    acme = _share(shares, "Acme")
    assert acme.value_share_by_currency == {"EUR": Decimal("0.7500"), "USD": Decimal("1.0000")}
    beta = _share(shares, "Beta")
    assert beta.value_share_by_currency == {"EUR": Decimal("0.2500")}
    assert "USD" not in beta.value_share_by_currency


def test_award_without_value_counts_in_count_share_only() -> None:
    shares, _ = market_shares([("Acme", "EUR", Decimal("100")), ("Beta", None, None), ("Beta", "EUR", None)])
    beta = _share(shares, "Beta")
    assert beta.award_count == 2
    assert beta.valued_count == 0
    assert beta.value_share_by_currency == {}
    assert _share(shares, "Acme").value_share_by_currency == {"EUR": Decimal("1.0000")}


def test_shares_round_half_up_to_four_places() -> None:
    shares, _ = market_shares([("A", "EUR", Decimal("1")), ("B", "EUR", Decimal("2"))])
    assert _share(shares, "A").value_share_by_currency == {"EUR": Decimal("0.3333")}
    assert _share(shares, "B").value_share_by_currency == {"EUR": Decimal("0.6667")}


def test_no_named_winner_gives_no_shares() -> None:
    shares, unnamed = market_shares([(None, "EUR", Decimal("5")), ("", "EUR", Decimal("5"))])
    assert shares == []
    assert unnamed == 2
