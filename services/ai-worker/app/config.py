"""Configuration for the isolated AI worker service."""

from typing import Literal, get_args

from pydantic import SecretStr, field_validator, model_validator

from pydantic_settings import BaseSettings, SettingsConfigDict


ProviderName = Literal["offline_fixture", "ollama", "gemini", "cloudflare", "groq"]
GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b"


class AiWorkerSettings(BaseSettings):
    """Runtime settings for CYRKIL AI Worker."""

    model_config = SettingsConfigDict(env_file="../../.env", extra="ignore", hide_input_in_errors=True)

    ai_provider: ProviderName = "offline_fixture"
    # Empty means no fallback. Used only when the primary times out, errors with 429/5xx, or returns invalid output.
    ai_fallback_provider: str = ""
    groq_api_keys: SecretStr = SecretStr("")
    groq_model: str = GROQ_DEFAULT_MODEL
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.1:8b"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.8-flash"
    cloudflare_account_id: str = ""
    cloudflare_api_token: str = ""
    cloudflare_ai_model: str = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
    ai_worker_max_calls_per_run: int = 10

    @field_validator("groq_model")
    @classmethod
    def default_blank_groq_model(cls, value: str) -> str:
        return value.strip() or GROQ_DEFAULT_MODEL

    @property
    def fallback_names(self) -> tuple[str, ...]:
        return tuple(name.strip() for name in self.ai_fallback_provider.split(",") if name.strip())

    @property
    def groq_keys(self) -> tuple[str, ...]:
        keys = self.groq_api_keys.get_secret_value().split(",")
        return tuple(dict.fromkeys(key.strip() for key in keys if key.strip()))

    @model_validator(mode="after")
    def validate_fallbacks(self) -> "AiWorkerSettings":
        names = (self.ai_provider, *self.fallback_names)
        for name in self.fallback_names:
            if name not in get_args(ProviderName):
                raise ValueError(f"Unsupported AI_FALLBACK_PROVIDER name: {name}")
        if len(set(names)) != len(names):
            raise ValueError("AI_FALLBACK_PROVIDER must contain distinct names and differ from AI_PROVIDER")
        return self


settings = AiWorkerSettings()
