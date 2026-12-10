# NextUp Razorpay launch

## Product and release gate

The Exam Pass is one ₹99 INR payment (9900 paise) for the published exam library. It is not a subscription. `/premium`, `/add`, and `/discover` present the same one-time offer. Existing opportunities, saved items, AI and news routes remain available.

Checkout defaults to disabled. Do not enable live checkout until the hosted migration, private content upload, account authentication, Razorpay test checkout and webhook delivery have all been verified. Local fixture tests cannot verify merchant activation, actual payment-method availability or hosted service capacity.

## Configuration

Set these through Vercel environment settings, never Git or chat:

| Variable | Environment and purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Existing Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Existing public auth key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only database and private storage access |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Distributed limits; payment endpoints fail closed in production without them |
| `ADMIN_REVIEW_KEY` | Existing protected admin session |
| `CRON_SECRET` | Bearer authentication for reconciliation and expiry jobs |
| `RAZORPAY_MODE` | `test` during verification; `live` only after activation |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Matching mode keys from the merchant dashboard |
| `RAZORPAY_WEBHOOK_SECRET` | Independent high-entropy secret configured on the matching webhook |
| `RAZORPAY_WEBHOOK_SECRET_PREVIOUS` | Optional during webhook-secret rotation and retries |
| `PAYMENTS_ENABLED` | `false` until preflight and test payment pass; `true` enables checkout |
| `RAZORPAY_LIVE_APPROVED` | `false` until merchant activation and end-to-end tests are verified |

Use separate Supabase projects, Redis credentials, Razorpay test keys and webhook endpoints in preview and production. Live checkout is rejected in Vercel previews. No additional public checkout key is necessary: the order endpoint returns only the public Razorpay key ID.

Pull environment variables only into ignored `.env.local` files. Environment changes apply to new deployments, so redeploy after changing them.

## Database and content

1. Apply `supabase/migrations/20261210_payments.sql` using the existing Supabase migration workflow or SQL editor. This is an additive, versioned migration; run it once. It creates no entitlement for an existing user and deletes no application records.
2. The migration adds payment orders, payment attempts, account entitlements, completed webhook events, a durable webhook inbox and premium material metadata. New tables enforce row-level security. Only the service role can record payments and issue access.
3. The `nextup-premium` bucket must remain private. A restrictive Storage policy prevents browser roles from accessing this bucket even if a legacy permissive policy exists. Full PDFs must never be placed in `public/` or committed as public assets.
4. Publish the existing original question banks from their PDF directory:

   ```powershell
   npm run payments:publish -- "C:\path\to\question-bank-pdfs"
   ```

   `content/exam-materials.json` lists the four initial assets. Uploads use immutable content hashes, verify checksums and publish metadata only after upload succeeds. Re-running does not delete existing objects. Review the material titles, previews and support contact before opening sales. The initial assets contain questions, not solutions or PYQs; the product makes no claim that unpublished notes or PYQs are included.

5. Configure Supabase Auth Site URL and allowed redirect URLs for `https://<production-domain>/auth/callback` and the intended test deployment. Confirm email delivery and rate limits. A verified email account is required for purchase; the old anonymous workspace cookie never grants premium access.
6. Run `npm run payments:check`. It checks required keys, private storage, published materials, migration RPCs and read-only Razorpay API authentication. It does not create a charge or certify a successful checkout.

## Razorpay account activation and webhook

1. Sign in to the merchant's Razorpay dashboard. Complete the activation checklist shown for the actual business type, including identity/KYC, business details, bank verification and any requested website verification. Do not substitute another merchant or invent verification details.
2. Add the production website, clear product description, one-time ₹99 price, contact information, terms, privacy and refund support pages. Confirm the support address belongs to the operator.
3. In **Test mode**, open **Account & Settings → API Keys → Generate Key**. Store both keys securely in the test environment.
4. Open **Account & Settings → Webhooks** and add `https://<deployment-domain>/api/payments/webhook`. Use the same independently generated webhook secret as the environment variable. Subscribe to `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid` and `refund.processed`. A preview webhook must be publicly reachable; use a dedicated staging endpoint if preview protection blocks Razorpay. Do not disable production security protections just to receive test traffic.
5. Configure **Payment Capture → Auto-capture all payments** in the merchant dashboard. The application never unlocks on `authorized` alone and never manually charges or captures a payment. If automatic capture is not confirmed, leave checkout disabled. Late authorizations must also be covered by the capture configuration.
6. Enable test checkout, complete successful, failed and cancelled test-mode flows, and confirm callback, provider fetch, durable webhook processing, receipt, private download and account restoration. Verify a refund removes access and a delayed event cannot regrant it. Check webhook delivery logs and retry a captured event.
7. After Razorpay approves live activation and the tests pass, generate **Live mode** keys and configure a separate live webhook/secret. Set `RAZORPAY_MODE=live`, `RAZORPAY_LIVE_APPROVED=true` and `PAYMENTS_ENABLED=true` only on the verified production project, then stage and promote the tested production build. A real payment is a separate owner-authorized action; none is initiated by this implementation workflow.

## Recovery and monitoring

- Multiple checkout requests from one account reserve the same database order; Razorpay permits retries on that order until it is paid. The server always enforces amount and currency.
- If an order-create response times out, the application preserves its receipt and looks it up through the Orders API. It does not create another order blindly. If Razorpay never created that order, support must verify absence before marking the local creation as failed and allowing a new creation attempt.
- Valid webhooks are persisted before a successful acknowledgment. Background processing fetches current provider state. Reconciliation recovers interrupted processing. Duplicate callbacks, events and payment IDs cannot create extra entitlements.
- Sign in with the purchase account and use **Restore purchase** after a missed callback or device change. Do not create a second account or pay again for a pending debit.
- `/admin/payments` requires the existing admin session. It shows mode, captured gross revenue, refunds, failed attempts, pending orders, active premium users, recent orders, pending webhooks and reconciliation errors. Conversion is explicitly account checkout conversion, not visitor conversion.
- The daily Vercel reconciliation job has a bounded batch and time budget. It supplements webhooks and on-demand restoration. Before a large launch, measure backlog drain and increase reconciliation frequency within the Vercel plan, or add a durable worker. Alert on pending webhook age, reconciliation errors, 5xx responses, elevated latency and rate-limit service failures.
- Historical orders created under a rotated Razorpay key/account require reconciliation with the original account; the application fails closed rather than querying an unrelated merchant. Preserve old account access during key rotations.

## Validation and launch checklist

- [ ] Hosted SQL migration applied and RLS/Storage restrictions checked with real anon and user credentials.
- [ ] All four PDFs uploaded privately and their checksums verified.
- [ ] Correct project, production domain and support contact verified.
- [ ] Supabase sign-in email delivers and returns to the purchase.
- [ ] Successful, failed, cancelled and interrupted Razorpay test checkout verified.
- [ ] Invalid signature, amount/currency tampering and cross-user access rejected.
- [ ] Duplicate callback/webhook and delayed authorization verified.
- [ ] Captured payment unlocks; full refund revokes; restore works on another device.
- [ ] Admin totals match Razorpay test transactions; reconciliation backlog drains.
- [ ] Mobile checkout tested on a real Android/iOS device, including UPI app switching.
- [ ] Production build, lint, type checks, tests and dependency audit pass.
- [ ] Staged load test passes at the expected arrival rate; Supabase and Upstash limits/budget reviewed.
- [ ] Live activation, auto-capture configuration and live webhook verified by the merchant owner.

Fifty thousand potential students is an audience estimate, not a measured concurrent capacity. The implementation uses pooled Supabase HTTP clients, database uniqueness/transactions, indexed queries, private storage downloads and distributed rate limiting. Do not claim a 50,000-user capacity certification without hosted load evidence.

## Official references

- [Razorpay Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/)
- [Razorpay webhook validation and duplicates](https://razorpay.com/docs/webhooks/validate-test/)
- [Razorpay capture settings](https://razorpay.com/docs/payments/payments/capture-settings/)
- [Razorpay order receipt lookup](https://razorpay.com/docs/api/orders/fetch-all/)
- [Vercel environment variables](https://vercel.com/docs/environment-variables)
- [Vercel Cron authorization and limits](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
