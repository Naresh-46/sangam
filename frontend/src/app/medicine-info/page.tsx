"use client";

import { FormEvent, useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { PublicFooter } from "@/components/PublicFooter";

type MedicineInfoPayload = {
  query: string;
  found: boolean;
  title: string;
  educationalNotice: string;
  whatIsIt: string | null;
  whatIsItUsedFor: string | null;
  howDoesItWork: string | null;
  activeIngredients: string | null;
  commonSideEffects: string | null;
  precautions: string | null;
  drugInteractions: string | null;
  registeredReference: {
    medicineId: string;
    brandName: string;
    strength: string;
    dosageForm: string;
    category: string;
    manufacturer: string;
    source: string;
  } | null;
  sources: Array<{ name: string; url: string; lastUpdated: string | null }>;
};

type RecallPayload = {
  count: number;
  recalls: Array<{
    id: string;
    medicineName: string;
    batchNumber: string;
    manufacturer: string;
    severity: string;
    reason: string;
    expiryDate: string;
    source: string;
  }>;
};

const QUICK_MEDICINES = ["Amoxicillin", "Paracetamol", "Metformin", "Azithromycin", "Atorvastatin"];

export default function MedicineInformationPage() {
  const [query, setQuery] = useState("Amoxicillin");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState<MedicineInfoPayload | null>(null);
  const [recalls, setRecalls] = useState<RecallPayload | null>(null);

  async function loadMedicineInfo(name: string) {
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Enter at least 2 characters for the medicine name.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const [infoRes, recallRes] = await Promise.all([
        fetch(`/api/medicine/info/${encodeURIComponent(trimmed)}`, { cache: "no-store" }),
        fetch(`/api/medicine/recalls/${encodeURIComponent(trimmed)}`, { cache: "no-store" }),
      ]);
      const infoBody = await infoRes.json().catch(() => ({}));
      if (!infoRes.ok) throw new Error(infoBody.error || "Failed to fetch medicine information.");
      setInfo(infoBody as MedicineInfoPayload);

      if (recallRes.ok) {
        setRecalls((await recallRes.json()) as RecallPayload);
      } else {
        setRecalls(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load medicine information.");
      setInfo(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q")?.trim();
    const initial = q && q.length >= 2 ? q : "Amoxicillin";
    setQuery(initial);
    void loadMedicineInfo(initial);
  }, []);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    void loadMedicineInfo(query);
  };

  const wikipediaSource = info?.sources.find((source) => source.name === "Wikipedia");
  const wikipediaSearchUrl = info
    ? `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(info.title || info.query)}`
    : null;

  return (
    <div className="hc-shell">
      <SiteHeader area="public" />
      <main className="hc-container">
        <section className="hc-hero" style={{ marginBottom: "1.5rem" }}>
          <div className="hc-eyebrow">Educational Drug Reference</div>
          <h1 style={{ fontSize: "1.85rem" }}>Medicine Information</h1>
          <p className="hc-hero-lead" style={{ marginBottom: "1.25rem" }}>
            Search any generic or active medicine name to read plain-language educational information retrieved from Wikipedia, Wikidata, our registered medicine database, and official health resources.
          </p>

          <form onSubmit={onSearch} className="hc-input-row" style={{ maxWidth: "680px" }}>
            <label htmlFor="med-info-query" className="sr-only">Medicine Name</label>
            <input
              id="med-info-query"
              className="hc-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search generic medicine name (e.g., Amoxicillin, Paracetamol, Metformin)"
              disabled={loading}
            />
            <button type="submit" className="hc-btn-primary" disabled={loading}>
              {loading ? "Loading..." : "Search Medicine"}
            </button>
          </form>

          <div className="hc-demo-bar">
            <span>Common medicines:</span>
            {QUICK_MEDICINES.map((m) => (
              <button
                key={m}
                type="button"
                className="hc-chip"
                onClick={() => {
                  setQuery(m);
                  void loadMedicineInfo(m);
                }}
              >
                {m}
              </button>
            ))}
          </div>

          {error && <div className="hc-alert hc-alert-error">{error}</div>}
        </section>

        {info && (
          <>
            <div className="hc-alert hc-alert-warn" style={{ marginTop: 0, marginBottom: "1.25rem" }}>
              <strong>Educational Notice:</strong> {info.educationalNotice}
            </div>

            {!info.found ? (
              <div className="hc-card">
                <h2 className="hc-card-title">No Wikipedia or Registry Entry Found for &ldquo;{info.query}&rdquo;</h2>
                <p className="hc-card-desc" style={{ marginBottom: 0 }}>
                  We do not generate unverified medical descriptions when external sources return no result. Please verify the spelling of the generic ingredient or consult the official portals listed below.
                </p>
                <a
                  className="hc-btn-outline"
                  style={{ marginTop: "0.85rem" }}
                  href={`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(info.query)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Search Wikipedia for this medicine ↗
                </a>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "1.25rem" }}>
                <div className="hc-card">
                  <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                    <h2 style={{ margin: 0, fontSize: "1.45rem" }}>{info.title}</h2>
                    <span className="hc-source-badge">
                      Educational reference: {info.sources.map((source) => source.name).join(", ")}
                    </span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: "0.8rem" }}>
                    {wikipediaSource ? (
                      <a
                        className="hc-btn-outline"
                        href={wikipediaSource.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Read Wikipedia article ↗
                      </a>
                    ) : wikipediaSearchUrl ? (
                      <a
                        className="hc-btn-outline"
                        href={wikipediaSearchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Search Wikipedia for this medicine ↗
                      </a>
                    ) : null}
                    <span className="hc-source-badge">
                      Wikipedia is an educational reference, not clinical advice.
                    </span>
                  </div>
                  <h3 className="hc-card-title" style={{ marginTop: "1rem" }}>What is this medicine?</h3>
                  <p style={{ margin: 0, lineHeight: 1.65, color: "#334155", fontSize: "0.95rem" }}>
                    {info.whatIsIt || "No introductory summary returned by Wikipedia."}
                  </p>
                </div>

                <div className="hc-grid-2">
                  <div className="hc-card">
                    <h3 className="hc-card-title">What is it used for?</h3>
                    <p style={{ margin: 0, lineHeight: 1.6, color: "#334155", fontSize: "0.92rem", whiteSpace: "pre-line" }}>
                      {info.whatIsItUsedFor || "No dedicated uses section returned by Wikipedia for this query."}
                    </p>
                  </div>
                  <div className="hc-card">
                    <h3 className="hc-card-title">How does it work?</h3>
                    <p style={{ margin: 0, lineHeight: 1.6, color: "#334155", fontSize: "0.92rem", whiteSpace: "pre-line" }}>
                      {info.howDoesItWork || "Mechanism of action section was not returned by Wikipedia for this query."}
                    </p>
                  </div>
                </div>

                <div className="hc-grid-2">
                  <div className="hc-card">
                    <h3 className="hc-card-title">Active Ingredients &amp; Composition</h3>
                    <p style={{ margin: 0, lineHeight: 1.6, color: "#334155", fontSize: "0.92rem" }}>
                      {info.activeIngredients || "Refer to the physical medicine label for exact active ingredient quantities."}
                    </p>
                    {info.registeredReference && (
                      <div style={{ marginTop: "0.85rem", paddingTop: "0.75rem", borderTop: "1px solid #e2e8f0", fontSize: "0.86rem" }}>
                        <strong>Registry Reference:</strong> {info.registeredReference.brandName} ({info.registeredReference.strength}, {info.registeredReference.dosageForm}) — {info.registeredReference.category}
                      </div>
                    )}
                  </div>
                  <div className="hc-card">
                    <h3 className="hc-card-title">Common Side Effects</h3>
                    <p style={{ margin: 0, lineHeight: 1.6, color: "#334155", fontSize: "0.92rem", whiteSpace: "pre-line" }}>
                      {info.commonSideEffects || "No adverse-effects summary was returned by Wikipedia. Consult the package insert or a licensed doctor."}
                    </p>
                  </div>
                </div>

                <div className="hc-grid-2">
                  <div className="hc-card">
                    <h3 className="hc-card-title">Precautions &amp; Contraindications</h3>
                    <p style={{ margin: 0, lineHeight: 1.6, color: "#334155", fontSize: "0.92rem", whiteSpace: "pre-line" }}>
                      {info.precautions || "No separate precautions section returned. Always consult a healthcare professional regarding allergies, pregnancy, or chronic conditions."}
                    </p>
                  </div>
                  <div className="hc-card">
                    <h3 className="hc-card-title">Drug Interactions</h3>
                    <p style={{ margin: 0, lineHeight: 1.6, color: "#334155", fontSize: "0.92rem", whiteSpace: "pre-line" }}>
                      {info.drugInteractions || "Interaction details were not returned for this query. Confirm concurrent medications with a pharmacist."}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Active Recalls Matching This Medicine */}
            {recalls && recalls.count > 0 && (
              <div className="hc-card" style={{ marginTop: "1.25rem", borderColor: "#fecaca", background: "#fef2f2" }}>
                <h3 className="hc-card-title" style={{ color: "#7f1d1d" }}>
                  Recorded Recall Notices Matching &ldquo;{info.query}&rdquo; ({recalls.count})
                </h3>
                <div style={{ display: "grid", gap: "0.65rem", marginTop: "0.65rem" }}>
                  {recalls.recalls.map((r) => (
                    <div key={r.id} style={{ background: "#ffffff", border: "1px solid #fecaca", borderRadius: "6px", padding: "0.75rem" }}>
                      <strong>{r.medicineName} — Batch <span className="hc-mono">{r.batchNumber}</span></strong> ({r.severity})
                      <div style={{ fontSize: "0.88rem", color: "#334155", marginTop: "0.25rem" }}>{r.reason}</div>
                      <div style={{ fontSize: "0.78rem", color: "#64748b", marginTop: "0.25rem" }}>
                        Manufacturer: {r.manufacturer} · Source: {r.source}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Source Links & Timestamps */}
            <div className="hc-card" style={{ marginTop: "1.25rem" }}>
              <h3 className="hc-card-title">Authoritative Sources &amp; External References</h3>
              <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.65rem" }}>
                {info.sources.map((src) => (
                  <div key={src.name} style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", fontSize: "0.9rem" }}>
                    <a href={src.url} target="_blank" rel="noopener noreferrer" style={{ color: "#0f766e", fontWeight: 600 }}>
                      {src.name} ↗
                    </a>
                    <span style={{ color: "#64748b", fontSize: "0.82rem" }}>
                      {src.lastUpdated ? `Last updated: ${new Date(src.lastUpdated).toLocaleDateString()}` : "Official external resource"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
