import { requireAdmin } from "@/lib/admin-auth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { paymentMode, PaymentError, sameOrigin } from "@/lib/payments/core";
import {
  checked,
  paymentDb,
  paymentFailure,
  paymentResponse,
  reconcileOrder,
} from "@/lib/payments/service";
import type { Order } from "@/lib/payments/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function guard(request: Request) {
  if (!process.env.ADMIN_REVIEW_KEY)
    throw new PaymentError(
      503,
      "admin_configuration",
      "Admin access is not configured.",
    );
  const denied = requireAdmin(request);
  if (denied) return denied;
  return enforceRateLimit(
    request,
    request.method === "POST" ? "adminSync" : "paymentAdmin",
    "payment-admin",
    true,
  );
}
export async function GET(request: Request) {
  try {
    const denied = await guard(request);
    if (denied) return denied;
    const mode = paymentMode();
    const metrics = checked(
      await paymentDb().rpc("payment_admin_metrics", { p_mode: mode }),
    );
    const recent = checked(
      await paymentDb()
        .from("payment_orders")
        .select(
          "id,receipt,status,amount,currency,created_at,reconciled_at,reconciliation_error",
        )
        .eq("mode", mode)
        .order("created_at", { ascending: false })
        .limit(50),
    );
    const pendingWebhooks = await paymentDb()
      .from("payment_webhook_inbox")
      .select("event_id", { count: "exact", head: true })
      .eq("mode", mode)
      .is("processed_at", null);
    checked(pendingWebhooks);
    return paymentResponse({
      mode,
      metrics,
      recent,
      pending_webhooks: pendingWebhooks.count ?? 0,
    });
  } catch (error) {
    return paymentFailure(error);
  }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const denied = await guard(request);
    if (denied) return denied;
    const orders = checked(
      await paymentDb()
        .from("payment_orders")
        .select("*")
        .eq("mode", paymentMode())
        .order("reconciled_at", { ascending: true, nullsFirst: true })
        .limit(3),
    ) as Order[];
    let reconciled = 0;
    for (const order of orders) {
      await reconcileOrder(order);
      reconciled++;
    }
    return paymentResponse({ reconciled });
  } catch (error) {
    return paymentFailure(error);
  }
}
