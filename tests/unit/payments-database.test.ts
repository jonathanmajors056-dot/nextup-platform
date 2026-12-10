import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
let db: PGlite;
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create table auth.users(id uuid primary key); grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(), bucket_id text);
 alter table storage.objects enable row level security; grant usage on schema storage to authenticated; grant select on storage.objects to authenticated;
 create policy "legacy broad storage read" on storage.objects for select to authenticated using(true);
 insert into auth.users values ('${user}'),('${other}');`);
  await db.exec(
    readFileSync("supabase/migrations/20261210_payments.sql", "utf8"),
  );
});
beforeEach(async () => {
  await db.exec(
    "truncate payment_webhook_inbox,payment_webhook_events,premium_entitlements,payment_attempts,payment_orders cascade;",
  );
});
afterAll(async () => {
  await db?.close();
});
async function reserve(id = user, mode = "test") {
  const r = await db.query<{
    reserve_payment_order: { order: { id: string }; claimed: boolean };
  }>("select reserve_payment_order($1,$2,$3)", [
    id,
    mode,
    `rzp_${mode}_fixture`,
  ]);
  return r.rows[0].reserve_payment_order;
}
async function order(id = user, mode = "test") {
  const r = await reserve(id, mode);
  await db.query(
    "update payment_orders set razorpay_order_id=$1,status='created' where id=$2",
    [`order_${mode}${id === user ? "one" : "two"}`, r.order.id],
  );
  return r.order.id;
}
function payment(status = "captured", extra: Record<string, unknown> = {}) {
  return {
    id: "pay_fixture",
    order_id: "order_testone",
    amount: 9900,
    currency: "INR",
    status,
    captured: status === "captured",
    amount_refunded: 0,
    created_at: 1,
    ...extra,
  };
}
async function apply(
  id: string,
  p = payment(),
  event: string | null = null,
  hash = "hash",
) {
  await db.query("select apply_verified_payment($1,$2::jsonb,$3,$4,$5)", [
    id,
    JSON.stringify(p),
    event,
    event ? hash : null,
    event ? "payment.captured" : null,
  ]);
}
async function active() {
  return (
    await db.query<{ n: number }>(
      "select count(*)::int n from premium_entitlements where active",
    )
  ).rows[0].n;
}
describe("Postgres payment transactions and permissions", () => {
  it("deduplicates 40 concurrent order reservations", async () => {
    const reservations = await Promise.all(
      Array.from({ length: 40 }, () => reserve()),
    );
    expect(reservations.filter((r) => r.claimed)).toHaveLength(1);
    expect(new Set(reservations.map((r) => r.order.id)).size).toBe(1);
  });
  it("grants only after captured payment and deduplicates callbacks", async () => {
    const id = await order();
    await apply(id, payment("authorized"));
    expect(await active()).toBe(0);
    await apply(id);
    await apply(id);
    expect(await active()).toBe(1);
    expect(
      (await db.query("select * from payment_attempts")).rows,
    ).toHaveLength(1);
  });
  it("deduplicates webhook events atomically", async () => {
    const id = await order();
    await apply(id, payment(), "evt_one");
    await apply(id, payment(), "evt_one");
    expect(
      (await db.query("select * from payment_webhook_events")).rows,
    ).toHaveLength(1);
    expect(await active()).toBe(1);
  });
  it("rejects event collisions without applying changes", async () => {
    const id = await order();
    await apply(id, payment(), "evt_one");
    await expect(
      apply(
        id,
        payment("refunded", { amount_refunded: 9900 }),
        "evt_one",
        "different",
      ),
    ).rejects.toThrow();
    expect(await active()).toBe(1);
  });
  it("does not downgrade captured payment on delayed failed event", async () => {
    const id = await order();
    await apply(id);
    await apply(id, payment("failed"), "evt_late");
    expect(await active()).toBe(1);
  });
  it("keeps access when a separate failed attempt arrives after capture", async () => {
    const id = await order();
    await apply(id);
    await apply(id, payment("failed", { id: "pay_failure" }), "evt_failed");
    expect(await active()).toBe(1);
  });
  it("revokes full refunds and rejects stale reactivation", async () => {
    const id = await order();
    await apply(id);
    await apply(id, payment("refunded", { amount_refunded: 9900 }));
    expect(await active()).toBe(0);
    await apply(id);
    expect(await active()).toBe(0);
  });
  it("retains access after a partial refund", async () => {
    const id = await order();
    await apply(id);
    await apply(id, payment("captured", { amount_refunded: 1000 }));
    expect(await active()).toBe(1);
  });
  it.each([
    { amount: 1 },
    { currency: "USD" },
    { order_id: "order_wrong" },
    { captured: false },
  ])("rolls back invalid payment and event %j", async (extra) => {
    const id = await order();
    await expect(
      apply(id, payment("captured", extra), "evt_invalid"),
    ).rejects.toThrow();
    expect(await active()).toBe(0);
    expect(
      (await db.query("select * from payment_webhook_events")).rows,
    ).toHaveLength(0);
  });
  it("separates test and live entitlements", async () => {
    const id = await order();
    await apply(id);
    await order(user, "live");
    expect(
      (
        await db.query(
          "select * from premium_entitlements where mode='live' and active",
        )
      ).rows,
    ).toHaveLength(0);
  });
  it("restores captured access from database after session/device changes", async () => {
    const id = await order();
    await apply(id);
    expect(
      (
        await db.query(
          "select * from premium_entitlements where user_id=$1 and active",
          [user],
        )
      ).rows,
    ).toHaveLength(1);
  });
  it("marks durable inbox processed in the same transaction", async () => {
    const id = await order();
    await db.exec(
      "insert into payment_webhook_inbox(event_id,body_hash,event_type,payment_id,mode) values('evt_inbox','hash','payment.captured','pay_fixture','test')",
    );
    await apply(id, payment(), "evt_inbox");
    expect(
      (
        await db.query<{ processed_at: string }>(
          "select processed_at from payment_webhook_inbox",
        )
      ).rows[0].processed_at,
    ).toBeTruthy();
  });
  it("protects other users and blocks entitlement writes under RLS", async () => {
    const id = await order();
    await apply(id);
    await db.exec(
      `set role authenticated; set request.jwt.claim.sub='${other}';`,
    );
    try {
      expect(
        (await db.query("select * from premium_entitlements")).rows,
      ).toHaveLength(0);
      await expect(
        db.exec("update premium_entitlements set active=true"),
      ).rejects.toThrow();
      await expect(
        db.query("select reserve_payment_order($1,'test','fake')", [other]),
      ).rejects.toThrow();
    } finally {
      await db.exec("reset role");
    }
  });
  it("blocks unauthenticated payment data access", async () => {
    await db.exec("set role anon");
    try {
      await expect(db.exec("select * from payment_orders")).rejects.toThrow();
      await expect(
        db.exec("select * from payment_webhook_inbox"),
      ).rejects.toThrow();
    } finally {
      await db.exec("reset role");
    }
  });
  it("protects premium objects even with a legacy broad storage policy", async () => {
    await db.exec(
      "insert into storage.objects(bucket_id) values('nextup-premium'),('other');set role authenticated;",
    );
    try {
      expect(
        (
          await db.query<{ bucket_id: string }>(
            "select bucket_id from storage.objects",
          )
        ).rows.every((row) => row.bucket_id !== "nextup-premium"),
      ).toBe(true);
    } finally {
      await db.exec("reset role;truncate storage.objects;");
    }
  });
  it("reports captured gross revenue without double counting", async () => {
    const id = await order();
    await apply(id);
    await apply(id);
    const r = await db.query<{
      payment_admin_metrics: {
        successful_payments: number;
        gross_revenue_paise: number;
      };
    }>("select payment_admin_metrics('test')");
    expect(r.rows[0].payment_admin_metrics).toMatchObject({
      successful_payments: 1,
      gross_revenue_paise: 9900,
    });
  });
});
