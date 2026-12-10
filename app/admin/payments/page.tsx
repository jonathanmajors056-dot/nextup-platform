import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Shell } from "@/components/Shell";
import { PaymentAdmin } from "@/components/PaymentAdmin";
import { requireAdmin } from "@/lib/admin-auth";
export const dynamic = "force-dynamic";
export default async function PaymentsAdminPage() {
  const request = new Request("https://nextup.invalid/admin/payments", {
    headers: await headers(),
  });
  if (!process.env.ADMIN_REVIEW_KEY || requireAdmin(request))
    redirect("/admin");
  return (
    <Shell>
      <main className="main">
        <PaymentAdmin />
      </main>
    </Shell>
  );
}
