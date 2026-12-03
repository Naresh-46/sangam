"use client";

import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { PublicFooter } from "@/components/PublicFooter";

type RegulationItem = {
  id: string;
  name: string;
  authority: string;
  summary: string;
  whyItMatters: string;
  officialReferenceLabel: string;
  officialReferenceUrl: string;
};

type RegulationsPayload = {
  country: string;
  title: string;
  disclaimer: string;
  regulations: RegulationItem[];
  sources: string[];
};

export default function DrugRegulationsPage() {
  const [data, setData] = useState<RegulationsPayload | null>(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/regulations", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Unable to load regulations.");
        return res.json() as Promise<RegulationsPayload>;
      })
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load regulations."));
  }, []);

  const filtered = data?.regulations.filter((r) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (
      r.name.toLowerCase().includes(q) ||
      r.authority.toLowerCase().includes(q) ||
      r.summary.toLowerCase().includes(q) ||
      r.whyItMatters.toLowerCase().includes(q) ||
      r.officialReferenceLabel.toLowerCase().includes(q) ||
      r.officialReferenceUrl.toLowerCase().includes(q)
    );
  }) ?? [];

  return (
    <div className="hc-shell">
      <SiteHeader area="public" />
      <main className="hc-container">
        <section className="hc-hero" style={{ marginBottom: "1.5rem" }}>
          <div className="hc-eyebrow">Regulatory Supervision &amp; Consumer Rights</div>
          <h1 style={{ fontSize: "1.85rem" }}>Drug Regulations in India</h1>
          <p className="hc-hero-lead" style={{ marginBottom: "1.1rem" }}>
            Plain-language guide to the statutes, regulatory bodies, prescription schedules, labelling mandates, and anti-counterfeiting rules governing medicines in India.
          </p>
          <input
            type="search"
            className="hc-input"
            style={{ maxWidth: "460px", width: "100%" }}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter regulations (e.g. Schedule H, CDSCO, Expiry, QR, Counterfeit)"
          />
        </section>

        {data && (
          <div className="hc-alert hc-alert-warn" style={{ marginTop: 0, marginBottom: "1.25rem" }}>
            <strong>Educational Notice:</strong> {data.disclaimer} Wikipedia links are for background reading only; use the official references for current legal information.
          </div>
        )}

        {error && <div className="hc-alert hc-alert-error">{error}</div>}

        {!data && !error && <div className="hc-card">Loading Indian drug regulations...</div>}

        {data && (
          <p className="hc-card-desc" aria-live="polite">
            Showing {filtered.length} of {data.regulations.length} regulation topics.
          </p>
        )}

        {data && filtered.length === 0 && (
          <div className="hc-card" role="status">
            No regulation topics match “{filter.trim()}”. Try a term such as CDSCO, Schedule H, expiry, or recall.
          </div>
        )}

        <div style={{ display: "grid", gap: "1rem" }}>
          {filtered.map((reg) => (
            <article key={reg.id} className="hc-card">
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.45rem" }}>
                <h2 className="hc-card-title" style={{ margin: 0, fontSize: "1.15rem" }}>{reg.name}</h2>
                <span className="hc-source-badge">{reg.authority}</span>
              </div>
              <p style={{ margin: "0.4rem 0 0.65rem", lineHeight: 1.6, color: "#334155", fontSize: "0.93rem" }}>
                {reg.summary}
              </p>
              <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px", padding: "0.75rem 0.9rem", fontSize: "0.89rem", color: "#0f2942", marginBottom: "0.75rem" }}>
                <strong>Why it matters to consumers:</strong> {reg.whyItMatters}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.9rem" }}>
                <a
                  href={reg.officialReferenceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "#0f766e", fontWeight: 600, fontSize: "0.88rem", textDecoration: "none" }}
                >
                  Official reference: {reg.officialReferenceLabel} ↗
                </a>
                <a
                  href={`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(reg.name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "#475569", fontWeight: 600, fontSize: "0.84rem", textDecoration: "none" }}
                >
                  Wikipedia background search ↗
                </a>
              </div>
            </article>
          ))}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
