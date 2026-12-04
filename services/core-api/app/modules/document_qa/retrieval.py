"""Pure retrieval helpers: fuse the semantic and lexical rankings, and turn a question into a full-text query."""

from collections.abc import Hashable, Sequence
import re
from typing import TypeVar

RRF_K = 60

_WORD = re.compile(r"[^\W_]+")
# Words that appear in nearly every passage. Dropped so a question's filler cannot pass the relevance gate.
_STOPWORDS = frozenset(
    {
        "the", "and", "for", "are", "was", "what", "when", "where", "which", "who", "how", "does", "from", "with",
        "that", "this", "have", "has", "will", "shall", "must", "any", "all", "its", "there", "their", "about",
        "les", "des", "une", "pour", "dans", "est", "sont", "quel", "quelle", "quels", "quelles", "que", "qui",
    }
)

T = TypeVar("T", bound=Hashable)


def reciprocal_rank_fusion(rankings: Sequence[Sequence[T]], k: int = RRF_K) -> list[tuple[T, float]]:
    """Each item scores 1 / (k + rank) in every ranking it appears in. Best first; ties keep first-seen order."""
    scores: dict[T, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return sorted(scores.items(), key=lambda pair: -pair[1])


def lexical_query(question: str) -> str:
    """An OR query of the question's content words for to_tsquery('simple'). Empty when none remain."""
    words = []
    for word in _WORD.findall(question.lower()):
        if len(word) >= 3 and word not in _STOPWORDS and word not in words:
            words.append(word)
    return " | ".join(words)
