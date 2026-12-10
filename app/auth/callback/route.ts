import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeReturnPath } from "@/lib/payments/core";
export async function GET(request: Request) {
  const url = new URL(request.url); const code = url.searchParams.get("code"); const client = await createSupabaseServerClient();
  if (client && code) { const { error } = await client.auth.exchangeCodeForSession(code); if (!error) return NextResponse.redirect(new URL(safeReturnPath(url.searchParams.get("next")), url.origin)); }
  return NextResponse.redirect(new URL("/auth?error=invalid_link&next=/premium", url.origin));
}
