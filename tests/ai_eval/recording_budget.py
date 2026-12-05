"""Offline-tested reservation ledger for a future explicitly approved recording.

This module does not validate provider pricing or contain a provider transport. It does not enable a live run.
"""

from datetime import UTC, datetime, timedelta
import hashlib
import json
import re
import sqlite3
from pathlib import Path
from typing import Callable, Any

LIMIT = 1500


def fingerprint(value: Any) -> str:
    data = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(data).hexdigest()


class BudgetError(RuntimeError):
    pass


class Ledger:
    def __init__(self, path: Path, manifest: dict[str, Any]):
        self.path = path
        self.manifest_hash = fingerprint(manifest)
        if manifest.get("provider") != "cloudflare" or manifest.get("fallback") != "disabled":
            raise BudgetError("Only Cloudflare without fallback is supported")
        if not manifest.get("model") or not manifest.get("prompt") or not manifest.get("schema"):
            raise BudgetError("Model, prompt and schema must be pinned")
        if not manifest.get("operations") or not manifest.get("passages"):
            raise BudgetError("Operations and ordered passages must be pinned")
        for passage in manifest["passages"]:
            if not passage.get("id") or not re.fullmatch(r"[0-9a-f]{64}", passage.get("sha256", "")):
                raise BudgetError("Every passage needs an id and SHA-256")
        self.manifest = manifest
        with sqlite3.connect(self.path) as db:
            db.execute("CREATE TABLE IF NOT EXISTS manifest (hash TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS reservations (id INTEGER PRIMARY KEY, model TEXT NOT NULL, amount INTEGER NOT NULL)")
            row = db.execute("SELECT hash FROM manifest").fetchone()
            if row and row[0] != self.manifest_hash:
                raise BudgetError("Recording manifest differs from existing ledger")
            if not row:
                db.execute("INSERT INTO manifest VALUES (?)", (self.manifest_hash,))

    def reserve(self, model: str, operation: str, upper_bound: int, now: datetime, duration: timedelta) -> int:
        if model != self.manifest["model"] or operation not in self.manifest["operations"]:
            raise BudgetError("Unapproved model or operation")
        if type(upper_bound) is not int or upper_bound <= 0 or duration <= timedelta(0):
            raise BudgetError("A positive reservation and duration are required")
        if now.tzinfo is None:
            raise BudgetError("UTC-aware time is required")
        now = now.astimezone(UTC)
        end = now.replace(hour=6, minute=0, second=0, microsecond=0)
        if now.hour >= 6 or now + duration >= end:
            raise BudgetError("Dispatch could leave the UTC window")
        with sqlite3.connect(self.path, isolation_level=None) as db:
            db.execute("BEGIN IMMEDIATE")
            spent = db.execute("SELECT COALESCE(SUM(amount), 0) FROM reservations WHERE model = ?", (model,)).fetchone()[0]
            if spent + upper_bound > LIMIT:
                db.rollback()
                raise BudgetError("Model budget exhausted")
            cursor = db.execute("INSERT INTO reservations (model, amount) VALUES (?, ?)", (model, upper_bound))
            db.commit()
            return int(cursor.lastrowid)

    def validate_inputs(self, prompt: str, schema: dict[str, Any], passages: list[dict[str, str]]) -> None:
        if prompt != self.manifest["prompt"] or schema != self.manifest["schema"]:
            raise BudgetError("Prompt or schema changed")
        actual = [{"id": p["id"], "sha256": hashlib.sha256(p["text"].encode("utf-8")).hexdigest()} for p in passages]
        if actual != self.manifest["passages"]:
            raise BudgetError("Passage order or contents changed")

    def dispatch(self, model: str, operation: str, upper_bound: int, now: datetime, duration: timedelta,
                 send: Callable[[], Any], *, prompt: str, schema: dict[str, Any],
                 passages: list[dict[str, str]]) -> Any:
        self.validate_inputs(prompt, schema, passages)
        self.reserve(model, operation, upper_bound, now, duration)
        # Reservations are deliberately never released: failures, timeouts, and unknown usage remain charged.
        return send()
