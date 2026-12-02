"""FastAPI entrypoint for CYRKIL read-only DuckDB analytics (Phase B)."""

from fastapi import FastAPI

from app.router import router

app = FastAPI(title="CYRKIL Analytics (DuckDB, read-only)", version="0.1.0")
app.include_router(router)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}
