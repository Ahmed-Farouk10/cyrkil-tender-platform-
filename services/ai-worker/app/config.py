"""Configuration for the isolated AI worker service."""

from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class AiWorkerSettings(BaseSettings):
    """Runtime settings for CYRKIL AI Worker."""

    model_config = SettingsConfigDict(env_file="../../.env", extra="ignore")

    ai_provider: Literal["offline_fixture", "ollama", "gemini", "cloudflare"] = "offline_fixture"
    # Empty means no fallback. Used only when the primary times out, errors with 429/5xx, or returns invalid output.
    ai_fallback_provider: Literal["", "offline_fixture", "ollama", "gemini", "cloudflare"] = ""
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.1:8b"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.8-flash"
    cloudflare_account_id: str = ""
    cloudflare_api_token: str = ""
    cloudflare_ai_model: str = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
    # Used when core-api routes a request to "cheapest" (the daily budget is at 90%). Empty: the primary model.
    cloudflare_cheap_ai_model: str = ""
    ai_worker_max_calls_per_run: int = 10


settings = AiWorkerSettings()
