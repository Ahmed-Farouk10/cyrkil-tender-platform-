FROM python:3.12-slim

WORKDIR /app

# Install the versions pinned in uv.lock; resolving pyproject alone can pick releases that break at runtime.
COPY pyproject.toml uv.lock ./
COPY app ./app

RUN pip install --no-cache-dir uv \
    && uv export --frozen --no-hashes --no-emit-project > requirements.txt \
    && pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir --no-deps -e .

# Run as a non-root user (Trivy AVD-DS-0002); the DuckDB extension installs into that user's home.
RUN useradd --create-home --uid 10001 app
USER app
RUN python -c "import duckdb; duckdb.sql('INSTALL postgres')"

EXPOSE 8003
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8003"]
