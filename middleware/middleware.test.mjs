import test from "node:test";
import assert from "node:assert/strict";
import {
  silexHono,
  silexNext,
  silexExpress,
  buildSettlementHeaders,
  usdToNanoRawBigInt
} from "./index.js";

const VALID_WALLET = "nano_3aso6qcw7x475pbudcmkph67qws7p88xe4x4fa1zpih86z9yad9iwk1wzwto";
const VALID_HASH = "A".repeat(64);

function decodeB64Json(val) {
  const norm = String(val).replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  return JSON.parse(Buffer.from(pad, "base64").toString("utf8"));
}

test("rejects invalid Nano wallet at initialization (FIN-2019-G001 fail-closed)", () => {
  assert.throws(() => silexHono({ wallet: "0x1234", priceUsd: 0.002 }), /Nano payout wallet/i);
  assert.throws(() => silexExpress({ wallet: "nano_short", priceUsd: 0.002 }), /Nano payout wallet/i);
  assert.throws(() => silexNext({ wallet: "", priceUsd: 0.002 }, async () => new Response("ok")), /Nano payout wallet/i);
});

test("Hono middleware emits bilingual x402 v2 + MPP 402 on unpaid request and unlocks on verified hash", async () => {
  const mw = silexHono({
    wallet: VALID_WALLET,
    priceUsd: 0.002,
    offline: true,
    xnoUsdRate: 1.0,
    verifyPayment: async ({ proof }) => ({
      ok: proof.txHash === VALID_HASH,
      txHash: proof.txHash,
      payer: "nano_1payer1111111111111111111111111111111111111111111111111111",
      receiptToken: "sxr5_hono_verified_001"
    })
  });

  let nextCalled = false;
  const unpaidCtx = {
    req: { url: "https://api.example.com/v1/report", method: "GET", raw: new Request("https://api.example.com/v1/report") },
    set() {}
  };
  const unpaidRes = await mw(unpaidCtx, async () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(unpaidRes.status, 402);
  const prHdr = unpaidRes.headers.get("PAYMENT-REQUIRED");
  const wwwHdr = unpaidRes.headers.get("WWW-Authenticate");
  assert.ok(prHdr && prHdr.length < 8190);
  const pr = decodeB64Json(prHdr);
  assert.equal(pr.x402Version, 2);
  assert.equal(pr.accepts[0].network, "nano:mainnet");
  assert.equal(pr.accepts[0].payTo, VALID_WALLET);
  assert.match(wwwHdr, /^Payment id="mpp1_[0-9a-f]{24}", realm="api\.example\.com", method="nano", intent="charge", request="[A-Za-z0-9_-]+"$/);

  let attachedReceipt = null;
  const paidCtx = {
    req: {
      url: "https://api.example.com/v1/report",
      method: "GET",
      raw: new Request("https://api.example.com/v1/report", { headers: { "X-Payment": VALID_HASH } })
    },
    res: new Response(JSON.stringify({ ok: true, secret: "unlocked" }), { status: 200 }),
    set(k, v) { if (k === "silexPayment") attachedReceipt = v; }
  };
  const paidRes = await mw(paidCtx, async () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(paidRes.status, 200);
  assert.equal(attachedReceipt.txHash, VALID_HASH);
  const receiptHdr = paidRes.headers.get("Payment-Receipt");
  assert.match(receiptHdr, /^[A-Za-z0-9_-]+$/); // mppx@0.23.4 strict unpadded base64url
  const decodedReceipt = decodeB64Json(receiptHdr);
  assert.equal(decodedReceipt.status, "success");
  assert.equal(decodedReceipt.method, "nano");
  assert.ok(decodedReceipt.timestamp);
});

test("Next.js App Router wrapper rejects malformed PAYMENT-SIGNATURE (R24) with 402 and unlocks valid MPP Authorization", async () => {
  const GET = silexNext(
    {
      wallet: VALID_WALLET,
      priceUsd: 0.001,
      offline: true,
      xnoUsdRate: 0.5,
      verifyPayment: async ({ proof }) => ({ ok: proof.txHash === VALID_HASH, txHash: proof.txHash, receiptToken: "sxr5_next_001" })
    },
    async (_req, ctx) => new Response(JSON.stringify({ ok: true, tx: ctx.silexPayment.txHash }), { status: 200 })
  );

  for (const badVal of ["%%%not-base64%%%", Buffer.from("not json").toString("base64"), Buffer.from("[1,2,3]").toString("base64"), Buffer.from("{}").toString("base64"), ""]) {
    const res = await GET(new Request("https://next.example.com/api/data", { headers: { "PAYMENT-SIGNATURE": badVal } }));
    assert.equal(res.status, 402);
    const body = await res.json();
    assert.equal(body.error, "MALFORMED_PAYMENT_HEADER");
  }

  const mppCred = Buffer.from(JSON.stringify({ method: "nano", payload: { txHash: VALID_HASH } })).toString("base64url");
  const okRes = await GET(new Request("https://next.example.com/api/data", { headers: { Authorization: `Payment ${mppCred}` } }));
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.tx, VALID_HASH);
  assert.ok(okRes.headers.get("PAYMENT-RESPONSE"));
  assert.match(okRes.headers.get("Payment-Receipt"), /^[A-Za-z0-9_-]+$/);
});

test("Express middleware returns 402 for unpaid/malformed and calls next() with req.silexPayment on verified proof", async () => {
  const mw = silexExpress({
    wallet: VALID_WALLET,
    priceUsd: 0.005,
    offline: true,
    xnoUsdRate: 1.0,
    verifyPayment: async ({ proof }) => ({ ok: proof.txHash === VALID_HASH, txHash: proof.txHash, receiptToken: "sxr5_exp_001" })
  });

  function makeMockRes() {
    const headers = {};
    let statusCode = 200;
    let jsonBody = null;
    return {
      headers,
      get statusCode() { return statusCode; },
      get jsonBody() { return jsonBody; },
      setHeader(k, v) { headers[k] = v; },
      status(code) { statusCode = code; return this; },
      json(body) { jsonBody = body; return this; }
    };
  }

  // Unpaid
  const res1 = makeMockRes();
  let next1 = false;
  await mw({ method: "GET", originalUrl: "/api/pro", headers: { host: "express.example.com" } }, res1, () => { next1 = true; });
  assert.equal(next1, false);
  assert.equal(res1.statusCode, 402);
  assert.ok(res1.headers["PAYMENT-REQUIRED"]);
  assert.match(res1.headers["WWW-Authenticate"], /^Payment id="mpp1_/);

  // Malformed Authorization: Payment
  const res2 = makeMockRes();
  let next2 = false;
  await mw({ method: "GET", originalUrl: "/api/pro", headers: { host: "express.example.com", authorization: "Payment !!!bad!!!" } }, res2, () => { next2 = true; });
  assert.equal(next2, false);
  assert.equal(res2.statusCode, 402);
  assert.equal(res2.jsonBody.error, "MALFORMED_PAYMENT_HEADER");

  // Valid X-Payment
  const req3 = { method: "GET", originalUrl: "/api/pro", headers: { host: "express.example.com", "x-payment": VALID_HASH } };
  const res3 = makeMockRes();
  let next3 = false;
  await mw(req3, res3, () => { next3 = true; });
  assert.equal(next3, true);
  assert.equal(req3.silexPayment.txHash, VALID_HASH);
  assert.ok(res3.headers["PAYMENT-RESPONSE"]);
  assert.match(res3.headers["Payment-Receipt"], /^[A-Za-z0-9_-]+$/);
});

test("BigInt Nano raw math and mppx@0.23.4 receipt grammar are exact", () => {
  const conv = usdToNanoRawBigInt(0.002, 1.0);
  assert.equal(conv.amountRaw, "2000000000000000000000000000");
  assert.equal(conv.amountXno, "0.002000");
  const hdrs = buildSettlementHeaders({ txHash: VALID_HASH, recipient: VALID_WALLET, amountXno: "0.002000", priceUsd: 0.002 });
  assert.match(hdrs["Payment-Receipt"], /^[A-Za-z0-9_-]+$/);
  const parsed = decodeB64Json(hdrs["Payment-Receipt"]);
  assert.equal(parsed.status, "success");
  assert.equal(parsed.method, "nano");
  assert.equal(parsed.reference, VALID_HASH);
});
