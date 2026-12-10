"use client";

import Link from "next/link";
import type { Route } from "next";
import { usePathname } from "next/navigation";

const navigation = [
  { href: "/", label: "Discover" },
  { href: "/ai", label: "NextUp AI" },
  { href: "/newsportal", label: "NewsPortal" },
  { href: "/premium", label: "Exam Pass ₹99" },
  { href: "/groups", label: "Groups" },
  { href: "/saved", label: "Saved" },
  { href: "/admin", label: "Admin" },
  { href: "/auth", label: "Account" },
] as const;

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const purchasePage = ["/premium", "/add", "/discover", "/auth", "/refund"].some((path) => pathname.startsWith(path));
  return (
    <div className={`shell${pathname.startsWith("/add") ? " subscription-shell" : ""}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" href="/">
            <span className="brand-mark">N</span>
            <span>NextUp</span>
          </Link>
          <nav className="nav" aria-label="Primary navigation">
            <span className="topbar-status"><i /> Live pilot workspace</span>
            {navigation.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return <Link className={`nav-link${active ? " active" : ""}`} href={item.href as Route} aria-current={active ? "page" : undefined} key={item.href}>{item.label}</Link>;
            })}
          </nav>
        </div>
      </header>
      <div id="main-content">{children}</div>
      {!purchasePage && <div className="demo-badge" role="status"><i /> Pilot workspace · source review enabled</div>}
    </div>
  );
}
