import { Shell } from "@/components/Shell";
import { AuthForm } from "@/components/AuthForm";

export const dynamic = "force-dynamic";

export default function AuthPage() {
  return <Shell><main className="main auth-main"><section className="auth-card card"><div className="eyebrow">Your NextUp account</div><h1>Keep your access with you.</h1><p className="auth-intro">Sign in to restore purchases and saved opportunities across devices. A secure email link brings you back to your purchase.</p><AuthForm enabled={Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)} /></section></main></Shell>;
}
