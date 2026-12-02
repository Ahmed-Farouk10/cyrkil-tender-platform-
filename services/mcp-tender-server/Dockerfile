FROM python:3.12-slim

WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install --no-cache-dir .

# Serve MCP over HTTP inside compose; local agents keep using stdio via .mcp.json.
ENV MCP_TRANSPORT=streamable-http
EXPOSE 8002
CMD ["python", "-m", "mcp_tender_server.server"]
