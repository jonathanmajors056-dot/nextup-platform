import { expect, test } from "@playwright/test";
test("one-time price, restore path and mobile layout", async ({ page }) => {
  await page.goto("/premium");
  await expect(
    page.getByRole("heading", { name: "Prepare with a clear plan." }),
  ).toBeVisible();
  await expect(
    page.getByText("No recurring billing. No automatic renewal."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Already purchased? Sign in" }),
  ).toHaveAttribute("href", "/auth?next=/premium");
  await page.getByRole("link",{name:"Sign in to unlock for ₹99"}).click({trial:true});
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({path:test.info().outputPath("premium.png"),fullPage:true});
});
test("legacy subscription routes use one-time exam pass", async ({ page }) => {
  for (const path of ["/add", "/discover"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Prepare with a clear plan." }),
    ).toBeVisible();
    await expect(page.getByText("/month", { exact: false })).toHaveCount(0);
  }
});
test("premium downloads, admin metrics and cron fail closed", async ({
  request,
}) => {
  for (const path of [
    "/api/premium/math",
    "/api/admin/payments",
    "/api/payments/reconcile",
  ]) {
    const r = await request.get(path);
    expect([401, 403, 503]).toContain(r.status());
    expect(await r.text()).not.toContain("signedUrl");
  }
});
test("cross-origin order attempts cannot reach checkout", async ({
  request,
}) => {
  const r = await request.post("/api/payments/orders", {
    headers: { origin: "https://attacker.example" },
    data: { product_id: "nextup-exam-pass", amount: 1 },
  });
  expect(r.status()).toBe(403);
});
test("free opportunity feed remains available", async ({ page, request }) => {
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "N NextUp", exact: true }),
  ).toBeVisible();
  const r = await request.get("/api/opportunities");
  expect(r.ok()).toBe(true);
});
test("admin review data requires authentication",async({page})=>{await page.goto("/admin");await expect(page.getByRole("heading",{name:"Admin access",exact:true})).toBeVisible();await expect(page.getByRole("heading",{name:"Review the signal."})).toHaveCount(0);});
