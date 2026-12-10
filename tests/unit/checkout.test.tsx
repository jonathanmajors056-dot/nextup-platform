// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PremiumCheckout } from "@/components/PremiumCheckout";
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
const materials = [
  {
    id: "math",
    title: "Math II question bank",
    subject: "M2",
    description: "60 questions",
    preview_questions: ["Find the roots of 8i"],
  },
];
let options: ConstructorParameters<NonNullable<Window["Razorpay"]>>[0];
let failure: () => void;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  window.Razorpay = class {
    constructor(o: typeof options) {
      options = o;
    }
    open() {}
    on(_event: string, handler: () => void) {
      failure = handler;
    }
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function mount() {
  render(
    <PremiumCheckout
      signedIn
      ready
      mode="test"
      materials={materials}
      initialHistory={null}
    />,
  );
}
function result(data: unknown) {
  return Promise.resolve(Response.json(data));
}
it("provides previews without granting paid downloads", () => {
  mount();
  fireEvent.click(screen.getByText("Preview free questions"));
  expect(screen.getByText("Find the roots of 8i")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
});
it("unlocks only after the verification endpoint confirms access", async () => {
  mount();
  vi.mocked(fetch).mockImplementation((url) =>
    result(
      String(url).endsWith("orders")
        ? {
            key: "rzp_test_fixture",
            order_id: "order_fixture",
            amount: 9900,
            currency: "INR",
            name: "NextUp",
            description: "Pass",
          }
        : { access: true, order: null, attempts: [] },
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock premium for ₹99" }),
  );
  await waitFor(() => expect(options).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
  options.handler({
    razorpay_order_id: "order_fixture",
    razorpay_payment_id: "pay_fixture",
    razorpay_signature: "fixture",
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy(),
  );
});
it("keeps content locked when client success fails server verification", async () => {
  mount();
  vi.mocked(fetch).mockImplementation((url) =>
    String(url).endsWith("orders")
      ? result({ order_id: "order_fixture", amount: 9900, currency: "INR" })
      : Promise.resolve(
          Response.json({ error: "Invalid signature" }, { status: 400 }),
        ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock premium for ₹99" }),
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  options.handler({
    razorpay_order_id: "order_fixture",
    razorpay_payment_id: "pay_fixture",
    razorpay_signature: "bad",
  });
  await waitFor(() =>
    expect(screen.getByText(/Invalid signature/)).toBeTruthy(),
  );
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
});
it("handles cancellation and makes restore available", async () => {
  mount();
  vi.mocked(fetch).mockImplementation(() =>
    result({ order_id: "order_fixture", amount: 9900, currency: "INR" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock premium for ₹99" }),
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  options.modal.ondismiss();
  await waitFor(() => expect(screen.getByText("Checkout closed")).toBeTruthy());
  expect(
    (
      screen.getByRole("button", {
        name: "Restore purchase",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});
it("handles failed attempts without unlocking", async () => {
  mount();
  vi.mocked(fetch).mockImplementation(() =>
    result({ order_id: "order_fixture", amount: 9900, currency: "INR" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Unlock premium for ₹99" }),
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  failure();
  await waitFor(() =>
    expect(screen.getByText("Payment needs attention")).toBeTruthy(),
  );
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
});
it("restores a returning account’s access", async () => {
  mount();
  vi.mocked(fetch).mockImplementation(() =>
    result({ access: true, order: null, attempts: [] }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Restore purchase" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy(),
  );
});
