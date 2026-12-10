import { Shell } from "@/components/Shell";
import { AdminConsole } from "@/components/AdminConsole";
import { listReview } from "@/lib/store";
import { listProviders } from "@/lib/providers";
import { NewsAdminPanel } from "@/components/NewsAdminPanel";
import { listNewsProviders, listNewsReview } from "@/lib/news";
import { getLaunchReadiness } from "@/lib/launch-readiness";
import { LaunchReadiness } from "@/components/LaunchReadiness";
import { headers } from "next/headers";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const request = new Request("https://nextup.invalid/admin", { headers: await headers() });
  const allowed = process.env.ADMIN_REVIEW_KEY ? !requireAdmin(request) : process.env.NODE_ENV !== "production";
  if (!allowed) return <Shell><main className="main"><h1>Admin access</h1><p>Unlock the admin session before viewing review queues or payment records.</p><AdminConsole initialReview={[]} initialProviders={[]} /></main></Shell>;
  const [review, newsReview] = await Promise.all([listReview(), listNewsReview()]);
  return <Shell><main className="main"><div className="admin-header"><div><div className="eyebrow">Operations</div><h1 style={{ fontSize: "clamp(34px, 5vw, 52px)", marginBottom: 12 }}>Review the signal.</h1><p>Turn scattered opportunity messages into clean, trusted listings. Nothing reaches students until an admin approves it.</p><Link className="button button-secondary" href="/admin/payments">Payment monitoring</Link></div></div><LaunchReadiness readiness={await getLaunchReadiness()} /><AdminConsole initialReview={review} initialProviders={listProviders()} /><NewsAdminPanel initialProviders={listNewsProviders()} initialReview={newsReview} /></main></Shell>;
}
