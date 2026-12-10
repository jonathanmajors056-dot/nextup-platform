import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "ADMIN_REVIEW_KEY",
  "CRON_SECRET",
];
const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length) {
  console.error(`Missing payment configuration: ${missing.join(", ")}`);
  process.exit(1);
}
const mode = process.env.RAZORPAY_MODE || "test";
if (
  !["test", "live"].includes(mode) ||
  !process.env.RAZORPAY_KEY_ID.startsWith(`rzp_${mode}_`)
) {
  console.error("Razorpay mode/key mismatch.");
  process.exit(1);
}
if (mode === "live" && process.env.RAZORPAY_LIVE_APPROVED !== "true") {
  console.error(
    "Live activation and test verification have not been approved.",
  );
  process.exit(1);
}
try {
  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data: bucket, error } = await db.storage.getBucket("nextup-premium");
  if (error || !bucket || bucket.public)
    throw new Error("Premium bucket is missing or public.");
  const { data: materials, error: materialError } = await db
    .from("premium_materials")
    .select("id")
    .eq("published", true);
  if (materialError || !materials?.length)
    throw new Error("No published premium content.");
  const { error: rpcError } = await db.rpc("payment_admin_metrics", {
    p_mode: mode,
  });
  if (rpcError) throw new Error("Payment migration is incomplete.");
  const authorization = Buffer.from(
    `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`,
  ).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1/orders?count=1", {
    headers: { Authorization: `Basic ${authorization}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Razorpay credential verification failed.");
  console.log(
    `Payment infrastructure preflight passed in ${mode} mode. Checkout enabled: ${process.env.PAYMENTS_ENABLED === "true"}. This does not certify merchant activation or a successful payment test.`,
  );
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Payment preflight failed.",
  );
  process.exitCode = 1;
}
