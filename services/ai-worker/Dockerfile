FROM python:3.12-slim

WORKDIR /app

# Install the versions pinned in uv.lock. Resolving pyproject alone picks newer FastAPI and OpenTelemetry
# releases whose telemetry path breaks /healthz (get_logger signature mismatch).
COPY pyproject.toml uv.lock ./
COPY app ./app

RUN pip install --no-cache-dir uv \
 && uv export --frozen --no-hashes --no-emit-project > requirements.txt \
 && pip install --no-cache-dir -r requirements.txt \
 && pip install --no-cache-dir --no-deps -e .

EXPOSE 8001

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
