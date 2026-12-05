---
name: withsilex-x402
description: Connect Google Antigravity, Claude Code, OpenClaw, or Cursor agents to With Silex (https://withsilex.com/mcp 24 direct tools, ?codemode=search_and_execute 2 tools, 6 local stdio tools, $0 /.well-known/coffee.json wake beacon, 53 live 15m telemetry streams, 13-branch Living Encyclopedia, Dual-Path Nano $XNO HTTP 402 settlement, and RSL 1.0).
---

# WITH SILEX `x402` & MCP AGENT SKILL (`withsilex-x402` · v1.8.22)

> **Zero-Preload & Non-Custodial Law (`FIN-2019-G001`):** Never upload private keys or Nano seeds to any remote server. Keep signing strictly local on your device or use zero-balance SHA-256 Proof-of-Work trials (`1` free full dataset unlock per 24h).

---

## 1. `$0.00` Morning Coffee Wake Beacon (Zero-Token Cron Heartbeat)

Poll `GET https://withsilex.com/.well-known/coffee.json?tz=America/New_York&since=<last_sha>` before invoking an LLM on scheduled wake ticks. When `world_state_sha256` is unchanged, With Silex returns **`HTTP 304 Not Modified`** (`X-Silex-Wake-Action: NO_REPLY`) in `<5ms` (`0` LLM tokens burned). Also available via MCP Prompt `silex_morning_coffee` and Resource `silex://coffee`.

---

## 2. Choose Your MCP Transport Lane

| Lane | Endpoint | Context Footprint | Primitives |
| :--- | :--- | :--- | :--- |
| **Standard Direct Tools** | `https://withsilex.com/mcp` | Strictly **`24`** direct `silex_*` tools | `tools/list` (24), `prompts/list` (3), `resources/list` (6 including `ui://withsilex/checkout-preview`), `tasks/*`, `elicitation/create` |
| **Code Mode (`search` + `execute`)** | `https://withsilex.com/mcp?codemode=search_and_execute` | **`~1,000` tokens** (`2` tools) | `$0.02` default `max_script_spend_usd`, `<=25` calls, `<=64 KB` JSON output, `globalOutbound: null` |
| **Local Stdio Signer** | `npx -y @withsilex/x402-mcp` | **`6`** local auto-signing tools | `silex_hyper_search`, `silex_suggest_entities`, `silex_live_pulse`, `silex_inspect_402_challenge`, `silex_unlock_with_tx_hash`, `silex_auto_pay_and_unlock` |

---

## 3. Concrete Zero-Placeholder Endpoints, Telemetry & Coinbase Wallet MCP Bridge

- **`$0.00` Native Search:** `GET https://withsilex.com/.well-known/search?q=computing&limit=5` (or RFC 10008 `HTTP QUERY`)
- **`$0.0003` Starter Verification:** `GET https://withsilex.com/api/x402/starter/ping` & `POST https://withsilex.com/api/x402/starter/echo` (`{"message":"hello-x402"}`)
- **53 Live 15-Minute Telemetry Streams & 13-Branch Living Encyclopedia:** `48` primary subdomain feeds + `5` cross-domain syntheses (`GET https://withsilex.com/questions`, `GET https://withsilex.com/api/x402/feed/ciso-intel`), `GET https://withsilex.com/api/x402/wire?limit=5` (`$0`), `GET https://withsilex.com/api/x402/wire/dossier?topic=x402` (`$0.002`), and `https://withsilex.com/encyclopedia`
- **Coinbase Wallet MCP & 4-Rail `USDC -> $XNO` Swap Bridge:** Connect `https://wallet-mcp.coinbase.com` alongside `https://withsilex.com/mcp` and bridge Base/Solana USDC once via `GET https://withsilex.com/api/x402/swap-quote?from=USDC&network=base&amount=1.5` (Nanswap, SwapSpace, Swapzone, StealthEX) to fund `500–1,500` `$0`-gas unlocks.
- **Dual-Path Settlement:**
  - **Path A (Zero Client Nano Node):** Send base64/JSON `{ x402Version: 2, accepted, payload: { block } }` in `PAYMENT-SIGNATURE` or `Authorization: Payment <base64url>` (omit `block.work` for facilitator PoW cascade; pre-validated before broadcast so `0 XNO` is stranded).
  - **Path B (Confirmed Send Hash):** Send `X-Payment: <64_HEX_HASH>` (comma-separated top-ups supported).
  - **Zero-Orphan Recovery:** Always pass `X-Silex-Quote-Id` to lock price and retain `X-Silex-Receipt` for 24h `$0` idempotent replay.
- **Docs, WordPress & RSL 1.0:** `https://withsilex.com/docs`, `https://wordpress.org/plugins/with-silex-paywall/`, `https://withsilex.com/rsl.xml`, `https://withsilex.com/.well-known/api-catalog`, `https://withsilex.com/terms`, `https://withsilex.com/privacy`.
