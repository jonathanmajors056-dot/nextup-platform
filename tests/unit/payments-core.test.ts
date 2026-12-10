import { afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  assertCheckoutEnabled,
  assertPaymentMatches,
  limitedBody,
  paymentConfig,
  PRODUCT,
  safeReturnPath,
  sameOrigin,
  verifyCallback,
  verifyHmac,
  type Order,
} from "@/lib/payments/core";
const order = {
  id: "local",
  user_id: "user",
  product_id: PRODUCT.id,
  mode: "test",
  key_id: "rzp_test_fixture",
  razorpay_order_id: "order_fixture",
  receipt: "receipt",
  amount: 9900,
  currency: "INR",
  status: "created",
  created_at: "2026-12-10",
} satisfies Order;
function config() {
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
}
afterEach(() => vi.unstubAllEnvs());
describe("payment security boundaries", () => {
  it("verifies the exact raw body and rejects whitespace mutation", () => {
    const raw = Buffer.from('{"event":"payment.captured"}');
    const sig = createHmac("sha256", "test").update(raw).digest("hex");
    expect(verifyHmac(raw, sig, "test")).toBe(true);
    expect(
      verifyHmac(Buffer.from('{ "event":"payment.captured"}'), sig, "test"),
    ).toBe(false);
  });
  it.each([null, "", "a", "g".repeat(64), "0".repeat(64)])(
    "rejects malformed/wrong signature %s",
    (sig) => expect(verifyHmac("raw", sig, "secret")).toBe(false),
  );
  it("binds callback signature to the server order", () => {
    const sig = createHmac("sha256", "secret")
      .update("order_fixture|pay_fixture")
      .digest("hex");
    expect(verifyCallback("order_fixture", "pay_fixture", sig, "secret")).toBe(
      true,
    );
    expect(verifyCallback("order_other", "pay_fixture", sig, "secret")).toBe(
      false,
    );
  });
  it.each([
    { amount: 1 },
    { currency: "USD" },
    { order_id: "order_other" },
    { captured: false },
  ])("rejects tampered payment %j", (change) => {
    expect(() =>
      assertPaymentMatches(order, {
        id: "pay_fixture",
        order_id: "order_fixture",
        amount: 9900,
        currency: "INR",
        status: "captured",
        captured: true,
        amount_refunded: 0,
        created_at: 1,
        ...change,
      }),
    ).toThrow();
  });
  it("rejects cross-origin browser writes", () =>
    expect(() =>
      sameOrigin(
        new Request("https://nextup.example/api/payments/orders", {
          headers: { origin: "https://attacker.example" },
        }),
      ),
    ).toThrow());
  it("allows same-origin requests", () =>
    expect(() =>
      sameOrigin(
        new Request("https://nextup.example/api/payments/orders", {
          headers: { origin: "https://nextup.example" },
        }),
      ),
    ).not.toThrow());
  it("bounds actual request bytes even without content-length", async () => {
    await expect(
      limitedBody(
        new Request("https://nextup.example", {
          method: "POST",
          body: "123456789",
        }),
        8,
      ),
    ).rejects.toThrow();
  });
  it("keeps checkout off without explicit enablement", () => {
    config();
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    expect(() => assertCheckoutEnabled()).toThrow();
  });
  it("rejects mismatched key mode", () => {
    config();
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_live_fixture");
    expect(() => paymentConfig()).toThrow();
  });
  it("blocks live checkout without approval and in previews", () => {
    config();
    vi.stubEnv("RAZORPAY_MODE", "live");
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_live_fixture");
    expect(() => paymentConfig()).toThrow();
    vi.stubEnv("RAZORPAY_LIVE_APPROVED", "true");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(() => paymentConfig()).toThrow();
  });
  it.each([
    "//evil.example",
    "/\\evil.example",
    "https://evil.example",
    "/\r\nfoo",
  ])("rejects unsafe return path %s", (value) =>
    expect(safeReturnPath(value)).toBe("/"),
  );
});
