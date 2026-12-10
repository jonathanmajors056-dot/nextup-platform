import { z } from "zod";
import {
  PRODUCT,
  PaymentError,
  assertCheckoutEnabled,
  limitedBody,
  paymentConfig,
  sameOrigin,
  verifyCallback,
  type Order,
} from "@/lib/payments/core";
import { createGatewayOrder, fetchPayment } from "@/lib/payments/gateway";
import {
  applyPayment,
  bindGatewayOrder,
  checked,
  entitlement,
  paymentDb,
  paymentFailure,
  paymentResponse,
  paymentUser,
  publishedMaterials,
  purchaseHistory,
  reconcileOrder,
  userOrder,
} from "@/lib/payments/service";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const productSchema = z.object({ product_id: z.literal(PRODUCT.id) }).strict();
const callbackSchema = z
  .object({
    razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]+$/),
    razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
    razorpay_signature: z.string().regex(/^[a-fA-F0-9]{64}$/),
  })
  .strict();
type Context = { params: Promise<{ action: string }> };

export async function GET(request: Request, context: Context) {
  try {
    if ((await context.params).action !== "history")
      return paymentResponse({ error: "Not found" }, 404);
    const user = await paymentUser();
    const limited = await enforceRateLimit(
      request,
      "paymentReads",
      user.id,
      true,
    );
    if (limited) return limited;
    return paymentResponse(await purchaseHistory(user.id));
  } catch (error) {
    return paymentFailure(error);
  }
}
export async function POST(request: Request, context: Context) {
  try {
    sameOrigin(request);
    const action = (await context.params).action;
    if (!["orders", "verify", "restore"].includes(action))
      return paymentResponse({ error: "Not found" }, 404);
    const user = await paymentUser();
    const limited = await enforceRateLimit(
      request,
      action === "orders" ? "paymentOrders" : "paymentReads",
      user.id,
      true,
    );
    if (limited) return limited;
    let body: unknown;
    try {
      body = JSON.parse((await limitedBody(request)).toString("utf8"));
    } catch (error) {
      if (error instanceof PaymentError) throw error;
      throw new PaymentError(400, "body", "Invalid request.");
    }
    if (action === "verify") {
      const parsed = callbackSchema.safeParse(body);
      if (!parsed.success)
        throw new PaymentError(400, "body", "Invalid payment confirmation.");
      const config = paymentConfig();
      const order = await userOrder(user.id);
      if (
        !order?.razorpay_order_id ||
        order.razorpay_order_id !== parsed.data.razorpay_order_id ||
        order.key_id !== config.keyId
      )
        throw new PaymentError(
          404,
          "order",
          "Purchase not found for your account.",
        );
      if (
        !verifyCallback(
          order.razorpay_order_id,
          parsed.data.razorpay_payment_id,
          parsed.data.razorpay_signature,
          config.secret,
        )
      )
        throw new PaymentError(
          400,
          "signature",
          "Payment signature is invalid.",
        );
      await applyPayment(
        order,
        await fetchPayment(parsed.data.razorpay_payment_id),
      );
      return paymentResponse(await purchaseHistory(user.id));
    }
    if (!productSchema.safeParse(body).success)
      throw new PaymentError(
        400,
        "body",
        "Invalid product. Pricing is set by NextUp.",
      );
    if (action === "restore") {
      const order = await userOrder(user.id);
      if (order) await reconcileOrder(order);
      return paymentResponse(await purchaseHistory(user.id));
    }
    const config = assertCheckoutEnabled();
    if (await entitlement(user.id))
      return paymentResponse({ alreadyPurchased: true });
    if (!(await publishedMaterials())?.length)
      throw new PaymentError(
        503,
        "content_unavailable",
        "Exam materials are being prepared. Checkout will open when the library is ready.",
      );
    const reserved = checked(
      await paymentDb().rpc("reserve_payment_order", {
        p_user: user.id,
        p_mode: config.mode,
        p_key: config.keyId,
      }),
    ) as { order: Order; claimed: boolean };
    let order = reserved.order;
    if (order.key_id !== config.keyId)
      throw new PaymentError(
        409,
        "key_rotation",
        "Please restore your earlier purchase or contact support.",
      );
    if (order.status === "paid" || order.status === "refunded")
      throw new PaymentError(
        409,
        "existing_payment",
        "This account already has a payment record. Restore your purchase or contact support.",
      );
    if (reserved.claimed) {
      try {
        order = await bindGatewayOrder(
          order,
          await createGatewayOrder(order.receipt),
        );
      } catch (error) {
        if (error instanceof PaymentError && error.code === "provider_rejected")
          checked(
            await paymentDb()
              .from("payment_orders")
              .update({ status: "create_failed" })
              .eq("id", order.id)
              .is("razorpay_order_id", null),
          );
        throw error;
      }
    }
    if (!order.razorpay_order_id)
      throw new PaymentError(
        409,
        "order_pending",
        "Your earlier checkout is being confirmed. Use Restore purchase, then try again.",
      );
    return paymentResponse({
      key: config.keyId,
      order_id: order.razorpay_order_id,
      amount: PRODUCT.amount,
      currency: PRODUCT.currency,
      name: "NextUp",
      description: PRODUCT.name,
      email: user.email,
      mode: config.mode,
    });
  } catch (error) {
    return paymentFailure(error);
  }
}
