import "server-only";
import { z } from "zod";
import { paymentConfig, PaymentError, type Payment } from "./core";

const orderSchema = z.object({
  id: z.string().regex(/^order_[A-Za-z0-9]+$/),
  amount: z.number().int(),
  currency: z.string(),
  receipt: z.string(),
  status: z.string(),
});
const paymentSchema = z.object({
  id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
  order_id: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  status: z.enum(["created", "authorized", "captured", "failed", "refunded"]),
  captured: z.boolean(),
  amount_refunded: z.number().int().nonnegative().default(0),
  created_at: z.number().int(),
});

export async function gateway(path: string, data?: unknown) {
  const { keyId, secret } = paymentConfig();
  let response: Response;
  try {
    response = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: data === undefined ? "GET" : "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new PaymentError(
      502,
      "provider_uncertain",
      "The payment provider has not confirmed the request. Use Restore purchase before trying again.",
    );
  }
  if (!response.ok)
    throw new PaymentError(
      502,
      response.status === 400 ? "provider_rejected" : "provider_uncertain",
      "The payment provider is temporarily unavailable. Please restore your purchase before retrying.",
    );
  return response.json();
}

export async function createGatewayOrder(receipt: string) {
  return orderSchema.parse(
    await gateway("/orders", {
      amount: 9900,
      currency: "INR",
      receipt,
      partial_payment: false,
      notes: { product_id: "nextup-exam-pass" },
    }),
  );
}
export async function fetchPayment(id: string): Promise<Payment> {
  if (!/^pay_[A-Za-z0-9]+$/.test(id))
    throw new PaymentError(400, "payment_id", "Invalid payment reference.");
  return paymentSchema.parse(await gateway(`/payments/${id}`));
}
export async function fetchOrderPayments(id: string) {
  if (!/^order_[A-Za-z0-9]+$/.test(id))
    throw new PaymentError(400, "order_id", "Invalid order reference.");
  return z
    .object({ items: z.array(paymentSchema) })
    .parse(await gateway(`/orders/${id}/payments`)).items;
}
export async function recoverGatewayOrder(receipt: string) {
  const result = z
    .object({ items: z.array(orderSchema) })
    .parse(
      await gateway(`/orders?receipt=${encodeURIComponent(receipt)}&count=100`),
    );
  return result.items.filter((order) => order.receipt === receipt);
}
