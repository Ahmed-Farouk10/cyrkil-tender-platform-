from app.modules.alerts.rules import OptionRef, affected_option_ids

OPTIONS = [
    OptionRef(option_id="a", origin_country="CN"),
    OptionRef(option_id="b", origin_country="TR"),
    OptionRef(option_id="c", origin_country="CN"),
]


def test_requirement_change_affects_every_option() -> None:
    assert affected_option_ids("requirement", OPTIONS) == ["a", "b", "c"]


def test_origin_change_affects_only_options_from_that_country() -> None:
    assert affected_option_ids("origin_eligibility", OPTIONS, origin_country="CN") == ["a", "c"]


def test_origin_change_with_no_matching_option_affects_nothing() -> None:
    assert affected_option_ids("origin_eligibility", OPTIONS, origin_country="MA") == []


def test_duty_change_affects_only_its_option() -> None:
    assert affected_option_ids("duty", OPTIONS, option_id="b") == ["b"]


def test_duty_change_for_unknown_option_affects_nothing() -> None:
    assert affected_option_ids("duty", OPTIONS, option_id="zzz") == []


def test_no_options_means_nothing_to_re_check() -> None:
    assert affected_option_ids("requirement", []) == []
