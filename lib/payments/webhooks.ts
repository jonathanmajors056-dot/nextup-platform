import "server-only";
import { type Order, paymentConfig } from "./core";
import { fetchPayment } from "./gateway";
import { applyPayment, checked, paymentDb } from "./service";

export type InboxEvent = {
  event_id: string;
  body_hash: string;
  event_type: string;
  payment_id: string;
  mode: string;
};
export async function processWebhook(event: InboxEvent) {
  const config = paymentConfig();
  if (event.mode !== config.mode) return;
  try {
    checked(
      await paymentDb()
        .from("payment_webhook_inbox")
        .update({ last_attempt_at: new Date().toISOString() })
        .eq("event_id", event.event_id),
    );
    const payment = await fetchPayment(event.payment_id);
    const order = checked(
      await paymentDb()
        .from("payment_orders")
        .select("*")
        .eq("razorpay_order_id", payment.order_id)
        .eq("mode", config.mode)
        .eq("key_id", config.keyId)
        .maybeSingle(),
    ) as Order | null;
    if (!order) {
      // Creation may have reached Razorpay before the local bind completed.
      const missingBind = checked(
        await paymentDb()
          .from("payment_orders")
          .select("id")
          .eq("mode", config.mode)
          .eq("status", "creating")
          .limit(1),
      );
      if (missingBind?.length) throw new Error("order_bind_pending");
      checked(
        await paymentDb()
          .from("payment_webhook_inbox")
          .update({ processed_at: new Date().toISOString(), failed: false })
          .eq("event_id", event.event_id),
      );
      return;
    }
    await applyPayment(order, payment, {
      id: event.event_id,
      hash: event.body_hash,
      type: event.event_type,
    });
  } catch {
    await paymentDb()
      .from("payment_webhook_inbox")
      .update({ failed: true })
      .eq("event_id", event.event_id);
    console.error(JSON.stringify({ event: "payment.webhook_deferred" }));
  }
}
