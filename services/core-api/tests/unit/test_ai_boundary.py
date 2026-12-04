"""AI boundary: deterministic modules must not reach an AI provider or the ai-worker.

Model output may only enter the product through the guarded AI path described in docs/AI_BOUNDARY.md. This test walks
every file under app/modules and fails if one of them imports the AI client, names the worker client, addresses the
worker, or imports a model provider SDK. The scan is AST-based, so docstrings and comments never trip it, and it
discovers modules by walking the tree, so a new module is covered without being listed anywhere.

Known limit: dynamic imports (importlib, __import__) are not seen by a static scan. Code review covers those.
"""

import ast
from dataclasses import dataclass
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[4]
MODULES_ROOT = Path(__file__).resolve().parents[2] / "app" / "modules"

# Packages allowed to call AI. document_qa answers questions from passages; a person confirms each answer
# (POST .../ask/{answer_id}/confirm). bid_inputs proposes bid inputs from passages; a person confirms each item
# (POST .../items/{item_key}/confirm) and nothing reaches the bid card. Adding one needs a PR that names the
# human decision point it feeds (docs/AI_BOUNDARY.md).
AI_FACING_MODULES: frozenset[str] = frozenset({"document_qa", "bid_inputs"})

FORBIDDEN_IMPORT_ROOTS = (
    "app.core.ai_client",
    "openai",
    "anthropic",
    "google.generativeai",
    "google.genai",
    "cohere",
    "mistralai",
    "ollama",
    "langchain",
)

FORBIDDEN_IDENTIFIER_PARTS = ("aiworkerclient", "ai_worker", "aiworker")
FORBIDDEN_STRING_PARTS = ("ai-worker", "ai_worker", "AI_WORKER_URL")


@dataclass(frozen=True)
class Violation:
    path: str
    line: int
    reason: str


def _is_forbidden_import(dotted: str) -> bool:
    return any(dotted == root or dotted.startswith((root + ".", root + "_")) for root in FORBIDDEN_IMPORT_ROOTS)


def _forbidden_identifier(name: str) -> bool:
    lowered = name.lower()
    return any(part in lowered for part in FORBIDDEN_IDENTIFIER_PARTS)


def scan_source(source: str, label: str) -> list[Violation]:
    tree = ast.parse(source, filename=label)
    # Bare string expressions are docstrings or comment-like text; they are documentation, not behaviour.
    docstring_ids = {
        id(node.value)
        for node in ast.walk(tree)
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)
    }
    found: list[Violation] = []
    for node in ast.walk(tree):
        line = getattr(node, "lineno", 0)
        if isinstance(node, ast.Import):
            for alias in node.names:
                if _is_forbidden_import(alias.name):
                    found.append(Violation(label, line, f"imports {alias.name}"))
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ""
            if _is_forbidden_import(module) or "ai_client" in module.split("."):
                found.append(Violation(label, line, f"imports from {module}"))
            for alias in node.names:
                dotted = f"{module}.{alias.name}" if module else alias.name
                if _is_forbidden_import(dotted) or _forbidden_identifier(alias.name):
                    found.append(Violation(label, line, f"imports {dotted}"))
        elif isinstance(node, ast.Name) and _forbidden_identifier(node.id):
            found.append(Violation(label, line, f"references {node.id}"))
        elif isinstance(node, ast.Attribute) and _forbidden_identifier(node.attr):
            found.append(Violation(label, line, f"references .{node.attr}"))
        elif (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in docstring_ids
            and any(part in node.value for part in FORBIDDEN_STRING_PARTS)
        ):
            found.append(Violation(label, line, "string addresses the ai-worker"))
    return found


def _module_files() -> list[Path]:
    return sorted(path for path in MODULES_ROOT.rglob("*.py") if path.is_file())


def _package_of(path: Path) -> str:
    return path.relative_to(MODULES_ROOT).parts[0]


def scan_modules() -> tuple[int, list[Violation]]:
    files = [path for path in _module_files() if _package_of(path) not in AI_FACING_MODULES]
    violations: list[Violation] = []
    for path in files:
        label = path.relative_to(REPO_ROOT).as_posix()
        violations.extend(scan_source(path.read_text(encoding="utf-8"), label))
    return len(files), violations


def test_no_deterministic_module_reaches_an_ai_provider_or_the_worker() -> None:
    _, violations = scan_modules()
    report = "\n".join(f"{v.path}:{v.line}: {v.reason}" for v in violations)
    assert violations == [], f"deterministic modules reach the AI boundary:\n{report}"


def test_scan_covers_the_whole_modules_tree() -> None:
    files_scanned, _ = scan_modules()
    packages = {_package_of(path) for path in _module_files()}
    assert files_scanned >= 50, f"only {files_scanned} module files scanned; the walk is probably broken"
    assert {"tenders", "bid_file", "private_requests", "shipping_requirements"} <= packages


def test_ai_facing_allowlist_names_only_real_modules() -> None:
    existing = {_package_of(path) for path in _module_files()}
    assert AI_FACING_MODULES <= existing


@pytest.mark.parametrize(
    "snippet",
    [
        "from app.core.ai_client import AiWorkerClient\n",
        "import app.core.ai_client\n",
        "from app.core import ai_client\n",
        "import openai\n",
        "from langchain_openai import ChatOpenAI\n",
        "import google.generativeai as genai\n",
        "from google import genai\n",
        "client = AiWorkerClient()\n",
        "url = 'http://ai-worker:8001/ask-grounded'\n",
        "base = os.getenv('AI_WORKER_URL')\n",
    ],
)
def test_scanner_flags_each_forbidden_form(snippet: str) -> None:
    assert scan_source(snippet, "synthetic.py"), f"scanner missed: {snippet!r}"


def test_scanner_ignores_docstrings_and_comments() -> None:
    clean = '''"""Talks about openai, the ai-worker and AiWorkerClient in prose only."""

# ai-worker and AI_WORKER_URL are mentioned here in a comment, which the AST never sees.
def price(quantity: int) -> int:
    """Quantity times unit price. Not an AI call."""
    return quantity
'''
    assert scan_source(clean, "synthetic.py") == []
