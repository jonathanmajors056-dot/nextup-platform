import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { POST } from "@/app/api/payments/[action]/route";
import { GET as download } from "@/app/api/premium/[id]/route";
import { GET as cron } from "@/app/api/payments/reconcile/route";
import { PaymentError, PRODUCT } from "@/lib/payments/core";
import {
  applyPayment,
  entitlement,
  paymentDb,
  paymentUser,
  purchaseHistory,
  userOrder,
} from "@/lib/payments/service";
import { createGatewayOrder, fetchPayment } from "@/lib/payments/gateway";
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/payments/service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/payments/service")>();
  return {
    ...actual,
    paymentDb: vi.fn(),
    paymentUser: vi.fn(),
    applyPayment: vi.fn(),
    entitlement: vi.fn(),
    userOrder: vi.fn(),
    purchaseHistory: vi.fn(),
    publishedMaterials: vi.fn().mockResolvedValue([{ id: "math" }]),
    bindGatewayOrder: vi
      .fn()
      .mockImplementation(async (order, remote) => ({
        ...order,
        razorpay_order_id: remote.id,
      })),
    reconcileOrder: vi.fn(),
  };
});
vi.mock("@/lib/payments/gateway", () => ({
  createGatewayOrder: vi.fn(),
  fetchPayment: vi.fn(),
}));
const order = {
  id: "internal",
  user_id: "account",
  mode: "test" as const,
  key_id: "rzp_test_fixture",
  product_id: PRODUCT.id,
  razorpay_order_id: "order_fixture",
  receipt: "receipt",
  amount: 9900,
  currency: "INR",
  status: "created",
  created_at: "2026-12-10",
};
function request(action: string, body: unknown) {
  return new Request(`https://nextup.example/api/payments/${action}`, {
    method: "POST",
    headers: {
      origin: "https://nextup.example",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}
function context(action: string) {
  return { params: Promise.resolve({ action }) };
}
beforeEach(() => {
  vi.clearAllMocks();
  for (const [key, value] of Object.entries({
    RAZORPAY_MODE: "test",
    RAZORPAY_KEY_ID: "rzp_test_fixture",
    RAZORPAY_KEY_SECRET: "fixture-secret",
    RAZORPAY_WEBHOOK_SECRET: "fixture-webhook",
    NEXT_PUBLIC_SUPABASE_URL: "https://fixture.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture",
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
    PAYMENTS_ENABLED: "true",
  }))
    vi.stubEnv(key, value);
  vi.mocked(paymentUser).mockResolvedValue({
    id: "account",
    email: "student@example.test",
  } as never);
  vi.mocked(entitlement).mockResolvedValue(null);
  vi.mocked(userOrder).mockResolvedValue(order);
  vi.mocked(purchaseHistory).mockResolvedValue({
    access: false,
    mode: "test",
    order: null,
    attempts: [],
  });
  vi.mocked(paymentDb).mockReturnValue({
    rpc: vi
      .fn()
      .mockResolvedValue({ data: { order, claimed: false }, error: null }),
  } as never);
});
describe("authenticated payment API", () => {
  it("returns the server price and never accepts a client amount", async () => {
    const r = await POST(
      request("orders", { product_id: PRODUCT.id }),
      context("orders"),
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      amount: 9900,
      currency: "INR",
      order_id: "order_fixture",
    });
    expect(createGatewayOrder).not.toHaveBeenCalled();
  });
  it.each([
    { product_id: PRODUCT.id, amount: 1 },
    { product_id: "wrong" },
    { product_id: PRODUCT.id, user_id: "victim" },
  ])("rejects manipulated checkout body %j", async (body) => {
    const r = await POST(request("orders", body), context("orders"));
    expect(r.status).toBe(400);
    expect(paymentDb).not.toHaveBeenCalled();
  });
  it("requires an account before creating orders", async () => {
    vi.mocked(paymentUser).mockRejectedValue(
      new PaymentError(401, "sign_in", "Sign in"),
    );
    const r = await POST(
      request("orders", { product_id: PRODUCT.id }),
      context("orders"),
    );
    expect(r.status).toBe(401);
    expect(paymentDb).not.toHaveBeenCalled();
  });
  it("rejects invalid callback signature before provider lookup", async () => {
    const r = await POST(
      request("verify", {
        razorpay_order_id: "order_fixture",
        razorpay_payment_id: "pay_fixture",
        razorpay_signature: "0".repeat(64),
      }),
      context("verify"),
    );
    expect(r.status).toBe(400);
    expect(fetchPayment).not.toHaveBeenCalled();
    expect(applyPayment).not.toHaveBeenCalled();
  });
  it("rejects another account’s order", async () => {
    vi.mocked(userOrder).mockResolvedValue(null);
    const r = await POST(
      request("verify", {
        razorpay_order_id: "order_fixture",
        razorpay_payment_id: "pay_fixture",
        razorpay_signature: "0".repeat(64),
      }),
      context("verify"),
    );
    expect(r.status).toBe(404);
    expect(fetchPayment).not.toHaveBeenCalled();
  });
  it("looks up actual provider state after a valid callback", async () => {
    const signature = createHmac("sha256", "fixture-secret")
      .update("order_fixture|pay_fixture")
      .digest("hex");
    vi.mocked(fetchPayment).mockResolvedValue({
      id: "pay_fixture",
      order_id: "order_fixture",
      amount: 9900,
      currency: "INR",
      status: "authorized",
      captured: false,
      amount_refunded: 0,
      created_at: 1,
    });
    const r = await POST(
      request("verify", {
        razorpay_order_id: "order_fixture",
        razorpay_payment_id: "pay_fixture",
        razorpay_signature: signature,
      }),
      context("verify"),
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ access: false });
    expect(fetchPayment).toHaveBeenCalledWith("pay_fixture");
  });
  it("rejects unpaid private downloads before storage access", async () => {
    const r = await download(
      new Request("https://nextup.example/api/premium/math"),
      { params: Promise.resolve({ id: "math" }) },
    );
    expect(r.status).toBe(403);
    expect(paymentDb).not.toHaveBeenCalled();
  });
  it("rejects unauthorized reconciliation", async () => {
    vi.stubEnv("CRON_SECRET", "fixture-cron");
    const r = await cron(
      new Request("https://nextup.example/api/payments/reconcile"),
    );
    expect(r.status).toBe(401);
    expect(paymentDb).not.toHaveBeenCalled();
  });
});
