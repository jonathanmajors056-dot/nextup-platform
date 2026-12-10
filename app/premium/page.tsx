import { Shell } from "@/components/Shell";
import { PremiumCheckout, type Material } from "@/components/PremiumCheckout";
import { assertCheckoutEnabled, paymentMode } from "@/lib/payments/core";
import {
  paymentUser,
  publishedMaterials,
  purchaseHistory,
} from "@/lib/payments/service";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "NextUp Exam Pass | ₹99 once",
  description:
    "Preview NextUp question banks and unlock the published exam preparation library with one ₹99 payment.",
};
export default async function PremiumPage() {
  let materials: Material[] = [];
  let history = null;
  let signedIn = false;
  let ready = false;
  let mode = "test";
  try {
    mode = paymentMode();
  } catch {
    /* fail closed */
  }
  try {
    materials = (await publishedMaterials()) as Material[];
  } catch {
    /* Never sell an unavailable library. */
  }
  try {
    const user = await paymentUser();
    signedIn = true;
    history = await purchaseHistory(user.id);
  } catch {
    /* Private account/configuration details stay on the server. */
  }
  try {
    assertCheckoutEnabled();
    ready = materials.length > 0;
  } catch {
    /* Disabled until account, credentials and content are ready. */
  }
  return (
    <Shell>
      <main className="main premium-page">
        <PremiumCheckout
          signedIn={signedIn}
          ready={ready}
          mode={mode}
          materials={materials}
          initialHistory={history}
        />
      </main>
    </Shell>
  );
}
