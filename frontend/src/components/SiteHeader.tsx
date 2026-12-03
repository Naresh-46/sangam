'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';

export function SiteHeader({ area }: { area: 'public' | 'admin' | 'organization' | 'consumer' }) {
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  const logout = async () => {
    await fetch('/api/session/logout', { method: 'POST' });
    router.replace('/');
    router.refresh();
  };

  if (area === 'public') {
    const links = [
      { href: '/', label: 'Home' },
      { href: '/#verify', label: 'Verify Medicine' },
      { href: '/medicine-info', label: 'Medicine Information' },
      { href: '/regulations', label: 'Drug Regulations' },
      { href: '/about', label: 'About' },
    ];
    return (
      <header className="hc-topbar">
        <div className="hc-topbar-inner">
          <Link className="hc-brand" href="/" onClick={() => setMenuOpen(false)}>
            <span className="hc-brand-mark" aria-hidden="true">Rx</span>
            <span className="hc-brand-text">
              <span className="hc-brand-name">ANATA Verify</span>
              <span className="hc-brand-sub">Medicine Verification &amp; Info</span>
            </span>
          </Link>
          <button
            type="button"
            className="hc-menu-btn"
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
          <nav className={`hc-nav${menuOpen ? ' open' : ''}`} aria-label="Main navigation">
            {links.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={pathname === item.href ? 'active' : undefined}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </Link>
            ))}
            <Link className="hc-nav-portal" href="/login" onClick={() => setMenuOpen(false)}>
              Partner Sign In
            </Link>
          </nav>
        </div>
      </header>
    );
  }

  return (
    <header className={`topbar${menuOpen ? ' nav-open' : ''}`}>
      <Link className="brand" href="/" onClick={() => setMenuOpen(false)}>
        <span className="brand-mark">A</span>
        <span>ANATA<small>MEDICINE TRACEABILITY</small></span>
      </Link>
      <button
        type="button"
        className="site-menu-toggle"
        aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
      </button>
      <nav aria-label="Main navigation">
        {area === 'organization' && (
          <>
            <Link href="/workspace" onClick={() => setMenuOpen(false)}>Inventory</Link>
            <a href="/workspace#incoming-transfers" onClick={() => setMenuOpen(false)}>Incoming transfers</a>
          </>
        )}
        {area === 'consumer' && (
          <Link href="/" onClick={() => setMenuOpen(false)}>Public lookup</Link>
        )}
        <button className="signout" onClick={logout}>Sign out</button>
      </nav>
    </header>
  );
}
