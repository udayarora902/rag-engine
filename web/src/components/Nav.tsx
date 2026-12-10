'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Ask' },
  { href: '/documents', label: 'Documents' },
  { href: '/evals', label: 'Evals' },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="nav">
      {LINKS.map((l) => {
        const current = l.href === '/' ? path === '/' : path.startsWith(l.href);
        return (
          <Link key={l.href} href={l.href} className="nav-link" aria-current={current ? 'page' : undefined}>
            <span className="hl-line">{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
