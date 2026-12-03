import Link from "next/link";

export function PublicFooter() {
  return (
    <footer className="hc-footer">
      <div className="hc-footer-inner">
        <div>
          <strong>ANATA Medicine Verification</strong> — Public medicine batch verification,
          educational reference, and Indian pharmaceutical regulatory guidance.
        </div>
        <div className="hc-footer-links">
          <Link href="/">Verify Medicine</Link>
          <Link href="/medicine-info">Medicine Information</Link>
          <Link href="/regulations">Drug Regulations (India)</Link>
          <Link href="/about">About &amp; Data Sources</Link>
        </div>
      </div>
    </footer>
  );
}
