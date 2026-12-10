import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const PRODUCT = {
  id: "nextup-exam-pass",
  name: "NextUp Exam Pass",
  amount: 9900,
  currency: "INR",
} as const;
export type Mode = "test" | "live";
export type Payment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  amount_refunded: number;
  created_at: number;
};
export type Order = {
  id: string;
  user_id: string;
  product_id: string;
  mode: Mode;
  key_id: string;
  razorpay_order_id: string | null;
  receipt: string;
  status: string;
  amount: number;
  currency: string;
  created_at: string;
};

export class PaymentError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function paymentMode(): Mode {
  const mode = process.env.RAZORPAY_MODE || "test";
  if (mode !== "test" && mode !== "live")
    throw new PaymentError(
      503,
      "configuration",
      "Payments are temporarily unavailable.",
    );
  return mode;
}

export function paymentConfig() {
  const mode = paymentMode();
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (
    !keyId?.startsWith(`rzp_${mode}_`) ||
    !secret ||
    !webhookSecret ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    throw new PaymentError(
      503,
      "configuration",
      "Payments are temporarily unavailable.",
    );
  }
  if (
    mode === "live" &&
    (process.env.RAZORPAY_LIVE_APPROVED !== "true" ||
      process.env.VERCEL_ENV === "preview")
  ) {
    throw new PaymentError(
      503,
      "live_disabled",
      "Live checkout is not enabled.",
    );
  }
  return { mode, keyId, secret, webhookSecret };
}

export function assertCheckoutEnabled() {
  const config = paymentConfig();
  if (process.env.PAYMENTS_ENABLED !== "true")
    throw new PaymentError(
      503,
      "checkout_disabled",
      "Checkout is not available yet. Please try again later.",
    );
  return config;
}

export function verifyHmac(
  message: string | Buffer,
  signature: string | null,
  secret: string,
) {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function verifyCallback(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string,
) {
  return verifyHmac(`${orderId}|${paymentId}`, signature, secret);
}

export function bodyHash(body: Buffer) {
  return createHash("sha256").update(body).digest("hex");
}

export function assertPaymentMatches(order: Order, payment: Payment) {
  if (
    payment.order_id !== order.razorpay_order_id ||
    payment.amount !== PRODUCT.amount ||
    payment.currency !== PRODUCT.currency ||
    order.amount !== PRODUCT.amount ||
    order.currency !== PRODUCT.currency ||
    order.product_id !== PRODUCT.id
  ) {
    throw new PaymentError(
      409,
      "payment_mismatch",
      "Payment details do not match this purchase.",
    );
  }
  if (payment.status === "captured" && payment.captured !== true)
    throw new PaymentError(
      409,
      "capture_mismatch",
      "Payment capture is not confirmed.",
    );
}

export function sameOrigin(request: Request) {
  const expected = new URL(request.url).origin;
  if (request.headers.get("origin") !== expected)
    throw new PaymentError(
      403,
      "origin",
      "This request must come from NextUp.",
    );
}

export async function limitedBody(request: Request, maxBytes = 8192) {
  if (Number(request.headers.get("content-length")) > maxBytes)
    throw new PaymentError(413, "body_limit", "Request is too large.");
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PaymentError(413, "body_limit", "Request is too large.");
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

export function safeReturnPath(value: string | null | undefined) {
  return value && /^\/(?!\/)/.test(value) && !/[\\\r\n]/.test(value)
    ? value
    : "/";
}
