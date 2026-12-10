import "server-only";
import { unstable_cache } from "next/cache";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PaymentDatabase } from "./database";
import { createSupabaseServerClient } from "../supabase/server";
import {
  PRODUCT,
  PaymentError,
  assertPaymentMatches,
  paymentConfig,
  paymentMode,
  type Order,
  type Payment,
} from "./core";
import { fetchOrderPayments, recoverGatewayOrder } from "./gateway";

let db: SupabaseClient<PaymentDatabase> | undefined;
export function paymentDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new PaymentError(
      503,
      "database",
      "Purchase storage is not configured yet.",
    );
  return (db ??= createClient<PaymentDatabase>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }));
}
export function checked<T>({ data, error }: { data: T; error: unknown }): T {
  if (error)
    throw new PaymentError(
      503,
      "database",
      "Purchase storage is temporarily unavailable. Your payment will be recovered automatically.",
    );
  return data;
}
export async function paymentUser() {
  const client = await createSupabaseServerClient();
  if (!client)
    throw new PaymentError(
      503,
      "auth_configuration",
      "Account sign-in is not configured yet.",
    );
  const { data, error } = await client.auth.getUser();
  if (error || !data.user || data.user.is_anonymous)
    throw new PaymentError(
      401,
      "sign_in",
      "Sign in to link your purchase to your account.",
    );
  if (!data.user.email_confirmed_at)
    throw new PaymentError(
      403,
      "confirm_email",
      "Confirm your email address before purchasing.",
    );
  return data.user;
}
export async function userOrder(userId: string): Promise<Order | null> {
  return checked(
    await paymentDb()
      .from("payment_orders")
      .select("*")
      .eq("user_id", userId)
      .eq("product_id", PRODUCT.id)
      .eq("mode", paymentMode())
      .maybeSingle(),
  ) as Order | null;
}
export async function entitlement(userId: string) {
  return checked(
    await paymentDb()
      .from("premium_entitlements")
      .select("active,purchased_at,payment_id")
      .eq("user_id", userId)
      .eq("product_id", PRODUCT.id)
      .eq("mode", paymentMode())
      .eq("active", true)
      .maybeSingle(),
  );
}
export async function applyPayment(
  order: Order,
  payment: Payment,
  event?: { id: string; hash: string; type: string },
) {
  assertPaymentMatches(order, payment);
  checked(
    await paymentDb().rpc("apply_verified_payment", {
      p_order: order.id,
      p_payment: payment,
      p_event: event?.id ?? null,
      p_hash: event?.hash ?? null,
      p_type: event?.type ?? null,
    }),
  );
}
export async function bindGatewayOrder(
  order: Order,
  remote: { id: string; receipt: string; amount: number; currency: string },
) {
  if (
    remote.receipt !== order.receipt ||
    remote.amount !== PRODUCT.amount ||
    remote.currency !== PRODUCT.currency
  )
    throw new PaymentError(
      409,
      "order_mismatch",
      "Order details do not match this purchase.",
    );
  checked(
    await paymentDb()
      .from("payment_orders")
      .update({
        razorpay_order_id: remote.id,
        status: "created",
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .is("razorpay_order_id", null),
  );
  return { ...order, razorpay_order_id: remote.id, status: "created" };
}
export async function reconcileOrder(order: Order) {
  const config = paymentConfig();
  if (order.key_id !== config.keyId || order.mode !== config.mode)
    throw new PaymentError(
      409,
      "key_rotation",
      "This purchase needs support to reconcile its original payment account.",
    );
  try {
    if (!order.razorpay_order_id && order.status === "creating") {
      // A timed-out create must be looked up by receipt, never repeated blindly.
      const matches = await recoverGatewayOrder(order.receipt);
      if (matches.length > 1)
        throw new PaymentError(
          409,
          "multiple_orders",
          "Support needs to review this purchase.",
        );
      if (matches.length === 1)
        order = await bindGatewayOrder(order, matches[0]);
    }
    if (order.razorpay_order_id) {
      for (const payment of await fetchOrderPayments(order.razorpay_order_id))
        await applyPayment(order, payment);
    }
    checked(
      await paymentDb()
        .from("payment_orders")
        .update({
          reconciled_at: new Date().toISOString(),
          reconciliation_error: false,
        })
        .eq("id", order.id),
    );
  } catch (error) {
    await paymentDb()
      .from("payment_orders")
      .update({
        reconciliation_error: true,
        reconciled_at: new Date().toISOString(),
      })
      .eq("id", order.id);
    throw error;
  }
}
export async function purchaseHistory(userId: string) {
  const order = await userOrder(userId);
  const access = await entitlement(userId);
  const attempts = order
    ? checked(
        await paymentDb()
          .from("payment_attempts")
          .select(
            "payment_id,status,amount,currency,amount_refunded,purchased_at",
          )
          .eq("order_id", order.id)
          .order("updated_at", { ascending: false })
          .limit(30),
      )
    : [];
  return {
    access: Boolean(access),
    mode: paymentMode(),
    order: order
      ? {
          receipt: order.receipt,
          status: order.status,
          razorpay_order_id: order.razorpay_order_id,
          created_at: order.created_at,
          amount: order.amount,
          currency: order.currency,
        }
      : null,
    attempts: attempts ?? [],
  };
}
export const publishedMaterials = unstable_cache(
  async function publishedMaterials() {
    return checked(
      await paymentDb()
        .from("premium_materials")
        .select("id,title,subject,description,preview_questions")
        .eq("published", true)
        .order("title"),
    );
  },
  ["premium-material-metadata"],
  { revalidate: 60 },
);
export function paymentResponse(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      Vary: "Cookie",
    },
  });
}
export function paymentFailure(error: unknown) {
  if (error instanceof PaymentError)
    return paymentResponse(
      { error: error.message, code: error.code },
      error.status,
    );
  // Provider and database errors may contain credentials or customer details.
  console.error(
    JSON.stringify({
      event: "payment.request_failed",
      errorType: error instanceof Error ? error.name : "unknown",
    }),
  );
  return paymentResponse(
    {
      error:
        "Unable to confirm this request. Use Restore purchase or contact support.",
      code: "unavailable",
    },
    503,
  );
}
