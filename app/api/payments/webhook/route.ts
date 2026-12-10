import { after } from "next/server";
import {
  bodyHash,
  limitedBody,
  paymentConfig,
  PaymentError,
  verifyHmac,
} from "@/lib/payments/core";
import {
  checked,
  paymentDb,
  paymentFailure,
  paymentResponse,
} from "@/lib/payments/service";
import { processWebhook, type InboxEvent } from "@/lib/payments/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const supported = new Set([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "order.paid",
  "refund.processed",
]);
export async function POST(request: Request) {
  try {
    const config = paymentConfig();
    const raw = await limitedBody(request, 262144);
    const signature = request.headers.get("x-razorpay-signature");
    const oldSecret = process.env.RAZORPAY_WEBHOOK_SECRET_PREVIOUS;
    if (
      !verifyHmac(raw, signature, config.webhookSecret) &&
      !(oldSecret && verifyHmac(raw, signature, oldSecret))
    )
      throw new PaymentError(400, "signature", "Invalid webhook signature.");
    const id = request.headers.get("x-razorpay-event-id");
    if (!id || id.length > 200)
      throw new PaymentError(
        400,
        "event_id",
        "Missing webhook event reference.",
      );
    let event;
    try {
      event = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new PaymentError(400, "body", "Invalid webhook body.");
    }
    if (!event || typeof event.event !== "string")
      throw new PaymentError(400, "event", "Invalid webhook event.");
    if (!supported.has(event.event))
      return paymentResponse({ received: true, ignored: true });
    const hash = bodyHash(raw);
    const prior = checked(
      await paymentDb()
        .from("payment_webhook_events")
        .select("body_hash")
        .eq("event_id", id)
        .maybeSingle(),
    );
    if (prior) {
      if (prior.body_hash !== hash)
        throw new PaymentError(
          409,
          "event_collision",
          "Webhook reference conflict.",
        );
      return paymentResponse({ received: true, duplicate: true });
    }
    const paymentId =
      event.event === "refund.processed"
        ? event.payload?.refund?.entity?.payment_id
        : event.payload?.payment?.entity?.id;
    if (typeof paymentId !== "string" || !/^pay_[A-Za-z0-9]+$/.test(paymentId))
      throw new PaymentError(400, "payment_id", "Missing payment reference.");
    const inbox: InboxEvent = {
      event_id: id,
      body_hash: hash,
      event_type: event.event,
      payment_id: paymentId,
      mode: config.mode,
    };
    checked(
      await paymentDb()
        .from("payment_webhook_inbox")
        .upsert(inbox, { onConflict: "event_id", ignoreDuplicates: true }),
    );
    const saved = checked(
      await paymentDb()
        .from("payment_webhook_inbox")
        .select("body_hash")
        .eq("event_id", id)
        .single(),
    );
    if (!saved || saved.body_hash !== hash)
      throw new PaymentError(
        409,
        "event_collision",
        "Webhook reference conflict.",
      );
    // Acknowledge only after durable storage. A crash in background processing is recovered by cron.
    after(() => processWebhook(inbox));
    return paymentResponse({ received: true });
  } catch (error) {
    return paymentFailure(error);
  }
}
