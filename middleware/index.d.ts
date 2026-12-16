export interface SilexMiddlewareOptions {
  /** Required 65-character self-custody Nano (XNO) payout address (`nano_1...` or `nano_3...`). */
  wallet: string;
  /** Alias for `wallet`. */
  payoutWallet?: string;
  /** Price in USD (minimum 0.0003, default 0.002). */
  priceUsd?: number;
  /** Optional explicit Nano raw integer string (30 decimals, overrides FX conversion). */
  amountRaw?: string;
  /** Resource description advertised in x402 v2 `PAYMENT-REQUIRED`. */
  description?: string;
  /** MIME type advertised in x402 v2 `PAYMENT-REQUIRED` (default `application/json`). */
  mimeType?: string;
  /** Override With Silex API origin (default `https://withsilex.com`). */
  apiOrigin?: string;
  /** Optional static XNO/USD spot rate for offline/deterministic tests. */
  xnoUsdRate?: number;
  /** Skip live FX quote network fetch when `true`. */
  offline?: boolean;
  /** Custom Fetch API implementation. */
  fetchImpl?: typeof fetch;
  /** Custom stateless payment verification hook. */
  verifyPayment?: (args: {
    proof: Record<string, unknown>;
    wallet: string;
    priceUsd: number;
    amountRaw: string;
    resourceUrl: string;
  }) => Promise<{ ok: boolean; txHash?: string; payer?: string; amountXno?: string; receiptToken?: string; reason?: string }>;
}

export interface SilexPaymentReceipt {
  verified: boolean;
  network: "nano:mainnet";
  asset: "XNO";
  recipient: string;
  txHash: string;
  payer: string;
  amountXno: string;
  priceUsd: number;
  receiptToken: string;
}

export function silexHono(options: SilexMiddlewareOptions): (c: any, next: () => Promise<void>) => Promise<Response | void>;
export function silexNext<TCtx = Record<string, unknown>>(
  options: SilexMiddlewareOptions,
  handler: (request: Request, context: TCtx & { silexPayment: SilexPaymentReceipt }) => Response | Promise<Response>
): (request: Request, context?: TCtx) => Promise<Response>;
export function silexExpress(options: SilexMiddlewareOptions): (req: any, res: any, next: (err?: unknown) => void) => Promise<void>;

export function evaluateSilexRequest(
  req: { method?: string; url?: string; headers?: Headers | Record<string, string | string[] | undefined> },
  options: SilexMiddlewareOptions
): Promise<
  | { allowed: true; receipt: SilexPaymentReceipt; settlementHeaders: Record<string, string> }
  | { allowed: false; response: { status: 402; headers: Record<string, string>; body: Record<string, unknown> } }
>;

export function buildSilex402Challenge(options: SilexMiddlewareOptions & { resourceUrl?: string; method?: string }): Promise<{
  status: 402;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  amountRaw: string;
  amountXno: string;
  challengeId: string;
}>;

export function buildSettlementHeaders(receipt?: Partial<SilexPaymentReceipt>): Record<string, string>;
export function parseIncomingPaymentProof(headers: Headers | Record<string, string | string[] | undefined>): Record<string, unknown>;
export function usdToNanoRawBigInt(priceUsd: number, xnoUsdRate: number): { amountRaw: string; amountXno: string };
export function rawToXnoDecimalBigInt(amountRaw: string): string;

export declare const createSilexMiddleware: {
  hono: typeof silexHono;
  next: typeof silexNext;
  express: typeof silexExpress;
};
