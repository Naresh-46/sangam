import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { PublicFooter } from "@/components/PublicFooter";

export default function AboutPage() {
  return (
    <div className="hc-shell">
      <SiteHeader area="public" />
      <main className="hc-container">
        <section className="hc-hero" style={{ marginBottom: "1.5rem" }}>
          <div className="hc-eyebrow">About the Platform</div>
          <h1 style={{ fontSize: "1.85rem" }}>Transparent Medicine Verification &amp; Education</h1>
          <p className="hc-hero-lead" style={{ marginBottom: 0 }}>
            ANATA helps consumers, pharmacists, and healthcare workers check medicine identifiers against registered manufacturing and batch records, review active recalls, and access reliable drug and regulatory references.
          </p>
        </section>

        <div className="hc-grid-2">
          <div className="hc-card">
            <h2 className="hc-card-title">Strict Data Integrity Principles</h2>
            <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem", color: "#334155", fontSize: "0.92rem", lineHeight: 1.65 }}>
              <li>A QR code is an identifier, not independent proof of physical authenticity.</li>
              <li>Batches are marked <strong>Verified</strong> only when they match a registered record from an authorized manufacturer without expiry, recall, or mismatch flags.</li>
              <li>Unknown identifiers always return <strong>Medicine record not found</strong> — we never fabricate verified results.</li>
              <li>Development sample records are explicitly labeled as demonstration records.</li>
            </ul>
          </div>

          <div className="hc-card">
            <h2 className="hc-card-title">Information Sources &amp; Attribution</h2>
            <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem", color: "#334155", fontSize: "0.92rem", lineHeight: 1.65 }}>
              <li><strong>Registered Medicine Database:</strong> PostgreSQL registry &amp; manufacturer-submitted batch metadata (with optional Hyperledger Fabric ledger verification).</li>
              <li><strong>Educational Drug Profiles:</strong> Wikipedia REST/Action APIs and Wikidata (clearly labeled as educational only).</li>
              <li><strong>Regulatory Guidance:</strong> Indian statutory portals including CDSCO, India Code (Drugs and Cosmetics Act, 1940), MoHFW, and IPC/PvPI.</li>
            </ul>
          </div>
        </div>

        <div className="hc-card" style={{ marginTop: "1.25rem" }}>
          <h2 className="hc-card-title">Explore ANATA</h2>
          <p className="hc-card-desc">
            Verify a batch right now, look up medicine usage and safety details, or read Indian drug laws in plain language.
          </p>
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
            <Link className="hc-btn-primary" style={{ textDecoration: "none" }} href="/">
              Verify a Medicine
            </Link>
            <Link className="hc-btn-outline" href="/medicine-info">
              Medicine Information
            </Link>
            <Link className="hc-btn-outline" href="/regulations">
              Drug Regulations in India
            </Link>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
