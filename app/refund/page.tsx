import { Shell } from "@/components/Shell";
import Link from "next/link";
export default function RefundPage() {
  return (
    <Shell>
      <main className="main legal-page">
        <h1>Payments and refund support</h1>
        <p>
          The NextUp Exam Pass costs ₹99 INR once. It unlocks the published exam
          library listed at checkout. It does not renew automatically.
        </p>
        <h2>Payment pending or access missing</h2>
        <p>
          Sign in using the account used at checkout and choose Restore purchase
          on the premium page. If money was debited, avoid another payment while
          confirmation is pending.
        </p>
        <h2>Request a payment review</h2>
        <p>
          For a duplicate debit, incorrect payment or inaccessible material,
          email{" "}
          <a href="mailto:tajfaizan254@gmail.com?subject=NextUp%20payment%20support">
            tajfaizan254@gmail.com
          </a>{" "}
          with your order or payment reference and account email. Do not send
          card numbers, OTPs or passwords. Support will check the payment record
          and explain the outcome and any applicable refund.
        </p>
        <p>
          Approved refunds are returned through the original payment method.
          Processing time depends on Razorpay and your bank. A full refund
          removes the associated premium access.
        </p>
        <Link className="button button-secondary" href="/premium">
          Back to exam library
        </Link>
      </main>
    </Shell>
  );
}
