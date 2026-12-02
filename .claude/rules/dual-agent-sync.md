# Dual-Agent Sync Rule (Antigravity + Claude Code)

- **Shared Rules:** Put all architecture, stack, and workflow rules in `AGENTS.md` (keep under 200 lines). Do not duplicate shared rules in `CLAUDE.md`.
- **MCP Parity:** Whenever modifying `.mcp.json`, apply the exact same change to `../.mcp.json` and `../.agents/mcp_config.json` (and vice versa). Never commit real API keys.
- **Skills Separation:** Leave `ag-kit` skills in `../.agents/skills/`. Only mirror custom project-specific skills (in `SKILL.md` format) into `.claude/skills/`.
- **Kit Integrity:** Do not edit `ag-kit`-managed files in `../.agents/rules/` unless intentionally updating the kit manifest.
