"""Application configuration loaded from environment variables."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for CYRKIL Core API."""

    model_config = SettingsConfigDict(env_file="../../.env", extra="ignore")

    database_app_url: str = (
        "postgresql+asyncpg://cyrkil_app:cyrkil_app_dev_password@localhost:5432/cyrkil_tenders"
    )
    database_app_sync_url: str = (
        "postgresql+psycopg://cyrkil_app:cyrkil_app_dev_password@localhost:5432/cyrkil_tenders"
    )
    database_admin_url: str = (
        "postgresql+psycopg://postgres:postgres_dev_password@localhost:5432/cyrkil_tenders"
    )
    allowed_cors_origins: list[str] = ["http://localhost:3000"]
    rate_limit_rpm: int = 120
    http_timeout_seconds: float = 10.0
    cb_failure_threshold: int = 3
    cb_recovery_seconds: float = 30.0
    outbox_webhook_url: str = ""
    outbox_dispatch_token: str = ""
    # Cloudflare R2 holds uploaded documents only when all four are set; otherwise they stay on local disk.
    cloudflare_r2_endpoint: str = ""
    cloudflare_r2_bucket: str = ""
    cloudflare_r2_access_key_id: str = ""
    cloudflare_r2_secret_access_key: str = ""
    document_store_dir: str = "var/documents"
    # Workers AI free tier is 10,000 neurons a day for the whole account; the ceiling stays below it.
    ai_daily_neuron_budget: int = 9000
    # Share of the ceiling one tenant may spend per day before its requests use the fallback only.
    ai_tenant_neuron_share: float = 0.5


settings = Settings()
