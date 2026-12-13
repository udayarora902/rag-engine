"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ViewTransition } from "react";

const LINKS = [
  { href: "/", label: "How it works", short: "How" },
  { href: "/ask", label: "Ask" },
  { href: "/documents", label: "Documents" },
  { href: "/evals", label: "Evals" },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="nav">
      {LINKS.map((l) => {
        const current = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className="nav-link"
            aria-current={current ? "page" : undefined}
          >
            <span className="hl-line">
              {"short" in l ? (
                <>
                  <span className="hide-narrow">{l.label}</span>
                  <span className="show-narrow">{l.short}</span>
                </>
              ) : (
                l.label
              )}
              {/* One mark shared across pages: on navigation it slides to the new current link. */}
              {current && (
                <ViewTransition name="nav-mark">
                  <span className="nav-mark" aria-hidden="true" />
                </ViewTransition>
              )}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
