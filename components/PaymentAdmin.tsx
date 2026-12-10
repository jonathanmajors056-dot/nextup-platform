"use client";
import { useState } from "react";
type Dashboard = {
  mode: string;
  metrics: Record<string, number>;
  pending_webhooks: number;
  recent: {
    id: string;
    receipt: string;
    status: string;
    created_at: string;
    reconciled_at: string | null;
    reconciliation_error: boolean;
  }[];
};
export function PaymentAdmin() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function load(reconcile = false) {
    setBusy(true);
    setMessage("");
    try {
      if (reconcile) {
        const r = await fetch("/api/admin/payments", { method: "POST" });
        if (!r.ok) throw new Error((await r.json()).error);
      }
      const r = await fetch("/api/admin/payments", { cache: "no-store" });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      setDashboard(data);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Dashboard unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }
  const m = dashboard?.metrics;
  return (
    <section className="card premium-history">
      <h1>Payment monitoring</h1>
      <p>
        Sign in through the existing admin panel, then load the payment
        dashboard. Test and live figures are separated.
      </p>
      <div className="button-row">
        <button
          className="button button-primary"
          disabled={busy}
          onClick={() => load()}
        >
          Load payment dashboard
        </button>
        <button
          className="button button-secondary"
          disabled={busy}
          onClick={() => load(true)}
        >
          Reconcile next 3 orders
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {dashboard && m && (
        <>
          <p>
            Mode: <strong>{dashboard.mode}</strong>
          </p>
          <div className="payment-admin-grid">
            {[
              ["Successful payments", m.successful_payments],
              ["Gross revenue", `₹${m.gross_revenue_paise / 100}`],
              ["Refunds", `₹${m.refunded_paise / 100}`],
              ["Failed attempts", m.failed_attempts],
              ["Pending orders", m.pending_orders],
              ["Premium users", m.premium_users],
              [
                "Account checkout conversion",
                m.checkout_accounts
                  ? `${((100 * m.premium_users) / m.checkout_accounts).toFixed(1)}%`
                  : "0%",
              ],
              ["Reconciliation errors", m.reconciliation_errors],
              ["Never reconciled", m.unreconciled_orders],
              ["Pending webhooks", dashboard.pending_webhooks],
            ].map(([label, value]) => (
              <article className="card" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </article>
            ))}
          </div>
          <p>
            Conversion means accounts with active access divided by accounts
            that started an order. It does not measure all visitors.
          </p>
          <div className="payment-table-wrap">
            <table className="payment-table">
              <thead>
                <tr>
                  <th>Receipt</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Last reconciliation</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.recent.map((row) => (
                  <tr key={row.id}>
                    <td>{row.receipt}</td>
                    <td>{row.status}</td>
                    <td>{row.created_at}</td>
                    <td>
                      {row.reconciliation_error
                        ? "Needs attention"
                        : row.reconciled_at || "Pending"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
