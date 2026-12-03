"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { api } from "@/lib/api";

export type MedicineVerificationResponse = {
  found: boolean;
  status: "VERIFIED" | "EXPIRED" | "NOT_FOUND" | "SUSPICIOUS" | "RECALLED";
  statusLabel: string;
  statusSummary?: string;
  message?: string;
  queriedIdentifier?: string;
  isDemoRecord?: boolean;
  qrVerificationResult?: string;
  physicalAuthenticityNotice: string;
  identity?: {
    id: string;
    medicineId: string;
    medicineName: string;
    brandName: string;
    genericName: string;
    manufacturer: string;
    batchNumber: string;
    qrCodeValue: string;
  };
  manufacturing?: {
    manufacturingDate: string | null;
    expiryDate: string;
    manufacturingAddress: string;
    manufacturingLicense: string;
    manufacturingCountry: string;
    marketingAuthorization: string | null;
    currentHolder: string;
    quantity: number;
  };
  composition?: {
    activeIngredients: string;
    strength: string;
    dosageForm: string;
    category: string;
    description: string | null;
  };
  recall?: {
    recalled: boolean;
    reason: string | null;
    severity: string | null;
  };
  custodyHistory?: Array<{
    event: string;
    details: string;
    at: string;
    chainStatus: string;
  }>;
  sources: string[];
  updatedAt?: string;
};

type MedicineInfoPreview = {
  found: boolean;
  title: string;
  whatIsIt: string | null;
  whatIsItUsedFor: string | null;
  educationalNotice: string;
  sources: Array<{ name: string; url: string; lastUpdated: string | null }>;
};

export function VerificationResultView({ data }: { data: MedicineVerificationResponse }) {
  const [info, setInfo] = useState<MedicineInfoPreview | null>(null);
  const [infoLoading, setInfoLoading] = useState(false);

  const [reportCategory, setReportCategory] = useState("SUSPECTED_COUNTERFEIT");
  const [reportDescription, setReportDescription] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSuccess, setReportSuccess] = useState("");
  const [reportError, setReportError] = useState("");

  useEffect(() => {
    const medName = data.identity?.genericName || data.identity?.medicineName;
    if (!data.found || !medName) {
      setInfo(null);
      return;
    }
    let active = true;
    setInfoLoading(true);
    fetch(`/api/medicine/info/${encodeURIComponent(medName)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (active && payload) setInfo(payload);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setInfoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [data.found, data.identity?.genericName, data.identity?.medicineName]);

  const submitSafetyReport = async (e: FormEvent) => {
    e.preventDefault();
    setReportError("");
    setReportSuccess("");
    setReportSubmitting(true);
    try {
      const batchRef = data.identity?.batchNumber || data.queriedIdentifier || "";
      const res = await api<{ id: string }>("/reports", {
        method: "POST",
        body: JSON.stringify({
          category: reportCategory,
          ...(batchRef ? { batchIdentifier: batchRef } : {}),
          description: reportDescription.trim(),
        }),
      });
      setReportSuccess(`Safety report submitted (Reference: ${res.id}).`);
      setReportDescription("");
    } catch (err) {
      setReportError(err instanceof Error ? err.message : "Could not submit safety report.");
    } finally {
      setReportSubmitting(false);
    }
  };

  if (!data.found || data.status === "NOT_FOUND") {
    return (
      <section aria-live="polite">
        <div className="hc-status-banner hc-status-NOT_FOUND">
          <div>
            <span className="hc-status-pill hc-pill-NOT_FOUND">Not Found</span>
            <h2 className="hc-card-title" style={{ marginTop: "0.65rem" }}>
              Medicine record not found
            </h2>
            <p style={{ margin: 0, fontSize: "0.92rem" }}>
              No registered batch or medicine record matched{" "}
              <span className="hc-mono">{data.queriedIdentifier}</span>. Check the code printed on the strip/carton or report a suspected counterfeit pack below.
            </p>
          </div>
        </div>
        <div className="hc-alert hc-alert-warn" style={{ marginTop: 0 }}>
          {data.physicalAuthenticityNotice}
        </div>
      </section>
    );
  }

  return (
    <section aria-live="polite">
      {/* Section D: Medicine Status Banner */}
      <div className={`hc-status-banner hc-status-${data.status}`}>
        <div style={{ flex: 1, minWidth: "240px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <span className={`hc-status-pill hc-pill-${data.status}`}>{data.statusLabel}</span>
            {data.isDemoRecord && (
              <span className="hc-source-badge">Demonstration Record (Development Data)</span>
            )}
          </div>
          <h2 style={{ margin: "0.6rem 0 0.25rem", fontSize: "1.35rem" }}>
            {data.identity?.medicineName} — {data.identity?.brandName}
          </h2>
          <p style={{ margin: 0, fontSize: "0.92rem" }}>{data.statusSummary}</p>
        </div>

        {data.identity?.qrCodeValue && (
          <div style={{ textAlign: "center", background: "#ffffff", padding: "0.6rem", borderRadius: "6px", border: "1px solid #cbd5e1" }}>
            <QRCodeCanvas value={data.identity.qrCodeValue} size={86} />
            <div style={{ fontSize: "0.68rem", color: "#475569", marginTop: "0.25rem" }}>Batch QR ID</div>
          </div>
        )}
      </div>

      <div className="hc-alert hc-alert-warn" style={{ marginTop: 0, marginBottom: "1.25rem" }}>
        <strong>Database vs. Physical Authenticity:</strong> {data.physicalAuthenticityNotice}
      </div>

      {/* Section A & B */}
      <div className="hc-grid-2">
        <div className="hc-card">
          <h3 className="hc-card-title" style={{ marginBottom: "0.85rem" }}>
            Section A: Medicine Identity
          </h3>
          <div className="hc-kv-list">
            <span className="hc-kv-label">Medicine Name</span>
            <span className="hc-kv-value">{data.identity?.medicineName}</span>
            <span className="hc-kv-label">Brand Name</span>
            <span className="hc-kv-value">{data.identity?.brandName}</span>
            <span className="hc-kv-label">Manufacturer</span>
            <span className="hc-kv-value">{data.identity?.manufacturer}</span>
            <span className="hc-kv-label">Batch / Lot Number</span>
            <span className="hc-kv-value hc-mono">{data.identity?.batchNumber}</span>
            <span className="hc-kv-label">Medicine ID</span>
            <span className="hc-kv-value hc-mono">{data.identity?.medicineId}</span>
            <span className="hc-kv-label">Verification Method</span>
            <span className="hc-kv-value">{data.qrVerificationResult}</span>
          </div>
        </div>

        <div className="hc-card">
          <h3 className="hc-card-title" style={{ marginBottom: "0.85rem" }}>
            Section B: Manufacturing Information
          </h3>
          <div className="hc-kv-list">
            <span className="hc-kv-label">Manufacturing Date</span>
            <span className="hc-kv-value">{data.manufacturing?.manufacturingDate || "Not recorded"}</span>
            <span className="hc-kv-label">Expiry Date</span>
            <span className="hc-kv-value">{data.manufacturing?.expiryDate}</span>
            <span className="hc-kv-label">Manufacturing Address</span>
            <span className="hc-kv-value">{data.manufacturing?.manufacturingAddress}</span>
            <span className="hc-kv-label">Mfg. Licence Number</span>
            <span className="hc-kv-value hc-mono">{data.manufacturing?.manufacturingLicense}</span>
            <span className="hc-kv-label">Country of Origin</span>
            <span className="hc-kv-value">{data.manufacturing?.manufacturingCountry}</span>
            <span className="hc-kv-label">Marketing Auth.</span>
            <span className="hc-kv-value">{data.manufacturing?.marketingAuthorization || "Not specified"}</span>
          </div>
        </div>
      </div>

      {/* Section C & Section D Details */}
      <div className="hc-grid-2" style={{ marginTop: "1.25rem" }}>
        <div className="hc-card">
          <h3 className="hc-card-title" style={{ marginBottom: "0.85rem" }}>
            Section C: Medicine Composition
          </h3>
          <div className="hc-kv-list">
            <span className="hc-kv-label">Active Ingredients</span>
            <span className="hc-kv-value">{data.composition?.activeIngredients}</span>
            <span className="hc-kv-label">Strength</span>
            <span className="hc-kv-value">{data.composition?.strength}</span>
            <span className="hc-kv-label">Dosage Form</span>
            <span className="hc-kv-value">{data.composition?.dosageForm}</span>
            <span className="hc-kv-label">Therapeutic Category</span>
            <span className="hc-kv-value">{data.composition?.category}</span>
            <span className="hc-kv-label">Description</span>
            <span className="hc-kv-value" style={{ fontWeight: 400 }}>
              {data.composition?.description || "Refer to educational medicine information below."}
            </span>
          </div>
        </div>

        <div className="hc-card">
          <h3 className="hc-card-title" style={{ marginBottom: "0.85rem" }}>
            Section D: Status, Recall &amp; Data Sources
          </h3>
          <div className="hc-kv-list">
            <span className="hc-kv-label">Verification Status</span>
            <span className="hc-kv-value">{data.statusLabel}</span>
            <span className="hc-kv-label">Recall Status</span>
            <span className="hc-kv-value">
              {data.recall?.recalled
                ? `ACTIVE RECALL (${data.recall.severity}): ${data.recall.reason}`
                : "No active recall recorded"}
            </span>
            <span className="hc-kv-label">Recorded Holder</span>
            <span className="hc-kv-value">{data.manufacturing?.currentHolder}</span>
            <span className="hc-kv-label">Source Attribution</span>
            <span className="hc-kv-value" style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
              {data.sources.map((src) => (
                <span key={src} className="hc-source-badge">{src}</span>
              ))}
            </span>
          </div>
          <div style={{ marginTop: "1rem", display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
            <Link
              className="hc-btn-outline"
              href={`/medicine-info?q=${encodeURIComponent(data.identity?.genericName || data.identity?.medicineName || "")}`}
            >
              Full Medicine Information (Wikipedia &amp; WHO)
            </Link>
            <Link className="hc-btn-outline" href="/regulations">
              Check Indian Drug Regulations
            </Link>
          </div>
        </div>
      </div>

      {/* Educational Reference Card (Wikipedia Integration) */}
      <div className="hc-card" style={{ marginTop: "1.25rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
          <h3 className="hc-card-title" style={{ margin: 0 }}>
            Educational Medicine Overview ({data.identity?.genericName || data.identity?.medicineName})
          </h3>
          <span className="hc-source-badge">Source: Wikipedia &amp; Official Drug Portals</span>
        </div>
        {infoLoading && <p className="hc-card-desc" style={{ marginTop: "0.6rem" }}>Loading educational reference from Wikipedia...</p>}
        {!infoLoading && info && info.whatIsIt && (
          <div style={{ marginTop: "0.75rem" }}>
            <p style={{ margin: "0 0 0.65rem", lineHeight: 1.6, fontSize: "0.94rem", color: "#334155" }}>
              {info.whatIsIt}
            </p>
            <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
              <Link
                className="hc-btn-teal"
                style={{ textDecoration: "none", fontSize: "0.85rem", padding: "0.45rem 0.9rem" }}
                href={`/medicine-info?q=${encodeURIComponent(data.identity?.genericName || data.identity?.medicineName || "")}`}
              >
                Read Uses, Side Effects &amp; Precautions
              </Link>
              <span style={{ fontSize: "0.8rem", color: "#64748b" }}>{info.educationalNotice}</span>
            </div>
          </div>
        )}
        {!infoLoading && (!info || !info.whatIsIt) && (
          <p className="hc-card-desc" style={{ marginTop: "0.6rem", marginBottom: 0 }}>
            No external Wikipedia summary was returned for this formulation. Consult a licensed pharmacist or CDSCO/WHO portals.
          </p>
        )}
      </div>

      {/* Custody History if present */}
      {data.custodyHistory && data.custodyHistory.length > 0 && (
        <div className="hc-card" style={{ marginTop: "1.25rem" }}>
          <h3 className="hc-card-title" style={{ marginBottom: "0.75rem" }}>
            Recorded Supply-Chain History
          </h3>
          <div style={{ display: "grid", gap: "0.55rem" }}>
            {data.custodyHistory.map((ev, i) => (
              <div
                key={`${ev.event}-${i}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  padding: "0.65rem 0.85rem",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: "6px",
                  fontSize: "0.88rem",
                }}
              >
                <div>
                  <strong>{ev.event}</strong> — {ev.details}
                </div>
                <div style={{ color: "#64748b" }}>
                  {new Date(ev.at).toLocaleString()} · <span className="hc-source-badge">{ev.chainStatus}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Public Safety / Counterfeit Reporting */}
      <div className="hc-card" style={{ marginTop: "1.25rem" }}>
        <h3 className="hc-card-title">Report Packaging Tampering or Suspected Counterfeit</h3>
        <p className="hc-card-desc">
          Notice a spelling error, broken seal, or mismatched expiry date? Submit a safety report for regulatory review (do not include personal medical data).
        </p>
        <form onSubmit={submitSafetyReport} style={{ display: "grid", gap: "0.75rem" }}>
          <div className="hc-grid-2">
            <div>
              <label htmlFor="report-cat" className="hc-kv-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                Issue Category
              </label>
              <select
                id="report-cat"
                className="hc-input"
                style={{ width: "100%" }}
                value={reportCategory}
                onChange={(e) => setReportCategory(e.target.value)}
              >
                <option value="SUSPECTED_COUNTERFEIT">Suspected counterfeit medicine</option>
                <option value="PACKAGING_TAMPERING">Damaged or tampered packaging</option>
                <option value="BATCH_MISMATCH">Batch or expiry mismatch</option>
                <option value="RECALL_CONCERN">Recall availability concern</option>
                <option value="OTHER">Other safety concern</option>
              </select>
            </div>
            <div>
              <label className="hc-kv-label" style={{ display: "block", marginBottom: "0.3rem" }}>
                Batch Reference
              </label>
              <input className="hc-input hc-mono" style={{ width: "100%" }} value={data.identity?.batchNumber || ""} readOnly />
            </div>
          </div>
          <div>
            <label htmlFor="report-desc" className="hc-kv-label" style={{ display: "block", marginBottom: "0.3rem" }}>
              Description (minimum 20 characters)
            </label>
            <textarea
              id="report-desc"
              className="hc-input"
              style={{ width: "100%" }}
              rows={3}
              minLength={20}
              maxLength={4000}
              required
              value={reportDescription}
              onChange={(e) => setReportDescription(e.target.value)}
              placeholder="Describe the discrepancy or packaging issue observed..."
            />
          </div>
          <div>
            <button type="submit" className="hc-btn-primary" disabled={reportSubmitting}>
              {reportSubmitting ? "Submitting..." : "Submit Safety Report"}
            </button>
          </div>
          {reportSuccess && <div className="hc-alert hc-alert-info">{reportSuccess}</div>}
          {reportError && <div className="hc-alert hc-alert-error">{reportError}</div>}
        </form>
      </div>
    </section>
  );
}
