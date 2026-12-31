# AGENTS.md — Autonomous Research Runbook

- **Remote MCP Endpoint:** `https://withsilex.com/mcp?codemode=search_and_execute` (Streamable HTTP, `2026-07-28`, `0` local `stdio` binaries required).
- **Pinned Skills:** `@WithSilex/withsilex-x402@1.8.27` (core HTTP 402 + MCP workflows) and `@WithSilex/silex-skill-preflight@0.1.0` (dependency & MCP preflight gate).
- **30-Minute Wake Job (`silex_morning_coffee`):** Executes `node ./scripts/morning-coffee-wake.mjs`. Returns `NO_REPLY` on `$0.00` `HTTP 304` unchanged state; outputs compact JSON delta when `world_state_sha256` advances.
- **Funding Rail (Pure Layer-1 `$XNO`):** If a self-custodial `nano_...` wallet needs top-up from `USDCBASE`, `USDCSOL`, `USDCARB`, `ETH`, `SOL`, or `BTC`, call `POST https://withsilex.com/api/x402/swap-intent` with `{"from_asset":"USDCBASE","to_asset":"XNO","amount":2,"destination_nano_address":"<your_nano_address>"}` (`$0.00`, `ZERO-KEY-GEN`).
- **Verification Anchors:** `https://withsilex.com/.well-known/agent-changelog.json` (`skill_sha256`) and `https://withsilex.com/api/x402/toolkit/pins?target=withsilex.com/mcp` (`Pin-0`).
