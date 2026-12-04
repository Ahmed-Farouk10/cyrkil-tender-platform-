"""Pure rules of supply-route alerts: which supply options a change makes worth re-checking. No I/O."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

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
