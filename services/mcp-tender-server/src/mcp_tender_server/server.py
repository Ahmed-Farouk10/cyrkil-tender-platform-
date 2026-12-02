"""FastMCP read-only server entrypoint for CYRKIL Tenders."""

import os

from mcp.server.mcpserver import MCPServer

from mcp_tender_server import tools

mcp = MCPServer("mcp-tender-server")


@mcp.tool()
def list_tenders(source: str | None = None, country: str | None = None, sector: str | None = None) -> list[dict]:
    """List read-only tender notices from connected sources and trial seed."""
    return tools.list_tenders(source=source, country=country, sector=sector)


@mcp.tool()
def get_tender_notice(external_ref: str, version: int = 1) -> dict:
    """Get a specific version of a tender notice (read-only)."""
    return tools.get_tender_notice(external_ref=external_ref, version=version)


@mcp.tool()
def get_tender_document(document_ref: str) -> dict:
    """Get page-indexed tender document content by document_ref (read-only)."""
    return tools.get_tender_document(document_ref=document_ref)


@mcp.tool()
def get_addendum_notice(external_ref: str, version: int = 2) -> dict:
    """Get official addendum / corrigendum notice details (read-only)."""
    return tools.get_addendum_notice(external_ref=external_ref, version=version)


@mcp.tool()
def lookup_hs_tariff(hs_code: str, origin_country: str, dest_country: str) -> dict:
    """Lookup HS tariff rate and entry requirements for an origin->destination corridor."""
    return tools.lookup_hs_tariff(hs_code=hs_code, origin_country=origin_country, dest_country=dest_country)


@mcp.tool()
def get_source_coverage() -> list[dict]:
    """Get coverage status for connected procurement portals including BOAMP (France)."""
    return tools.get_source_coverage()


@mcp.tool()
async def search_ted_live(query: str, limit: int = 5) -> dict:
    """Search live public EU notices via TED Search API v3 (read-only)."""
    return await tools.search_ted_live(query=query, limit=limit)


@mcp.tool()
def screen_sanctions_entity(entity_name: str, country: str | None = None) -> dict:
    """Screen an entity against a SIMULATED local trial list (read-only; never returns CLEAR)."""
    return tools.screen_sanctions_entity(entity_name=entity_name, country=country)


def main() -> None:
    # stdio for local agents (.mcp.json); the container sets MCP_TRANSPORT=streamable-http (:8002/mcp).
    if os.environ.get("MCP_TRANSPORT") == "streamable-http":
        mcp.run("streamable-http", host="0.0.0.0", port=int(os.environ.get("MCP_PORT", "8002")))
    else:
        mcp.run()


if __name__ == "__main__":
    main()
