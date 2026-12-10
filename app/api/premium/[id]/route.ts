import {
  entitlement,
  checked,
  paymentDb,
  paymentFailure,
  paymentResponse,
  paymentUser,
} from "@/lib/payments/service";
import { PaymentError } from "@/lib/payments/core";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await paymentUser();
    const limited = await enforceRateLimit(
      request,
      "paymentDownloads",
      user.id,
      true,
    );
    if (limited) return limited;
    if (!(await entitlement(user.id)))
      throw new PaymentError(
        403,
        "premium_required",
        "A verified purchase is required to download this material.",
      );
    const id = (await context.params).id;
    if (!/^[a-z0-9-]{1,80}$/.test(id))
      throw new PaymentError(404, "material", "Material not found.");
    const item = checked(
      await paymentDb()
        .from("premium_materials")
        .select("storage_path")
        .eq("id", id)
        .eq("published", true)
        .maybeSingle(),
    );
    if (!item || typeof item.storage_path !== "string")
      throw new PaymentError(404, "material", "Material not found.");
    const bucket = checked(
      await paymentDb().storage.getBucket("nextup-premium"),
    );
    if (!bucket || bucket.public)
      throw new PaymentError(
        503,
        "storage_privacy",
        "Downloads are temporarily unavailable.",
      );
    const data = checked(
      await paymentDb()
        .storage.from("nextup-premium")
        .createSignedUrl(item.storage_path, 60, { download: true }),
    );
    if (!data)
      throw new PaymentError(
        503,
        "download",
        "Download temporarily unavailable.",
      );
    return paymentResponse({ url: data.signedUrl, expires_in: 60 });
  } catch (error) {
    return paymentFailure(error);
  }
}
