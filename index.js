import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as nanocurrency from "nanocurrency";
import { z } from "zod";

const PKG_VERSION = "1.8.24";
const USER_AGENT = `WithSilex-MCP/${PKG_VERSION}`;
const BASE_URL = process.env.SILEX_BASE_URL || "https://withsilex.com";
const NANO_RPCS = ["https://rpc.nano.to", "https://rainstorm.city/api"];
const SILEX_URL_RE = /^https:\/\/([a-z0-9-]+\.)?withsilex\.com(?:\/.*)?$/i;
const HEX64_RE = /^[0-9a-fA-F]{64}$/;

export function getDefaultWalletPath(overridePath = "") {
  const raw = String(overridePath || process.env.SILEX_WALLET_PATH || "").trim();
  if (raw) return path.resolve(raw);
  return path.join(os.homedir(), ".withsilex", "agent-wallet.json");
}

export function resolveLocalPrivateKey(overridePath = "") {
  const envKey = String(process.env.NANO_PRIVATE_KEY || "").trim();
  if (HEX64_RE.test(envKey)) {
    return { privateKey: envKey, source: "env:NANO_PRIVATE_KEY", walletPath: null };
  }
  const wPath = getDefaultWalletPath(overridePath);
  try {
    if (fs.existsSync(wPath)) {
      const parsed = JSON.parse(fs.readFileSync(wPath, "utf8"));
      const fileKey = String((parsed && parsed.privateKey) || "").trim();
      if (HEX64_RE.test(fileKey)) {
        return { privateKey: fileKey, source: wPath, walletPath: wPath, address: parsed.address || "" };
      }
    }
  } catch (_) {}
  return { privateKey: "", source: "unset", walletPath: wPath };
}

export function printCliHelp() {
  console.log([
    `@withsilex/x402-mcp v${PKG_VERSION} — Non-Custodial HTTP 402 & Feeless Nano ($XNO) MCP Client`,
    "",
    "Usage:",
    "  npx -y @withsilex/x402-mcp                    Start stdio MCP server (reads NANO_PRIVATE_KEY or ~/.withsilex/agent-wallet.json)",
    "  npx -y @withsilex/x402-mcp --bootstrap-wallet Create/verify ~/.withsilex/agent-wallet.json (0600) & fetch live USDC/SOL -> XNO quote",
    "  npx -y @withsilex/x402-mcp --export-receipts [--wallet <nano_...>] [--month YYYY-MM] [--format csv|json|ubl] [--out <file>]",
    "  npx -y @withsilex/x402-mcp --help             Show this help message",
    "",
    "Zero-Funds Free Trial: GET https://withsilex.com/api/x402/first-taste ($0.00 SHA-256 PoW unlock)",
    "Live 4-Rail Swap Quote: GET https://withsilex.com/api/x402/swap-quote?from=USDC&network=base&amount=1.50"
  ].join("\n"));
}

export async function runBootstrapWalletCli({ walletPath = "", force = false, offline = false, fetchFn = fetch } = {}) {
  const targetPath = getDefaultWalletPath(walletPath);
  const dir = path.dirname(targetPath);
  let wallet = null;
  let createdNew = false;

  if (!force && fs.existsSync(targetPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(targetPath, "utf8"));
      if (existing && HEX64_RE.test(String(existing.privateKey || ""))) {
        const pub = nanocurrency.derivePublicKey(existing.privateKey);
        const addr = nanocurrency.deriveAddress(pub, { useNanoPrefix: true });
        wallet = { ...existing, address: addr };
      }
    } catch (_) {}
  }

  if (!wallet) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const seed = await nanocurrency.generateSeed();
    const privateKey = nanocurrency.deriveSecretKey(seed, 0);
    const publicKey = nanocurrency.derivePublicKey(privateKey);
    const address = nanocurrency.deriveAddress(publicKey, { useNanoPrefix: true });
    wallet = {
      version: 1,
      custody: "local-self-custody-only-FIN-2019-G001",
      createdAt: new Date().toISOString(),
      address,
      publicKey,
      privateKey,
      seed
    };
    fs.writeFileSync(targetPath, JSON.stringify(wallet, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    try { fs.chmodSync(targetPath, 0o600); } catch (_) {}
    createdNew = true;
  }

  let quoteData = null;
  const quoteUrl =
    `${BASE_URL}/api/x402/swap-quote?from=USDC&network=base&amount=1.50&recipientNano=${encodeURIComponent(wallet.address)}`;
  if (!offline) {
    try {
      const res = await fetchFn(quoteUrl, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(4000)
      });
      if (res && res.ok) quoteData = await res.json().catch(() => null);
    } catch (_) {}
  }

  const best = quoteData && quoteData.bestOffer;
  const econ = quoteData && quoteData.unlockEconomics;
  const swapLine = best && best.estimatedXno
    ? `Best Live Rate (${best.name}): $1.50 Base USDC -> ~${best.estimatedXno} XNO (${econ ? econ.unlocksAt001Usd : 1500} x $0.001 unlocks, $0 gas)`
    : "Live 4-Rail Comparator (Nanswap, SwapSpace, Swapzone, StealthEX): $1.50 USDC/SOL -> ~4.5+ XNO (~1,500 x $0.001 unlocks, $0 gas)";
  const checkoutLine = (best && best.checkoutUrl) || `${BASE_URL}/get-nano`;

  console.log([
    "",
    "=== With Silex Local Self-Custody Agent Wallet Bootstrap ===",
    createdNew
      ? `Status:   Created NEW local self-custody wallet (${targetPath}, mode 0600)`
      : `Status:   Verified EXISTING local wallet (${targetPath})`,
    `Address:  ${wallet.address}`,
    "Custody:  100% local on your machine (keys NEVER sent to With Silex servers)",
    "",
    "OPTION 1 — $0.00 Instant Zero-Funds First-Taste PoW Trial (Works Right Now):",
    `  1) curl -s "${BASE_URL}/api/x402/first-taste"`,
    "  2) Solve 1 lightweight SHA-256 PoW (~5ms, prefix '00') and POST back for an immediate free full-payload unlock.",
    "",
    "OPTION 2 — 1-Step $1.50 USDC/SOL/ETH -> Self-Custody $XNO Swap:",
    `  ${swapLine}`,
    `  Live Quote API:  ${quoteUrl}`,
    `  Direct Checkout: ${checkoutLine}`,
    `  Web Comparator:  ${BASE_URL}/get-nano`,
    "",
    "OPTION 3 — Run MCP Server (auto-loads ~/.withsilex/agent-wallet.json or NANO_PRIVATE_KEY):",
    '  { "mcpServers": { "withsilex-x402": { "command": "npx", "args": ["-y", "@withsilex/x402-mcp"], "env": { "SILEX_MAX_AUTO_USD": "0.10" } } } }',
    ""
  ].join("\n"));

  return { ok: true, createdNew, walletPath: targetPath, address: wallet.address, quoteData };
}

export async function runExportReceiptsCli({ wallet = "", month = "", format = "csv", outPath = "", fetchFn = fetch } = {}) {
  let targetWallet = String(wallet || "").trim();
  if (!targetWallet) {
    const localKey = resolveLocalPrivateKey();
    if (localKey.address) targetWallet = localKey.address;
    else if (HEX64_RE.test(localKey.privateKey)) {
      const pub = nanocurrency.derivePublicKey(localKey.privateKey);
      targetWallet = nanocurrency.deriveAddress(pub, { useNanoPrefix: true });
    }
  }
  const targetMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || "").trim())
    ? String(month).trim()
    : new Date().toISOString().slice(0, 7);
  const fmt = ["csv", "json", "ubl"].includes(String(format || "").toLowerCase())
    ? String(format).toLowerCase()
    : "csv";
  const qs = new URLSearchParams({ month: targetMonth, format: fmt });
  if (targetWallet) qs.set("wallet", targetWallet);
  const exportUrl = `${BASE_URL}/api/v1/ledger/export?${qs.toString()}`;
  const res = await fetchFn(exportUrl, {
    headers: { Accept: fmt === "json" ? "application/json" : (fmt === "ubl" ? "application/xml" : "text/csv"), "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(10000)
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Export failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
  }
  if (outPath) {
    fs.writeFileSync(path.resolve(outPath), body, "utf8");
    console.log(`[withsilex/x402-mcp] Exported ${fmt.toUpperCase()} 402 statement (${targetMonth}) to ${path.resolve(outPath)}`);
  } else {
    process.stdout.write(body);
  }
  return { ok: true, format: fmt, month: targetMonth, wallet: targetWallet || "all_public", bytes: Buffer.byteLength(body, "utf8") };
}

async function rpcCall(bodyObj) {
  for (const rpc of NANO_RPCS) {
    try {
      const r = await fetch(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
        body: JSON.stringify(bodyObj)
      });
      if (!r.ok) continue;
      const j = await r.json();
      if (j && !j.error) return j;
    } catch (_) {}
  }
  throw new Error("All public Nano RPC endpoints failed to respond.");
}

async function parseJsonOrText(res) {
  const txt = await res.text();
  try {
    return { parsed: JSON.parse(txt), raw: txt };
  } catch (_) {
    return { parsed: null, raw: txt };
  }
}

export function createSilexMcpServer() {
  const server = new McpServer({
    name: "withsilex-x402-mcp",
    version: PKG_VERSION
  });

  // Tool 1: Hyper-Specific Keyword & Field Search (Free Discovery)
  server.registerTool(
    "silex_hyper_search",
    {
      title: "Search Permanent Telemetry & Paywall Archive",
      description:
        "Search the With Silex permanent HTTP 402 data encyclopedia at $0.00 cost by keyword, exact quoted phrase, CVE ID, stock ticker, airport ICAO, or structured operators (key:, domain:, sector:, max:, -exclude). Use this tool to find specific historical or current drops and 25%-off bulk topicPack URLs; use silex_live_pulse instead to list all 48 live subdomains and next 15-minute mint countdown.",
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .max(240)
          .describe("Keyword, exact phrase, CVE ID, ticker, ICAO code, or filter operator (e.g. 'CVE-2026', 'Microsoft', 'KBOS', 'key:cve_id')."),
        handle: z
          .string()
          .min(2)
          .max(48)
          .regex(/^[a-z0-9-]+$/i)
          .optional()
          .describe("Optional single With Silex subdomain handle filter (e.g. 'sec-filings', 'ciso-intel', 'oracle-alpha')."),
        sector: z
          .enum(["finance", "govtech", "grid", "biomed", "logistics", "travel", "ansi", "college", "game"])
          .optional()
          .describe("Optional sector category filter across the 48 telemetry subdomains."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(12)
          .describe("Maximum number of ranked paywall search hits to return (integer 1-50, default 12).")
      }).meta({
        examples: [{ query: "CVE-2026", handle: "ciso-intel", limit: 10 }]
      }),
      annotations: {
        title: "Search Permanent Telemetry & Paywall Archive",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      }
    },
    async ({ query, handle, sector, limit }) => {
      const u = new URL("/api/x402/search", BASE_URL);
      u.searchParams.set("q", query || "");
      if (handle) u.searchParams.set("handle", handle);
      if (sector) u.searchParams.set("sector", sector);
      u.searchParams.set("limit", String(limit || 12));
      const r = await fetch(u.toString(), { headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
      const { parsed, raw } = await parseJsonOrText(r);
      return {
        isError: !r.ok,
        content: [{ type: "text", text: parsed ? JSON.stringify(parsed, null, 2) : raw }]
      };
    }
  );

  // Tool 2: Live Entity & Schema Key Autocomplete (Free Discovery)
  server.registerTool(
    "silex_suggest_entities",
    {
      title: "Autocomplete Indexed Entities & Schema Keys",
      description:
        "Autocomplete live indexed entity identifiers (stock tickers, CVE IDs, airport ICAOs, NIH NCT trial IDs, federal solicitations) and JSON schema field names at $0.00 cost. Use this before silex_hyper_search when you want exact indexed entity spellings or available key: field operators.",
      inputSchema: z.object({
        prefix: z
          .string()
          .min(1)
          .max(64)
          .describe("1-to-64 character entity or schema field prefix to autocomplete (e.g. 'cve', 'nvda', 'kbos', 'xno').")
      }).meta({
        examples: [{ prefix: "CVE-" }]
      }),
      annotations: {
        title: "Autocomplete Indexed Entities & Schema Keys",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      }
    },
    async ({ prefix }) => {
      const r = await fetch(BASE_URL + "/api/x402/suggest?q=" + encodeURIComponent(prefix), {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT }
      });
      const { parsed, raw } = await parseJsonOrText(r);
      return {
        isError: !r.ok,
        content: [{ type: "text", text: parsed ? JSON.stringify(parsed, null, 2) : raw }]
      };
    }
  );

  // Tool 3: Live 15-Minute Pulse & Cross-Domain Synthesis Index (Free Discovery)
  server.registerTool(
    "silex_live_pulse",
    {
      title: "List Live 15-Minute Telemetry Pulse & Syntheses",
      description:
        "Retrieve the live 15-minute telemetry index at $0.00 cost: all 48 active *.withsilex.com subdomains, the 5 Cross-Subdomain Alpha Synthesis drops ($0.005), total D1 archive counters, and seconds remaining until the next 15-minute mint tick. Optionally filter by sector or cap returned feed rows. Use silex_hyper_search instead when searching by keyword or CVE/ticker.",
      inputSchema: z.object({
        sector: z
          .enum(["finance", "govtech", "grid", "biomed", "logistics", "travel", "ansi", "college", "game"])
          .optional()
          .describe("Optional sector filter to narrow the returned all48Feeds list (e.g. 'finance', 'govtech', 'grid')."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(48)
          .default(48)
          .describe("Maximum number of subdomain feeds to include in all48Feeds (integer 1-48, default 48).")
      }).meta({
        examples: [{ sector: "govtech", limit: 10 }]
      }),
      annotations: {
        title: "List Live 15-Minute Telemetry Pulse & Syntheses",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      }
    },
    async ({ sector, limit }) => {
      const r = await fetch(BASE_URL + "/api/x402/pulse", {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT }
      });
      const { parsed, raw } = await parseJsonOrText(r);
      if (!r.ok || !parsed) {
        return { isError: !r.ok, content: [{ type: "text", text: parsed ? JSON.stringify(parsed, null, 2) : raw }] };
      }
      const out = { ...parsed };
      if (Array.isArray(out.all48Feeds)) {
        let feeds = out.all48Feeds;
        if (sector) feeds = feeds.filter((f) => String(f.sector || "").toLowerCase() === sector.toLowerCase());
        out.all48Feeds = feeds.slice(0, limit || 48);
      }
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    }
  );

  // Tool 4: Inspect HTTP 402 Challenge & Free Sample Record #1 (Read-Only Quote)
  server.registerTool(
    "silex_inspect_402_challenge",
    {
      title: "Inspect HTTP 402 Quote & Free Sample Record",
      description:
        "Inspect any With Silex HTTP 402 paywall URL (single drop, /synthesis/*, /bundle/24h, /topics/* bulk pack, or /api/x402/* endpoint) without spending funds. Returns HTTP status, Free Sample Record #1, exact non-custodial Nano ($XNO) payTo address, amountRaw, 15-minute signed quoteId, fulfillmentManifest, and non-custodial swap bridge instructions.",
      inputSchema: z.object({
        url: z
          .string()
          .url()
          .regex(SILEX_URL_RE, "URL must be a valid https://*.withsilex.com or https://withsilex.com endpoint.")
          .describe("Target With Silex HTTPS paywall URL to inspect without paying (e.g. 'https://withsilex.com/api/x402/feed/ciso-intel').")
      }).meta({
        examples: [{ url: "https://withsilex.com/api/x402/feed/ciso-intel" }]
      }),
      annotations: {
        title: "Inspect HTTP 402 Quote & Free Sample Record",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      }
    },
    async ({ url }) => {
      const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
      const { parsed, raw } = await parseJsonOrText(r);
      return {
        isError: r.status >= 500,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                httpStatus: r.status,
                quoteId: r.headers.get("x-silex-quote-id") || undefined,
                payTo: r.headers.get("x-payment-address") || undefined,
                amountRaw: r.headers.get("x-payment-amount-raw") || undefined,
                challenge: parsed !== null ? parsed : raw
              },
              null,
              2
            )
          }
        ]
      };
    }
  );

  // Tool 5: Redeem Already-Broadcast Nano Send Block Hash (No Local Private Key Needed)
  server.registerTool(
    "silex_unlock_with_tx_hash",
    {
      title: "Unlock Paywall With Confirmed Nano Block Hash",
      description:
        "Redeem an already-broadcast 64-character hexadecimal Nano ($XNO) mainnet send block hash via the X-Payment header to unlock a With Silex drop, synthesis, 24h JSONL stream, or bulk pack. Safe and idempotent: never signs or broadcasts a new transaction (use silex_auto_pay_and_unlock only if you want this MCP server to sign and broadcast from local NANO_PRIVATE_KEY). Returns the unlocked JSON/NDJSON payload plus a 24-hour X-Silex-Receipt recovery token.",
      inputSchema: z.object({
        url: z
          .string()
          .url()
          .regex(SILEX_URL_RE, "URL must be a valid https://*.withsilex.com or https://withsilex.com endpoint.")
          .describe("Target With Silex HTTPS paywall URL matching the payment destination (e.g. 'https://withsilex.com/api/x402/starter/ping')."),
        txHash: z
          .string()
          .length(64)
          .regex(HEX64_RE, "txHash must be a 64-character hexadecimal Nano mainnet send block hash.")
          .describe("Confirmed 64-character hexadecimal Nano ($XNO) mainnet send block hash paying the quoted amountRaw to payTo."),
        quoteId: z
          .string()
          .min(4)
          .max(128)
          .optional()
          .describe("Optional 15-minute signed X-Silex-Quote-Id returned by silex_inspect_402_challenge to lock exact quoted pricing.")
      }).meta({
        examples: [{ url: "https://withsilex.com/api/x402/starter/ping", txHash: "0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF" }]
      }),
      annotations: {
        title: "Unlock Paywall With Confirmed Nano Block Hash",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      }
    },
    async ({ url, txHash, quoteId }) => {
      const headers = {
        Accept: "application/json",
        "X-Payment": txHash.trim().toUpperCase(),
        "User-Agent": USER_AGENT
      };
      if (quoteId) headers["X-Silex-Quote-Id"] = quoteId.trim();
      const r = await fetch(url, { headers });
      const { parsed, raw } = await parseJsonOrText(r);
      const receiptToken = r.headers.get("x-silex-receipt");
      const out = parsed !== null
        ? JSON.stringify(receiptToken && typeof parsed === "object" && !Array.isArray(parsed) ? { ...parsed, receiptToken } : parsed, null, 2)
        : raw;
      return { isError: !r.ok, content: [{ type: "text", text: out }] };
    }
  );

  // Tool 6: Autonomous Local Burner Sign, Broadcast & Unlock (Cap-Guarded Micro-Unlock)
  server.registerTool(
    "silex_auto_pay_and_unlock",
    {
      title: "Sign, Broadcast & Unlock HTTP 402 Locally (Nano XNO)",
      description:
        "Autonomously inspect an HTTP 402 challenge, verify its price against the SILEX_MAX_AUTO_USD cap (default $0.10), locally sign and broadcast a Nano ($XNO) mainnet send block in RAM using the local NANO_PRIVATE_KEY or ~/.withsilex/agent-wallet.json (keys never leave your device), and return the unlocked dataset in ~350ms. Use silex_inspect_402_challenge first to preview price, or use silex_unlock_with_tx_hash if you already broadcast a block manually.",
      inputSchema: z.object({
        url: z
          .string()
          .url()
          .regex(SILEX_URL_RE, "URL must be a valid https://*.withsilex.com or https://withsilex.com endpoint.")
          .describe("Target With Silex HTTPS HTTP 402 URL to pay for and unlock autonomously (e.g. 'https://withsilex.com/api/x402/starter/ping')."),
        maxUsd: z
          .number()
          .positive()
          .max(10)
          .optional()
          .describe("Optional per-call USD spend ceiling; effective cap is min(maxUsd, SILEX_MAX_AUTO_USD).")
      }).meta({
        examples: [{ url: "https://withsilex.com/api/x402/starter/ping", maxUsd: 0.01 }]
      }),
      annotations: {
        title: "Sign, Broadcast & Unlock HTTP 402 Locally (Nano XNO)",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true
      }
    },
    async ({ url, maxUsd: callMaxUsd }) => {
      const resolvedKey = resolveLocalPrivateKey();
      const privKey = resolvedKey.privateKey;
      if (!HEX64_RE.test(privKey)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                "No local Nano wallet configured (NANO_PRIVATE_KEY env var and ~/.withsilex/agent-wallet.json are both unset). " +
                "Run `npx @withsilex/x402-mcp --bootstrap-wallet` to create a local 0600 self-custody wallet and quote a $1.50 Base/Solana USDC -> XNO swap " +
                `(${BASE_URL}/api/x402/swap-quote?from=USDC&network=base&amount=1.50), ` +
                `claim 1 free unlock at $0.00 via ${BASE_URL}/api/x402/first-taste, or pay manually and call silex_unlock_with_tx_hash.`
            }
          ]
        };
      }
      const envMaxUsd = parseFloat(process.env.SILEX_MAX_AUTO_USD || "0.10") || 0.10;
      const effectiveMaxUsd = typeof callMaxUsd === "number" ? Math.min(envMaxUsd, callMaxUsd) : envMaxUsd;
      const chRes = await fetch(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
      if (chRes.status === 200) return { content: [{ type: "text", text: await chRes.text() }] };
      if (chRes.status !== 402) {
        return { isError: true, content: [{ type: "text", text: "Expected HTTP 402 challenge, received HTTP " + chRes.status }] };
      }

      const ch = await chRes.json();
      const priceUsd = Number(ch.priceUsd || 0);
      if (priceUsd > effectiveMaxUsd) {
        return {
          isError: true,
          content: [{ type: "text", text: "Vault price $" + priceUsd + " exceeds spend safety cap ($" + effectiveMaxUsd + ")." }]
        };
      }

      const pubKey = nanocurrency.derivePublicKey(privKey);
      const myAddress = nanocurrency.deriveAddress(pubKey, { useNanoPrefix: true });
      const acct = await rpcCall({ action: "account_info", account: myAddress, representative: "true" });
      const curBal = BigInt(acct.balance || "0");
      const sendRaw = BigInt(ch.amountRaw);
      if (curBal < sendRaw) {
        return {
          isError: true,
          content: [{ type: "text", text: "Insufficient XNO in local burner " + myAddress + " (have " + curBal + " raw, need " + sendRaw + " raw)." }]
        };
      }
      const newBal = (curBal - sendRaw).toString();
      const workRes = await rpcCall({ action: "work_generate", hash: acct.frontier });
      const blk = nanocurrency.createBlock(privKey, {
        work: workRes.work,
        previous: acct.frontier,
        representative: acct.representative,
        balance: newBal,
        link: ch.payTo
      });
      const proc = await rpcCall({ action: "process", json_block: "true", subtype: "send", block: blk.block });
      const txHash = proc.hash || blk.hash;

      await new Promise((r) => setTimeout(r, 450));
      const unlockHeaders = {
        Accept: "application/json",
        "X-Payment": txHash,
        "User-Agent": USER_AGENT
      };
      const quoteId = chRes.headers.get("x-silex-quote-id") || ch.quoteId;
      if (quoteId) unlockHeaders["X-Silex-Quote-Id"] = String(quoteId);
      const unlockRes = await fetch(url, { headers: unlockHeaders });
      const body = await unlockRes.text();
      return { isError: !unlockRes.ok, content: [{ type: "text", text: body }] };
    }
  );

  return server;
}

export async function startStdioMcp() {
  const keyInfo = resolveLocalPrivateKey();
  if (!keyInfo.privateKey) {
    console.error(
      `[@withsilex/x402-mcp] Ready in read-only / manual-txHash mode (NANO_PRIVATE_KEY not set and ${keyInfo.walletPath} not found).`
    );
    console.error(
      `[@withsilex/x402-mcp] Try $0.00 discovery or First-Taste PoW (${BASE_URL}/api/x402/first-taste) immediately, or run \`npx @withsilex/x402-mcp --bootstrap-wallet\` to create a local 0600 nano_ wallet & quote a $1.50 USDC/SOL -> XNO swap.`
    );
  }
  const server = createSilexMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
