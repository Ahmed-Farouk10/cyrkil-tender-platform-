FROM python:3.12-slim

WORKDIR /app

# Install the versions pinned in uv.lock, the same as the other services.
COPY pyproject.toml uv.lock ./
COPY src ./src

RUN pip install --no-cache-dir uv \
    && uv export --frozen --no-hashes --no-emit-project > requirements.txt \
    && pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir --no-deps .

# Serve MCP over HTTP inside compose; local agents keep using stdio via .mcp.json.
ENV MCP_TRANSPORT=streamable-http
EXPOSE 8002
CMD ["python", "-m", "mcp_tender_server.server"]
