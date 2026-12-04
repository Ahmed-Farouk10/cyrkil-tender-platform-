"""The daily Workers AI budget, in neurons: what a model call costs and which route a request takes. Pure: no I/O.

Neurons are priced from Cloudflare's published USD rates: $0.011 buys 1,000 neurons. A call is charged the tokens its
response reports (its own count when present, else an estimate from characters), rounded up, so the budget only
ever over-counts. Routes at the account's daily ceiling (AI_DAILY_NEURON_BUDGET, below the free 10,000):
  PRIMARY       below 90% of the ceiling, and the tenant is within its share;
  CHEAPEST      from 90% of the ceiling: the cheap model when one is configured;
  FALLBACK_ONLY at 100% of the ceiling, or when the tenant has used its share: the fallback provider alone.
"""

from collections.abc import Mapping
import math
from typing import Literal

Route = Literal["PRIMARY", "CHEAPEST", "FALLBACK_ONLY"]

USD_PER_NEURON_BLOCK = 0.011  # $ per 1,000 neurons
NEURON_BLOCK = 1000
CHEAPEST_FROM = 0.9

# USD per million tokens (input, output), Workers AI pricing. A model not listed here is priced at the dearest rate.
USD_PER_MILLION_TOKENS: Mapping[str, tuple[float, float]] = {
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast": (0.293, 2.253),
    "@cf/openai/gpt-oss-120b": (0.35, 0.75),
    "@cf/google/gemma-4-26b-a4b-it": (0.10, 0.30),
    "@cf/zai-org/glm-4.7-flash": (0.0605, 0.40),
    "@cf/baai/bge-m3": (0.0118, 0.0),
    "@cf/baai/bge-reranker-base": (0.00311, 0.0),
}


def _neurons_per_million(model: str) -> tuple[float, float]:
    """Neurons per million input and output tokens: the USD price over $0.011, times 1,000."""
    if model in USD_PER_MILLION_TOKENS:
        price_in, price_out = USD_PER_MILLION_TOKENS[model]
    else:
        price_in = max(price for price, _ in USD_PER_MILLION_TOKENS.values())
        price_out = max(price for _, price in USD_PER_MILLION_TOKENS.values())
    scale = NEURON_BLOCK / USD_PER_NEURON_BLOCK
    return price_in * scale, price_out * scale


def neurons_for(model: str, input_tokens: int, output_tokens: int) -> int:
    """Neurons one call costs, rounded up so the budget over-counts rather than under-counts."""
    rate_in, rate_out = _neurons_per_million(model)
    return math.ceil((max(0, input_tokens) * rate_in + max(0, output_tokens) * rate_out) / 1_000_000)


def route_for(account_neurons: int, tenant_neurons: int, ceiling: int, tenant_share: int) -> Route:
    """The route for a request, from what the account and the tenant have spent today."""
    if ceiling <= 0 or account_neurons >= ceiling or tenant_neurons >= tenant_share:
        return "FALLBACK_ONLY"
    if account_neurons >= CHEAPEST_FROM * ceiling:
        return "CHEAPEST"
    return "PRIMARY"


def tenant_share(ceiling: int, share: float) -> int:
    """The neurons one tenant may spend today: its share of the account ceiling."""
    return math.floor(ceiling * min(max(share, 0.0), 1.0))
