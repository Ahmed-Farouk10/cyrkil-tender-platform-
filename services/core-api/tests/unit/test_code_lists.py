"""CPV and HS codes are checked against official reference data before they are stored (AI-06, AI-07).

CPV: the official CPV 2008 list (EU Publications Office), shipped in app/reference/cpv_2008.json.
HS: the WCO 6-digit structure (chapter 01-97, chapter 77 reserved). The 6-digit subheading list itself is not
shipped, so a structurally valid HS code is only "VALID_STRUCTURE", never "verified".
"""

from app.core.code_lists import cpv_status, hs_status, official_cpv_count


def test_the_trial_cpv_is_in_the_official_cpv_2008_list() -> None:
    # Fails on the unchanged code: there is no code list module.
    assert cpv_status("42122220-8") == "OFFICIAL_CPV_2008"


def test_an_invented_cpv_is_not_in_the_official_list() -> None:
    assert cpv_status("99999999-9") == "NOT_IN_OFFICIAL_LIST"


def test_a_cpv_must_be_eight_digits() -> None:
    assert cpv_status("4212") == "INVALID_FORMAT"
    assert cpv_status("") == "INVALID_FORMAT"


def test_the_official_list_has_the_cpv_2008_code_count() -> None:
    assert official_cpv_count() == 9454


def test_hs_codes_must_have_the_six_digit_structure() -> None:
    assert hs_status("8413.70") == "VALID_STRUCTURE"
    assert hs_status("841370") == "VALID_STRUCTURE"
    assert hs_status("8413.7") == "INVALID_FORMAT"
    assert hs_status("8413.70.10") == "INVALID_FORMAT"


def test_hs_chapters_outside_the_nomenclature_are_refused() -> None:
    assert hs_status("77.01") == "INVALID_FORMAT"
    assert hs_status("98.01") == "INVALID_FORMAT"
    assert hs_status("00.01") == "INVALID_FORMAT"
