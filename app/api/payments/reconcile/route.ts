import { timingSafeEqual } from "node:crypto";
import { paymentMode, PaymentError, type Order } from "@/lib/payments/core";
import {
  checked,
  paymentDb,
  paymentFailure,
  paymentResponse,
  reconcileOrder,
} from "@/lib/payments/service";
import { processWebhook, type InboxEvent } from "@/lib/payments/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    const auth = Buffer.from(request.headers.get("authorization") || "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (
      !secret ||
      auth.length !== expected.length ||
      !timingSafeEqual(auth, expected)
    )
      throw new PaymentError(401, "cron_auth", "Authorization required.");
    const mode = paymentMode();
    const deadline = Date.now() + 40000;
    const orders = checked(
      await paymentDb()
        .from("payment_orders")
        .select("*")
        .eq("mode", mode)
        .neq("status", "create_failed")
        .order("reconciled_at", { ascending: true, nullsFirst: true })
        .limit(20),
    ) as Order[];
    let reconciled = 0,
      failed = 0;
    for (const order of orders) {
      if (Date.now() > deadline) break;
      try {
        await reconcileOrder(order);
        reconciled++;
      } catch {
        failed++;
      }
    }
    const inbox = checked(
      await paymentDb()
        .from("payment_webhook_inbox")
        .select("*")
        .eq("mode", mode)
        .is("processed_at", null)
        .order("last_attempt_at", { ascending: true, nullsFirst: true })
        .limit(20),
    ) as InboxEvent[];
    for (const event of inbox) {
      if (Date.now() > deadline) break;
      await processWebhook(event);
    }
    return paymentResponse({
      reconciled,
      failed,
      queued_webhooks: inbox.length,
    });
  } catch (error) {
    return paymentFailure(error);
  }
}
