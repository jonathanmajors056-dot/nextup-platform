import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const sourceDir = process.argv[2];
if (!sourceDir) {
  console.error(
    "Usage: node scripts/publish-exam-materials.mjs <PDF directory>",
  );
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Supabase server credentials are missing.");
  process.exit(1);
}
const db = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
try {
  const { data: bucket, error: bucketError } =
    await db.storage.getBucket("nextup-premium");
  if (bucketError || !bucket || bucket.public)
    throw new Error(
      "Private bucket is not ready. Apply the payment migration first.",
    );
  const items = JSON.parse(readFileSync("content/exam-materials.json", "utf8"));
  for (const item of items) {
    const file = path.resolve(sourceDir, item.file);
    const root = path.resolve(sourceDir) + path.sep;
    if (!file.startsWith(root)) throw new Error("Invalid source path.");
    const bytes = readFileSync(file);
    if (bytes.subarray(0, 5).toString() !== "%PDF-")
      throw new Error("Expected a PDF.");
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 20);
    const storagePath = `${item.id}/${hash}.pdf`;
    const { error: uploadError } = await db.storage
      .from("nextup-premium")
      .upload(storagePath, bytes, {
        contentType: "application/pdf",
        upsert: false,
      });
    if (
      uploadError &&
      uploadError.statusCode !== "409" &&
      uploadError.statusCode !== "400"
    )
      throw new Error("Private upload failed.");
    // Verify the object exists even if an idempotent rerun encountered a duplicate.
    const { data: stored, error: readError } = await db.storage
      .from("nextup-premium")
      .download(storagePath);
    if (readError || !stored)
      throw new Error("Uploaded PDF could not be verified.");
    const uploaded = Buffer.from(await stored.arrayBuffer());
    if (
      createHash("sha256").update(uploaded).digest("hex") !==
      createHash("sha256").update(bytes).digest("hex")
    )
      throw new Error("PDF checksum mismatch.");
    const { error } = await db
      .from("premium_materials")
      .upsert(
        {
          id: item.id,
          title: item.title,
          subject: item.subject,
          description: item.description,
          preview_questions: item.preview_questions,
          storage_path: storagePath,
          published: true,
        },
        { onConflict: "id" },
      );
    if (error) throw new Error("Material publication failed.");
    console.log(`Published ${item.id} to private storage.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Publication failed.");
  process.exitCode = 1;
}
