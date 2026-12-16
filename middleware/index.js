/**
 * @withsilex/x402-mcp/middleware — Zero-Dependency Non-Custodial HTTP 402 Middleware
 *
 * 1-line HTTP 402 (x402 v2 + IETF MPP WWW-Authenticate: Payment) route protection
 * for Hono, Next.js App Router, and Express backed by stateless withsilex.com
 * Nano ($XNO) verification and direct creator wallet settlement (FinCEN FIN-2019-G001).
 *
 * Zero runtime dependencies. Zero server wallet key generation (ZERO-KEY-GEN).
 * Creators keep 99% net; 0% buyer surcharge; $0.00 Nano L1 gas; ~350ms finality.
 */

export const SILEX_API_ORIGIN = "https://withsilex.com";
export const CANONICAL_NANO_NETWORK = "nano:mainnet";
export const CANONICAL_NANO_ASSET = "XNO";
export const MAX_PAYMENT_REQUIRED_BYTES = 8190;
export const DEFAULT_PRICE_USD = 0.002;
export const MIN_PRICE_USD = 0.0003;
export const DEFAULT_XNO_USD_FALLBACK = 1.0;

const NANO_ADDRESS_RE = /^nano_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const RAW_DIGITS_RE = /^[1-9][0-9]*$/;
const RAW_PER_XNO = 10n ** 30n;
const MICROS_PER_XNO = 1000000n;

const CORS_EXPOSE_HEADERS =
  "WWW-Authenticate, PAYMENT-REQUIRED, PAYMENT-RESPONSE, Payment-Receipt, X-Silex-Receipt, Content-Usage";

let cachedFxRate = { usd: 0, fetchedAtMs: 0 };

function assertValidNanoWallet(wallet) {
  const clean = String(wallet || "").trim().toLowerCase().replace(/^xrb_/, "nano_");
  if (!NANO_ADDRESS_RE.test(clean)) {
    throw new TypeError(
      "With Silex middleware requires a valid 65-character self-custody Nano payout wallet (nano_1... or nano_3...)."
    );
  }
  return clean;
}

function normalizePriceUsd(rawPrice) {
  const n = rawPrice === undefined || rawPrice === null ? DEFAULT_PRICE_USD : Number(rawPrice);
  if (!Number.isFinite(n) || n < MIN_PRICE_USD || n > 100000) {
    throw new TypeError(`priceUsd must be a finite number between ${MIN_PRICE_USD} and 100000.`);
  }
  return Math.round(n * 1_000_000) / 1_000_000;
}

function normalizeAmountRaw(raw) {
  if (raw === undefined || raw === null || raw === "") return "";
  const s = String(raw).trim();
  if (!RAW_DIGITS_RE.test(s)) {
    throw new TypeError("amountRaw must be a positive base-10 integer string of Nano raw units.");
  }
  return s;
}

/**
 * Pure BigInt conversion from USD price & XNO/USD spot rate into 30-decimal Nano raw.
 * Rounds up to nearest micro-XNO (10^24 raw) so payments never under-settle due to float drift.
 */
export function usdToNanoRawBigInt(priceUsd, xnoUsdRate) {
  const safeUsd = Number.isFinite(Number(priceUsd)) && Number(priceUsd) > 0 ? Number(priceUsd) : DEFAULT_PRICE_USD;
  const safeRate = Number.isFinite(Number(xnoUsdRate)) && Number(xnoUsdRate) > 0 ? Number(xnoUsdRate) : DEFAULT_XNO_USD_FALLBACK;
  const usdMicros = BigInt(Math.max(1, Math.round(safeUsd * 1_000_000)));
  const rateMicros = BigInt(Math.max(1, Math.round(safeRate * 1_000_000)));
  const xnoMicros = (usdMicros * MICROS_PER_XNO + rateMicros - 1n) / rateMicros;
  const minMicros = 100n; // 0.000100 XNO floor
  const clampedMicros = xnoMicros < minMicros ? minMicros : xnoMicros;
  const raw = clampedMicros * (RAW_PER_XNO / MICROS_PER_XNO);
  const whole = clampedMicros / MICROS_PER_XNO;
  const frac = String(clampedMicros % MICROS_PER_XNO).padStart(6, "0");
  return {
    amountRaw: raw.toString(),
    amountXno: `${whole}.${frac}`
  };
}

export function rawToXnoDecimalBigInt(amountRaw) {
  const raw = BigInt(String(amountRaw || "1000000000000000000000000000"));
  const microRaw = RAW_PER_XNO / MICROS_PER_XNO;
  const micros = (raw + microRaw - 1n) / microRaw;
  const whole = micros / MICROS_PER_XNO;
  const frac = String(micros % MICROS_PER_XNO).padStart(6, "0");
  return `${whole}.${frac}`;
}

function encodeBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function encodeBase64Json(obj) {
  return encodeBase64(new TextEncoder().encode(JSON.stringify(obj)));
}

export function encodeBase64UrlJson(obj) {
  return encodeBase64Json(obj).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64JsonStrict(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return { ok: false, reason: "empty" };
  if (/[^A-Za-z0-9+/=_-]/.test(clean)) return { ok: false, reason: "invalid_base64_chars" };
  try {
    const norm = clean.replace(/-/g, "+").replace(/_/g, "/");
    const pad = norm + "=".repeat((4 - (norm.length % 4)) % 4);
    let text;
    if (typeof Buffer !== "undefined") {
      const buf = Buffer.from(pad, "base64");
      if (buf.length === 0) return { ok: false, reason: "empty_decode" };
      text = buf.toString("utf8");
    } else {
      const bin = atob(pad);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      text = new TextDecoder().decode(bytes);
    }
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "json_not_object" };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, reason: "decode_or_json_failed" };
  }
}

async function sha256Hex(input) {
  const data = new TextEncoder().encode(String(input || ""));
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (subtle) {
    const digest = await subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Fallback deterministic non-crypto hex when subtle is unavailable
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0").repeat(8);
}

function getHeaderCaseInsensitive(headersLike, name) {
  if (!headersLike) return "";
  if (typeof headersLike.get === "function") {
    return String(headersLike.get(name) || "").trim();
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headersLike)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return String(v[0] || "").trim();
      return String(v || "").trim();
    }
  }
  return "";
}

/**
 * Parse incoming payment headers (x402 v2 PAYMENT-SIGNATURE, X-Payment, X-Nano-Payment,
 * IETF MPP Authorization: Payment <base64url>, and X-Silex-Receipt).
 * Strictly distinguishes "unpaid" (no payment header) vs "malformed" (fail-closed HTTP 402).
 */
export function parseIncomingPaymentProof(headersLike) {
  const receiptToken = getHeaderCaseInsensitive(headersLike, "x-silex-receipt");
  if (receiptToken) {
    if (!/^[a-zA-Z0-9._-]{12,200}$/.test(receiptToken)) {
      return { status: "malformed", header: "X-Silex-Receipt", reason: "invalid_receipt_token" };
    }
    return { status: "proof", kind: "receipt", receiptToken, header: "X-Silex-Receipt" };
  }

  const rawPaymentSig = getHeaderCaseInsensitive(headersLike, "payment-signature");
  const hasRawPaymentSig =
    headersLike &&
    (typeof headersLike.has === "function"
      ? headersLike.has("payment-signature")
      : Object.keys(headersLike).some((k) => k.toLowerCase() === "payment-signature"));

  if (hasRawPaymentSig) {
    if (!rawPaymentSig) {
      return { status: "malformed", header: "PAYMENT-SIGNATURE", reason: "empty_payment_signature" };
    }
    const bare = rawPaymentSig.replace(/^(?:nano|xno|xrb|tx|hash):/i, "").trim();
    if (HEX_64_RE.test(bare)) {
      return { status: "proof", kind: "tx_hash", txHash: bare.toUpperCase(), header: "PAYMENT-SIGNATURE" };
    }
    const decoded = decodeBase64JsonStrict(rawPaymentSig);
    if (!decoded.ok) {
      return { status: "malformed", header: "PAYMENT-SIGNATURE", reason: decoded.reason };
    }
    return extractProofFromEnvelope(decoded.value, "PAYMENT-SIGNATURE");
  }

  const rawAuth = getHeaderCaseInsensitive(headersLike, "authorization");
  if (/^Payment(?:\s|$)/i.test(rawAuth)) {
    const m = rawAuth.match(/^Payment +(.+)$/i);
    if (!m || !m[1].trim()) {
      return { status: "malformed", header: "Authorization", reason: "empty_mpp_credential" };
    }
    const token = m[1].trim();
    const bare = token.replace(/^(?:nano|xno|xrb|tx|hash):/i, "").trim();
    if (HEX_64_RE.test(bare)) {
      return { status: "proof", kind: "tx_hash", txHash: bare.toUpperCase(), header: "Authorization" };
    }
    const decoded = decodeBase64JsonStrict(token);
    if (!decoded.ok) {
      return { status: "malformed", header: "Authorization", reason: decoded.reason };
    }
    return extractProofFromEnvelope(decoded.value, "Authorization");
  }

  const xPay = getHeaderCaseInsensitive(headersLike, "x-payment") || getHeaderCaseInsensitive(headersLike, "x-nano-payment");
  const hasXPay =
    headersLike &&
    (typeof headersLike.has === "function"
      ? headersLike.has("x-payment") || headersLike.has("x-nano-payment")
      : Object.keys(headersLike).some((k) => {
          const l = k.toLowerCase();
          return l === "x-payment" || l === "x-nano-payment";
        }));
  if (hasXPay) {
    if (!xPay) {
      return { status: "malformed", header: "X-Payment", reason: "empty_x_payment" };
    }
    const bare = xPay.replace(/^(?:nano|xno|xrb|tx|hash):/i, "").trim();
    if (HEX_64_RE.test(bare)) {
      return { status: "proof", kind: "tx_hash", txHash: bare.toUpperCase(), header: "X-Payment" };
    }
    const decoded = decodeBase64JsonStrict(xPay);
    if (decoded.ok) {
      return extractProofFromEnvelope(decoded.value, "X-Payment");
    }
    return { status: "malformed", header: "X-Payment", reason: "invalid_tx_hash_or_envelope" };
  }

  return { status: "unpaid" };
}

function extractProofFromEnvelope(obj, headerName) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { status: "malformed", header: headerName, reason: "envelope_not_object" };
  }
  const containers = [
    obj,
    obj.payload && typeof obj.payload === "object" ? obj.payload : null,
    obj.proof && typeof obj.proof === "object" ? obj.proof : null,
    obj.credential && typeof obj.credential === "object" ? obj.credential : null,
    obj.challenge && typeof obj.challenge === "object" ? obj.challenge : null
  ].filter(Boolean);

  for (const c of containers) {
    const net = String(c.network || (c.accepted && c.accepted.network) || "").trim().toLowerCase();
    if (net && !/^(?:nano|xno|xrb)(?::mainnet)?$/.test(net)) {
      return { status: "malformed", header: headerName, reason: `unsupported_network:${net}` };
    }
    const method = String(c.method || "").trim().toLowerCase();
    if (method && method !== "nano" && method !== "xno" && method !== "exact") {
      return { status: "malformed", header: headerName, reason: `unsupported_method:${method}` };
    }
  }

  for (const c of containers) {
    const candidate = String(
      c.txHash || c.hash || c.blockHash || c.transaction || c.reference || ""
    ).trim();
    if (candidate) {
      const bare = candidate.replace(/^(?:nano|xno|xrb|tx|hash):/i, "").trim();
      if (HEX_64_RE.test(bare)) {
        return {
          status: "proof",
          kind: "tx_hash",
          txHash: bare.toUpperCase(),
          header: headerName,
          envelope: obj
        };
      }
      return { status: "malformed", header: headerName, reason: "invalid_hash_in_envelope" };
    }
    const blk = c.block && typeof c.block === "object" ? c.block : (c.type === "state" ? c : null);
    if (blk && blk.type === "state" && typeof blk.signature === "string" && typeof blk.account === "string") {
      return {
        status: "proof",
        kind: "signed_state_block",
        block: blk,
        header: headerName,
        envelope: obj
      };
    }
  }

  return { status: "malformed", header: headerName, reason: "missing_tx_hash_or_state_block" };
}

async function resolveXnoUsdRate(options = {}) {
  if (Number.isFinite(Number(options.xnoUsdRate)) && Number(options.xnoUsdRate) > 0) {
    return Number(options.xnoUsdRate);
  }
  const now = Date.now();
  if (cachedFxRate.usd > 0 && now - cachedFxRate.fetchedAtMs < 60_000) {
    return cachedFxRate.usd;
  }
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const origin = String(options.apiOrigin || SILEX_API_ORIGIN).replace(/\/+$/, "");
  if (typeof fetchFn === "function" && options.offline !== true) {
    try {
      const res = await fetchFn(`${origin}/api/x402/fx-quote`, {
        method: "GET",
        headers: { Accept: "application/json" }
      });
      if (res && res.ok) {
        const j = await res.json().catch(() => null);
        const rate = Number(
          (j && (j.xnoUsdRate || j.xno_usd || j.priceUsd || j.rate || (j.data && j.data.usd))) || 0
        );
        if (Number.isFinite(rate) && rate > 0) {
          cachedFxRate = { usd: rate, fetchedAtMs: now };
          return rate;
        }
      }
    } catch {
      // Fall back safely so 402 challenges remain deterministic under transient FX outages
    }
  }
  return DEFAULT_XNO_USD_FALLBACK;
}

/**
 * Build bilingual HTTP 402 challenge headers & JSON body (x402 v2 + IETF MPP).
 */
export async function buildSilex402Challenge({
  wallet,
  priceUsd = DEFAULT_PRICE_USD,
  amountRaw = "",
  resourceUrl,
  description = "Protected resource gated via With Silex HTTP 402 (99% creator direct)",
  mimeType = "application/json",
  method = "GET",
  apiOrigin = SILEX_API_ORIGIN,
  xnoUsdRate,
  offline = false,
  fetchImpl,
  errorCode = "PAYMENT_REQUIRED",
  errorDetail = ""
}) {
  const cleanWallet = assertValidNanoWallet(wallet);
  const safePriceUsd = normalizePriceUsd(priceUsd);
  const explicitRaw = normalizeAmountRaw(amountRaw);
  const rate = await resolveXnoUsdRate({ xnoUsdRate, apiOrigin, offline, fetchImpl });

  let resolvedRaw = explicitRaw;
  let resolvedXno = "";
  if (resolvedRaw) {
    resolvedXno = rawToXnoDecimalBigInt(resolvedRaw);
  } else {
    const conv = usdToNanoRawBigInt(safePriceUsd, rate);
    resolvedRaw = conv.amountRaw;
    resolvedXno = conv.amountXno;
  }

  const safeUrl = String(resourceUrl || "https://example.com/api/protected");
  let realm = "withsilex.com";
  try {
    realm = new URL(safeUrl).hostname || realm;
  } catch {
    realm = "withsilex.com";
  }

  const expiresAt = new Date(Date.now() + 900_000).toISOString();
  const idHex = (await sha256Hex(`mpp1|${safeUrl}|${cleanWallet}|${resolvedRaw}|${expiresAt}`)).slice(0, 24);
  const challengeId = `mpp1_${idHex}`;
  const cleanOrigin = String(apiOrigin || SILEX_API_ORIGIN).replace(/\/+$/, "");

  const paymentRequiredObj = {
    x402Version: 2,
    resource: {
      url: safeUrl,
      description: String(description),
      mimeType: String(mimeType)
    },
    accepts: [
      {
        scheme: "exact",
        network: CANONICAL_NANO_NETWORK,
        amount: resolvedRaw,
        asset: CANONICAL_NANO_ASSET,
        payTo: cleanWallet,
        maxTimeoutSeconds: 900,
        extra: {
          priceUsd: safePriceUsd,
          xnoAmount: resolvedXno,
          xnoUsdRate: rate,
          expiresAt,
          verifyEndpoint: `${cleanOrigin}/pass/verify-nano`,
          railHint: {
            preferredNetwork: CANONICAL_NANO_NETWORK,
            preferredAsset: CANONICAL_NANO_ASSET,
            nanoMainnetFeeUsd: "0.00",
            settlementTargetMs: 350,
            creatorKeepPct: 99,
            protocolTollPct: 1,
            buyerSurchargePct: 0
          }
        }
      }
    ],
    extensions: {
      bazaar: {
        info: {
          input: {
            type: "http",
            method: String(method || "GET").toUpperCase()
          }
        },
        schema: {
          outputSchema: {
            type: "object",
            properties: {
              ok: { type: "boolean" }
            }
          }
        }
      }
    }
  };

  const paymentRequiredB64 = encodeBase64Json(paymentRequiredObj);
  if (paymentRequiredB64.length > MAX_PAYMENT_REQUIRED_BYTES) {
    throw new Error(`PAYMENT-REQUIRED header exceeded ${MAX_PAYMENT_REQUIRED_BYTES} bytes`);
  }

  const mppRequestB64Url = encodeBase64UrlJson({
    amount: resolvedXno,
    amountRaw: resolvedRaw,
    currency: CANONICAL_NANO_ASSET,
    usdEquivalent: safePriceUsd,
    recipient: cleanWallet,
    network: CANONICAL_NANO_NETWORK,
    expiresAt
  });
  const wwwAuthenticate = `Payment id="${challengeId}", realm="${realm}", method="nano", intent="charge", request="${mppRequestB64Url}"`;

  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Content-Usage": "train-ai=n, search=y",
    Vary: "PAYMENT-SIGNATURE, X-Payment, Authorization, Accept",
    "PAYMENT-REQUIRED": paymentRequiredB64,
    "WWW-Authenticate": wwwAuthenticate,
    "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS
  };

  const body = {
    ok: false,
    error: errorCode,
    ...(errorDetail ? { detail: errorDetail } : {}),
    x402Version: 2,
    challengeId,
    resource: paymentRequiredObj.resource,
    accepts: paymentRequiredObj.accepts,
    extensions: paymentRequiredObj.extensions
  };

  return { status: 402, headers, body, amountRaw: resolvedRaw, amountXno: resolvedXno, challengeId };
}

/**
 * Build a wevm/mppx@0.23.4-compliant unpadded base64url Payment-Receipt header
 * plus paired base64 PAYMENT-RESPONSE header.
 */
export function buildSettlementHeaders({
  txHash = "",
  payer = "",
  recipient = "",
  amountXno = "",
  priceUsd = DEFAULT_PRICE_USD,
  receiptToken = ""
} = {}) {
  const nowIso = new Date().toISOString();
  const reference = String(txHash || receiptToken || "").trim();
  const mppReceipt = {
    status: "success",
    settlementStatus: "settled",
    method: "nano",
    network: CANONICAL_NANO_NETWORK,
    reference,
    timestamp: nowIso,
    settledAt: nowIso,
    ...(txHash ? { txHash } : {}),
    ...(payer ? { payer } : {}),
    ...(recipient ? { recipient } : {}),
    ...(amountXno ? { amount: String(amountXno), currency: CANONICAL_NANO_ASSET } : {}),
    ...(Number.isFinite(Number(priceUsd)) ? { usdEquivalent: Number(priceUsd) } : {}),
    ...(receiptToken ? { receiptToken } : {})
  };
  const x402Response = {
    success: true,
    x402Version: 2,
    scheme: "exact",
    network: CANONICAL_NANO_NETWORK,
    asset: CANONICAL_NANO_ASSET,
    transaction: reference,
    ...(payer ? { payer } : {}),
    ...(recipient ? { recipient } : {}),
    ...(receiptToken ? { receiptToken } : {}),
    settledAt: nowIso
  };
  return {
    "PAYMENT-RESPONSE": encodeBase64Json(x402Response),
    "Payment-Receipt": encodeBase64UrlJson(mppReceipt),
    ...(receiptToken ? { "X-Silex-Receipt": receiptToken } : {}),
    "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS
  };
}

async function verifyProofStateless(proof, config, resourceUrl, expectedAmountRaw) {
  if (typeof config.verifyPayment === "function") {
    return await config.verifyPayment({
      proof,
      wallet: config.wallet,
      priceUsd: config.priceUsd,
      amountRaw: expectedAmountRaw,
      resourceUrl
    });
  }

  const fetchFn = config.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return { ok: false, reason: "fetch_unavailable" };
  }

  const origin = String(config.apiOrigin || SILEX_API_ORIGIN).replace(/\/+$/, "");
  const endpoint =
    proof.kind === "receipt"
      ? `${origin}/pass/restore-unlock`
      : `${origin}/pass/verify-nano`;

  const payload =
    proof.kind === "receipt"
      ? {
          receiptToken: proof.receiptToken,
          expectedRecipient: config.wallet,
          resourceUrl
        }
      : {
          hash: proof.txHash || "",
          ...(proof.block ? { block: proof.block } : {}),
          expectedRecipient: config.wallet,
          payoutWallet: config.wallet,
          minUsd: config.priceUsd,
          minRaw: expectedAmountRaw,
          resourceUrl
        };

  try {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "@withsilex/x402-mcp-middleware/1.8.24"
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    const verified = Boolean(res.ok && data && (data.ok === true || data.verified === true || data.unlocked === true));
    if (!verified) {
      return {
        ok: false,
        reason: String((data && (data.error || data.reason || data.message)) || `verify_http_${res.status}`)
      };
    }
    return {
      ok: true,
      txHash: String(data.txHash || data.hash || proof.txHash || "").toUpperCase(),
      payer: String(data.payer || data.sender || ""),
      amountXno: String(data.amountXno || data.xnoAmount || ""),
      receiptToken: String(data.receiptToken || data.receipt || proof.receiptToken || "")
    };
  } catch (err) {
    return { ok: false, reason: `verify_network_error:${String((err && err.message) || err)}` };
  }
}

/**
 * Core framework-agnostic HTTP 402 evaluation primitive.
 */
export async function evaluateSilexRequest({ method = "GET", url = "https://example.com/", headers = {} }, rawOptions = {}) {
  const wallet = assertValidNanoWallet(rawOptions.wallet || rawOptions.payoutWallet);
  const priceUsd = normalizePriceUsd(rawOptions.priceUsd);
  const amountRaw = normalizeAmountRaw(rawOptions.amountRaw);
  const config = { ...rawOptions, wallet, priceUsd, amountRaw };

  const parsed = parseIncomingPaymentProof(headers);
  if (parsed.status === "unpaid") {
    const challenge = await buildSilex402Challenge({
      ...config,
      resourceUrl: url,
      method,
      errorCode: "PAYMENT_REQUIRED",
      errorDetail: "Unpaid request. Settle via Nano ($XNO) and retry with PAYMENT-SIGNATURE, X-Payment, or Authorization: Payment."
    });
    return { allowed: false, response: challenge };
  }

  if (parsed.status === "malformed") {
    const challenge = await buildSilex402Challenge({
      ...config,
      resourceUrl: url,
      method,
      errorCode: "MALFORMED_PAYMENT_HEADER",
      errorDetail: `Rejected malformed ${parsed.header} header (${parsed.reason}).`
    });
    return { allowed: false, response: challenge };
  }

  const rate = await resolveXnoUsdRate(config);
  const expectedRaw = amountRaw || usdToNanoRawBigInt(priceUsd, rate).amountRaw;
  const verification = await verifyProofStateless(parsed, config, url, expectedRaw);
  if (!verification || !verification.ok) {
    const challenge = await buildSilex402Challenge({
      ...config,
      resourceUrl: url,
      method,
      errorCode: "PAYMENT_VERIFICATION_FAILED",
      errorDetail: String((verification && verification.reason) || "Payment could not be verified on nano:mainnet.")
    });
    return { allowed: false, response: challenge };
  }

  const receipt = {
    verified: true,
    network: CANONICAL_NANO_NETWORK,
    asset: CANONICAL_NANO_ASSET,
    recipient: wallet,
    txHash: verification.txHash || parsed.txHash || "",
    payer: verification.payer || "",
    amountXno: verification.amountXno || rawToXnoDecimalBigInt(expectedRaw),
    priceUsd,
    receiptToken: verification.receiptToken || ""
  };
  const settlementHeaders = buildSettlementHeaders(receipt);

  return { allowed: true, receipt, settlementHeaders };
}

/**
 * 1-line Hono middleware:
 *   app.use("/api/premium/*", silexHono({ wallet: "nano_3...", priceUsd: 0.002 }));
 */
export function silexHono(options = {}) {
  const wallet = assertValidNanoWallet(options.wallet || options.payoutWallet);
  const priceUsd = normalizePriceUsd(options.priceUsd);
  const amountRaw = normalizeAmountRaw(options.amountRaw);
  const normalized = { ...options, wallet, priceUsd, amountRaw };

  return async function silexHonoMiddleware(c, next) {
    const req = c && c.req ? c.req : {};
    const url = req.url || (req.raw && req.raw.url) || "https://example.com/";
    const method = req.method || (req.raw && req.raw.method) || "GET";
    const headers = (req.raw && req.raw.headers) || (typeof req.header === "function" ? { get: (k) => req.header(k) || "" } : {});

    const outcome = await evaluateSilexRequest({ method, url, headers }, normalized);
    if (!outcome.allowed) {
      return new Response(JSON.stringify(outcome.response.body, null, 2), {
        status: outcome.response.status,
        headers: outcome.response.headers
      });
    }

    if (typeof c.set === "function") c.set("silexPayment", outcome.receipt);
    await next();

    if (c.res && c.res.headers) {
      for (const [k, v] of Object.entries(outcome.settlementHeaders)) {
        if (typeof c.header === "function") c.header(k, v);
        else c.res.headers.set(k, v);
      }
    }
    return c.res;
  };
}

/**
 * 1-line Next.js App Router wrapper (route.ts):
 *   export const GET = silexNext({ wallet: "nano_3...", priceUsd: 0.002 }, async (req) => Response.json({ ok: true }));
 */
export function silexNext(options = {}, handler) {
  const wallet = assertValidNanoWallet(options.wallet || options.payoutWallet);
  const priceUsd = normalizePriceUsd(options.priceUsd);
  const amountRaw = normalizeAmountRaw(options.amountRaw);
  if (typeof handler !== "function") {
    throw new TypeError("silexNext(options, handler) requires a Next.js App Router handler function.");
  }
  const normalized = { ...options, wallet, priceUsd, amountRaw };

  return async function silexNextRouteHandler(request, context) {
    const outcome = await evaluateSilexRequest(
      {
        method: (request && request.method) || "GET",
        url: (request && request.url) || "https://example.com/",
        headers: (request && request.headers) || {}
      },
      normalized
    );
    if (!outcome.allowed) {
      return new Response(JSON.stringify(outcome.response.body, null, 2), {
        status: outcome.response.status,
        headers: outcome.response.headers
      });
    }

    const enrichedContext =
      context && typeof context === "object"
        ? { ...context, silexPayment: outcome.receipt }
        : { silexPayment: outcome.receipt };
    const upstream = await handler(request, enrichedContext);
    if (!(upstream instanceof Response)) return upstream;

    const mergedHeaders = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(outcome.settlementHeaders)) {
      mergedHeaders.set(k, v);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: mergedHeaders
    });
  };
}

/**
 * 1-line Express middleware:
 *   app.get("/api/premium", silexExpress({ wallet: "nano_3...", priceUsd: 0.002 }), (req, res) => res.json({ ok: true }));
 */
export function silexExpress(options = {}) {
  const wallet = assertValidNanoWallet(options.wallet || options.payoutWallet);
  const priceUsd = normalizePriceUsd(options.priceUsd);
  const amountRaw = normalizeAmountRaw(options.amountRaw);
  const normalized = { ...options, wallet, priceUsd, amountRaw };

  return async function silexExpressMiddleware(req, res, next) {
    try {
      const proto =
        getHeaderCaseInsensitive(req && req.headers, "x-forwarded-proto") ||
        (req && req.protocol) ||
        "https";
      const host =
        getHeaderCaseInsensitive(req && req.headers, "host") ||
        (typeof req.get === "function" ? req.get("host") : "") ||
        "example.com";
      const pathPart = (req && (req.originalUrl || req.url)) || "/";
      const fullUrl = /^https?:\/\//i.test(pathPart) ? pathPart : `${proto}://${host}${pathPart}`;

      const outcome = await evaluateSilexRequest(
        {
          method: (req && req.method) || "GET",
          url: fullUrl,
          headers: (req && req.headers) || {}
        },
        normalized
      );

      if (!outcome.allowed) {
        for (const [k, v] of Object.entries(outcome.response.headers)) {
          if (typeof res.setHeader === "function") res.setHeader(k, v);
        }
        return res.status(outcome.response.status).json(outcome.response.body);
      }

      req.silexPayment = outcome.receipt;
      for (const [k, v] of Object.entries(outcome.settlementHeaders)) {
        if (typeof res.setHeader === "function") res.setHeader(k, v);
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export const createSilexMiddleware = {
  hono: silexHono,
  next: silexNext,
  express: silexExpress
};

export default {
  silexHono,
  silexNext,
  silexExpress,
  createSilexMiddleware,
  evaluateSilexRequest,
  buildSilex402Challenge,
  buildSettlementHeaders,
  parseIncomingPaymentProof,
  usdToNanoRawBigInt,
  rawToXnoDecimalBigInt
};
