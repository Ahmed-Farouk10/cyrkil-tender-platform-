"""Configuration for the isolated AI worker service."""

from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class AiWorkerSettings(BaseSettings):
    """Runtime settings for CYRKIL AI Worker."""

    model_config = SettingsConfigDict(env_file="../../.env", extra="ignore")

    ai_provider: Literal["offline_fixture", "ollama", "gemini"] = "offline_fixture"
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.1:8b"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    ai_worker_max_calls_per_run: int = 10


settings = AiWorkerSettings()
