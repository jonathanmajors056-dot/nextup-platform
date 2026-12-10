import { beforeEach, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { POST } from "@/app/api/payments/webhook/route";
import { after } from "next/server";
import { paymentDb } from "@/lib/payments/service";
import { bodyHash } from "@/lib/payments/core";
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/payments/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payments/service")>()),
  paymentDb: vi.fn(),
}));
const raw = JSON.stringify({
  event: "payment.captured",
  payload: { payment: { entity: { id: "pay_fixture" } } },
});
let prior: { body_hash: string } | null = null;
let writeFails = false;
const write = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  prior = null;
  writeFails = false;
  for (const [key, value] of Object.entries({
    RAZORPAY_MODE: "test",
    RAZORPAY_KEY_ID: "rzp_test_fixture",
    RAZORPAY_KEY_SECRET: "fixture-secret",
    RAZORPAY_WEBHOOK_SECRET: "fixture-webhook",
    NEXT_PUBLIC_SUPABASE_URL: "https://fixture.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture",
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
  }))
    vi.stubEnv(key, value);
  vi.mocked(paymentDb).mockReturnValue({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: prior, error: null }),
        single: async () => ({
          data: { body_hash: bodyHash(Buffer.from(raw)) },
          error: null,
        }),
        upsert: async () => {
          write(table);
          return {
            data: null,
            error: writeFails ? new Error("fixture") : null,
          };
        },
      };
      return query;
    },
  } as never);
});
function request(
  body = raw,
  signature = createHmac("sha256", "fixture-webhook").update(raw).digest("hex"),
) {
  return new Request("https://nextup.example/api/payments/webhook", {
    method: "POST",
    headers: {
      "x-razorpay-signature": signature,
      "x-razorpay-event-id": "evt_fixture",
    },
    body,
  });
}
it("rejects a mutated signed body before database access", async () => {
  const r = await POST(request(raw + " "));
  expect(r.status).toBe(400);
  expect(paymentDb).not.toHaveBeenCalled();
});
it("durably enqueues before acknowledging and defers provider fetch", async () => {
  const r = await POST(request());
  expect(r.status).toBe(200);
  expect(write).toHaveBeenCalledWith("payment_webhook_inbox");
  expect(after).toHaveBeenCalledTimes(1);
});
it("acks completed duplicates without enqueueing", async () => {
  prior = { body_hash: bodyHash(Buffer.from(raw)) };
  const r = await POST(request());
  expect(await r.json()).toMatchObject({ duplicate: true });
  expect(write).not.toHaveBeenCalled();
  expect(after).not.toHaveBeenCalled();
});
it("rejects conflicting event bodies", async () => {
  prior = { body_hash: "other" };
  const r = await POST(request());
  expect(r.status).toBe(409);
  expect(after).not.toHaveBeenCalled();
});
it("returns retryable failure if durable storage is unavailable", async () => {
  writeFails = true;
  const r = await POST(request());
  expect(r.status).toBe(503);
  expect(after).not.toHaveBeenCalled();
});
