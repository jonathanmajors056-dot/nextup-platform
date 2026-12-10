"use client";
import Link from "next/link";
import { useState } from "react";
type Callback = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type Attempt = {
  payment_id: string;
  status: string;
  amount_refunded: number;
  purchased_at: string | null;
};
type History = {
  access: boolean;
  order: {
    receipt: string;
    status: string;
    razorpay_order_id: string | null;
  } | null;
  attempts: Attempt[];
};
export type Material = {
  id: string;
  title: string;
  subject: string;
  description: string;
  preview_questions: unknown;
};
type Options = {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  prefill: { email: string };
  handler: (data: Callback) => void;
  modal: { ondismiss: () => void };
  theme: { color: string };
  retry: { enabled: boolean };
};
declare global {
  interface Window {
    Razorpay?: new (options: Options) => {
      open: () => void;
      on: (event: string, handler: () => void) => void;
    };
  }
}
let scriptPromise: Promise<void> | undefined;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return (scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    const fail = () => {
      scriptPromise = undefined;
      script.remove();
      reject(
        new Error("Checkout could not load. Check your connection and retry."),
      );
    };
    const timer = window.setTimeout(fail, 15000);
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timer);
      fail();
    };
    document.head.appendChild(script);
  }));
}
async function api(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "This request could not be completed.");
  return data;
}
export function PremiumCheckout({
  signedIn,
  ready,
  mode,
  materials,
  initialHistory,
}: {
  signedIn: boolean;
  ready: boolean;
  mode: string;
  materials: Material[];
  initialHistory: History | null;
}) {
  const [history, setHistory] = useState(initialHistory);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [outcome, setOutcome] = useState("Payment status");
  const access = history?.access ?? false;
  const product = { product_id: "nextup-exam-pass" };
  async function restore() {
    setBusy(true);
    setMessage("Checking your account’s payment status…");
    try {
      const data: History = await api("/api/payments/restore", product);
      setHistory(data);
      setOutcome(data.access ? "Purchase confirmed" : "Confirmation pending");
      setMessage(
        data.access
          ? "Your verified purchase is restored. Your materials are ready."
          : "No captured purchase is confirmed yet. If money was debited, do not pay again; check back or contact support with your receipt.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Unable to restore purchase.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function confirm(callback: Callback) {
    setBusy(true);
    setOutcome("Confirmation pending");
    setMessage("Verifying your payment securely…");
    try {
      let data: History = await api("/api/payments/verify", callback);
      for (let n = 0; !data.access && n < 5; n++) {
        setMessage("Waiting for payment capture confirmation…");
        await new Promise((resolve) => setTimeout(resolve, 2000));
        data = await api("/api/payments/restore", product);
      }
      setHistory(data);
      setOutcome(data.access ? "Purchase confirmed" : "Confirmation pending");
      setMessage(
        data.access
          ? "Payment verified. Your exam materials are unlocked."
          : "Confirmation is still pending. Use Restore purchase later. Please do not pay again.",
      );
    } catch (error) {
      setMessage(
        `${error instanceof Error ? error.message : "Confirmation is pending."} If money was debited, restore your purchase before retrying.`,
      );
    } finally {
      setBusy(false);
    }
  }
  async function buy() {
    setBusy(true);
    setMessage("Opening secure checkout…");
    setOutcome("Payment status");
    try {
      await loadCheckout();
      const order = await api("/api/payments/orders", product);
      if (order.alreadyPurchased) {
        await restore();
        return;
      }
      if (!window.Razorpay)
        throw new Error("Checkout is unavailable. Please retry.");
      let callbackReceived = false;
      const checkout = new window.Razorpay({
        key: order.key,
        order_id: order.order_id,
        amount: order.amount,
        currency: order.currency,
        name: order.name,
        description: order.description,
        prefill: { email: order.email || "" },
        theme: { color: "#315ce7" },
        retry: { enabled: true },
        handler: (data) => {
          callbackReceived = true;
          void confirm(data);
        },
        modal: {
          ondismiss: () => {
            if (!callbackReceived) {
              setBusy(false);
              setOutcome("Checkout closed");
              setMessage(
                "If money was debited, use Restore purchase before retrying.",
              );
            }
          },
        },
      });
      checkout.on("payment.failed", () => {
        setOutcome("Payment needs attention");
        setMessage(
          "This attempt failed. You can retry in checkout. If money was debited, restore your purchase first.",
        );
      });
      checkout.open();
    } catch (error) {
      setBusy(false);
      setOutcome("Payment needs attention");
      setMessage(
        error instanceof Error ? error.message : "Checkout is unavailable.",
      );
    }
  }
  async function download(id: string) {
    setBusy(true);
    try {
      const data = await api(`/api/premium/${encodeURIComponent(id)}`);
      window.location.assign(data.url);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Download is unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {mode === "test" && (
        <p className="premium-notice" role="note">
          Test environment. Checkout uses simulated payments and does not grant
          a live purchase.
        </p>
      )}
      <section
        className="premium-offer card"
        aria-labelledby="premium-offer-title"
      >
        <div>
          <p className="eyebrow">One payment for your exam library</p>
          <h1 id="premium-offer-title">Prepare with a clear plan.</h1>
          <p>
            Unlock every published question bank and exam preparation material
            in this NextUp library. Preview the questions below before buying.
          </p>
          <ul>
            <li>All published materials listed on this page</li>
            <li>Downloadable PDFs for offline revision</li>
            <li>Account access across devices</li>
          </ul>
          <p className="premium-price">
            ₹99 <span>one-time payment</span>
          </p>
          <p>No recurring billing. No automatic renewal.</p>
        </div>
        <div className="premium-actions">
          {access ? (
            <p className="premium-success" role="status">
              Verified purchase · Access active
            </p>
          ) : signedIn ? (
            <button
              className="button button-primary"
              disabled={busy || !ready || materials.length === 0}
              onClick={buy}
            >
              {busy ? "Please wait…" : "Unlock premium for ₹99"}
            </button>
          ) : (
            <Link className="button button-primary" href="/auth?next=/premium">
              Sign in to unlock for ₹99
            </Link>
          )}
          {signedIn ? (
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={restore}
            >
              Restore purchase
            </button>
          ) : (
            <Link
              className="button button-secondary"
              href="/auth?next=/premium"
            >
              Already purchased? Sign in
            </Link>
          )}
          {!ready && !access && (
            <p>Checkout is being prepared. Free previews remain available.</p>
          )}
          <p>
            Eligible UPI, cards, net banking and other payment methods are shown
            securely by Razorpay.
          </p>
          <p>
            <Link href="/support">Payment support</Link> ·{" "}
            <Link href="/refund">Refund information</Link> ·{" "}
            <Link href="/terms">Terms</Link>
          </p>
        </div>
      </section>
      {message && (
        <section className="premium-notice" aria-live="polite">
          <strong>{outcome}</strong>
          <p>{message}</p>
        </section>
      )}
      <section aria-labelledby="library-title">
        <h2 id="library-title">Your exam library</h2>
        <p>
          {materials.length} published materials. Open a free preview to see the
          level and style of questions.
        </p>
        {!materials.length && (
          <p className="premium-notice">
            The library is being prepared. Purchases will open after materials
            are published.
          </p>
        )}
        <div className="premium-library">
          {materials.map((material) => (
            <article className="card premium-material" key={material.id}>
              <p className="eyebrow">{material.subject}</p>
              <h3>{material.title}</h3>
              <p>{material.description}</p>
              <details>
                <summary>Preview free questions</summary>
                <ol>
                  {Array.isArray(material.preview_questions) &&
                    material.preview_questions.map((question, index) => (
                      <li key={index}>{String(question)}</li>
                    ))}
                </ol>
              </details>
              {access && (
                <button
                  className="button button-primary"
                  disabled={busy}
                  onClick={() => download(material.id)}
                >
                  Download PDF
                </button>
              )}
            </article>
          ))}
        </div>
      </section>
      {signedIn && (
        <section
          className="card premium-history"
          aria-labelledby="purchases-title"
        >
          <h2 id="purchases-title">Purchase history and receipt</h2>
          {history?.order ? (
            <>
              <p>
                Receipt: <strong>{history.order.receipt}</strong>
              </p>
              <p>
                Order: {history.order.razorpay_order_id || "Being confirmed"} ·
                Status: {history.order.status} · ₹99 INR
              </p>
              {history.attempts.map((attempt) => (
                <p key={attempt.payment_id}>
                  {attempt.payment_id} · {attempt.status}
                  {attempt.purchased_at
                    ? ` · ${new Date(attempt.purchased_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`
                    : ""}
                  {attempt.amount_refunded > 0
                    ? ` · Refunded ₹${attempt.amount_refunded / 100}`
                    : ""}
                </p>
              ))}
              <p>
                Keep this receipt for payment support. It is a purchase
                confirmation, not a tax invoice.
              </p>
            </>
          ) : (
            <p>No purchases have been recorded for this account.</p>
          )}
        </section>
      )}
    </>
  );
}
