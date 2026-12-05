"""Offline-only deadline selector checks."""
from pathlib import Path
import sys
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "tests" / "ai_eval"))
from deadline_experiment import select  # noqa: E402


def test_selects_exact_source_span_and_checks_entity():
    chunk = uuid4()
    text = "Ville : Drancy\nDate limite de réception des offres : 07/09/2026 à 12:00"
    result = select("Quelle est la date limite de réception des offres à Drancy ?", {chunk: text})
    assert result is not None
    assert result.text == result.citations[0].quote
    assert result.text in text
    assert select("Quelle est la date limite de réception des offres à Brignoles ?", {chunk: text}) is None


def test_conflicting_dates_and_lot_questions_abstain():
    a, b = uuid4(), uuid4()
    passages = {a: "Date limite de réception des offres : 07/09/2026 à 12:00",
                b: "Date limite de réception des offres : 08/09/2026 à 12:00"}
    assert select("Quelle est la date limite de réception des offres ?", passages) is None
    assert select("Quelle est la date limite de réception des offres du lot 1 ?", {a: passages[a]}) is None


def test_other_fields_and_appeal_deadline_are_not_selected():
    text = "Date limite de recours : 07/09/2026 à 12:00"
    assert select("Quelle est la date limite de réception des offres ?", {uuid4(): text}) is None
    assert select("Quel est le montant des pénalités de retard ?", {uuid4(): text}) is None


def test_multiple_lots_are_not_assumed_to_share_a_deadline():
    text = "LOT-0001\nDate limite de réception des offres : 07/09/2026 à 12:00\nLOT-0002"
    assert select("Quelle est la date limite de réception des offres ?", {uuid4(): text}) is None


def test_near_number_uses_the_recorded_validity_not_the_question_premise():
    text = "Date limite de validité de l’offre : 5 Mois"
    result = select("La durée de validité de l'offre est-elle de 6 mois ?", {uuid4(): text})
    assert result is not None
    assert result.text == text
