"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { QrScannerModal } from "@/components/QrScannerModal";
import {
  VerificationResultView,
  type MedicineVerificationResponse,
} from "@/components/VerificationResultView";

const VALID_INPUT = /^[A-Za-z0-9._:/|\- ]{2,200}$/;

const DEMO_SAMPLES = [
  { id: "ANANTA-AMX-001", label: "ANANTA-AMX-001 (Verified Demo)" },
  { id: "MED-IN-AMX-001", label: "MED-IN-AMX-001 (Verified Demo)" },
  { id: "MED-IN-PAR-002", label: "MED-IN-PAR-002 (Verified Demo)" },
  { id: "MED-IN-MET-003", label: "MED-IN-MET-003 (Expired Demo)" },
  { id: "MED-IN-AZM-004", label: "MED-IN-AZM-004 (Recalled Demo)" },
  { id: "MED-IN-SUS-005", label: "MED-IN-SUS-005 (Suspicious Demo)" },
];

function getLookupIdentifier(rawId: string) {
  const trimmed = rawId.trim();
  if (!trimmed) {
    throw new Error("Please enter a Medicine ID, Batch Number, or scan a QR code.");
  }

  let identifier = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    let qrUrl: URL;
    try {
      qrUrl = new URL(trimmed);
    } catch {
      throw new Error("The QR code does not contain a valid medicine URL.");
    }

    const queryIdentifier =
      qrUrl.searchParams.get("batch")?.trim() ||
      qrUrl.searchParams.get("id")?.trim();
    const pathIdentifier = qrUrl.pathname.split("/").filter(Boolean).pop();
    if (queryIdentifier) {
      identifier = queryIdentifier;
    } else {
      if (!pathIdentifier) {
        throw new Error("The QR code URL does not contain a Medicine ID or Batch Number.");
      }
      try {
        identifier = decodeURIComponent(pathIdentifier).trim();
      } catch {
        throw new Error("The QR code contains a malformed Medicine ID.");
      }
    }
  }

  if (!VALID_INPUT.test(identifier)) {
    throw new Error("Identifier contains unsupported characters. Use letters, numbers, hyphens, or a supported QR code.");
  }

  return identifier;
}

export default function HomePage() {
  const [medicineId, setMedicineId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MedicineVerificationResponse | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lastScannedCode, setLastScannedCode] = useState("");

  async function runVerification(rawId: string) {
    let identifier: string;
    try {
      identifier = getLookupIdentifier(rawId);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Enter a valid Medicine ID or Batch Number.");
      return;
    }

    setMedicineId(identifier);
    setError("");
    setLoading(true);
    try {
      const response = await fetch(`/api/medicine/verify/${encodeURIComponent(identifier)}`, {
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.error || body.message || "Verification request failed.");
      }
      setResult(body as MedicineVerificationResponse);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Unable to verify this identifier right now.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const queryBatch = new URLSearchParams(window.location.search).get("batch")?.trim();
    if (queryBatch) {
      setMedicineId(queryBatch);
      void runVerification(queryBatch);
    }
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLastScannedCode("");
    void runVerification(medicineId);
  };

  const handleQrScanned = (decodedText: string) => {
    setScannerOpen(false);
    setLastScannedCode(decodedText);
    setMedicineId(decodedText);
    void runVerification(decodedText);
  };

  return (
    <div className="hc-shell">
      <SiteHeader area="public" />

      <main className="hc-container">
        {/* Hero & Dual Verification Options */}
        <section className="hc-hero" id="verify">
          <div className="hc-eyebrow">Public Medicine Verification Platform</div>
          <h1>Verify Your Medicine. Know What You Take.</h1>
          <p className="hc-hero-lead">
            Check registered manufacturing details, batch expiry, active composition, and active recall alerts using the Medicine ID, Batch Number, or QR code printed on your medicine strip or carton. No account required.
          </p>

          <div className="hc-options-grid">
            {/* Option A: Enter Medicine ID */}
            <div className="hc-card-subtle">
              <h2 className="hc-card-title">Option A: Enter Medicine ID or Batch Number</h2>
              <p className="hc-card-desc">
                Type the Medicine ID (e.g. <span className="hc-mono">MED-IN-AMX-001</span>) or Batch Number printed on the packaging.
              </p>
              <form onSubmit={handleSubmit}>
                <label htmlFor="medicine-id-input" className="sr-only">
                  Medicine ID or Batch Number
                </label>
                <div className="hc-input-row">
                  <input
                    id="medicine-id-input"
                    type="text"
                    className="hc-input"
                    value={medicineId}
                    onChange={(e) => setMedicineId(e.target.value)}
                    placeholder="Enter Medicine ID or Batch ID"
                    disabled={loading}
                  />
                  <button type="submit" className="hc-btn-primary" disabled={loading}>
                    {loading ? "Verifying..." : "Verify"}
                  </button>
                </div>
              </form>

              <div className="hc-demo-bar">
                <span>Demonstration records (dev sample data):</span>
                {DEMO_SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    className="hc-chip"
                    onClick={() => {
                      setMedicineId(sample.id);
                      setLastScannedCode("");
                      void runVerification(sample.id);
                    }}
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Option B: Scan QR Code */}
            <div className="hc-card-subtle" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
              <div>
                <h2 className="hc-card-title">Option B: Scan Package QR Code</h2>
                <p className="hc-card-desc">
                  Use your device camera or upload a photo of the QR code on the medicine pack. Camera permission is requested only when you select Scan.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  className="hc-btn-teal"
                  onClick={() => setScannerOpen(true)}
                >
                  Scan QR Code
                </button>
                {lastScannedCode && (
                  <div className="hc-alert hc-alert-info" style={{ marginTop: "0.75rem" }}>
                    Scanned ID: <span className="hc-mono">{lastScannedCode}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {error && <div className="hc-alert hc-alert-error">{error}</div>}
        </section>

        {/* Verification Results */}
        {result && (
          <div style={{ marginBottom: "2.25rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem", flexWrap: "wrap", gap: "0.5rem" }}>
              <h2 className="hc-section-heading" style={{ margin: 0 }}>Verification Results</h2>
              {result.found && result.identity?.medicineId && (
                <Link
                  className="hc-btn-outline"
                  href={`/verify/${encodeURIComponent(result.identity.medicineId)}`}
                >
                  Open Dedicated Verification Page
                </Link>
              )}
            </div>
            <VerificationResultView data={result} />
          </div>
        )}

        {/* How It Works */}
        <section className="hc-section">
          <h2 className="hc-section-heading">How Verification Works</h2>
          <p className="hc-section-sub">Three simple steps before taking or dispensing a medicine.</p>
          <div className="hc-grid-3">
            <div className="hc-card">
              <div className="hc-eyebrow">Step 1</div>
              <h3 className="hc-card-title">Locate the Pack Identifier</h3>
              <p className="hc-card-desc" style={{ marginBottom: 0 }}>
                Find the Medicine ID, Batch/Lot Number (<span className="hc-mono">B. No.</span>), or QR code printed on the strip, carton, or bottle label.
              </p>
            </div>
            <div className="hc-card">
              <div className="hc-eyebrow">Step 2</div>
              <h3 className="hc-card-title">Check Against the Registry</h3>
              <p className="hc-card-desc" style={{ marginBottom: 0 }}>
                Enter the identifier or scan the QR code to query registered manufacturer, batch expiry, and active recall records.
              </p>
            </div>
            <div className="hc-card">
              <div className="hc-eyebrow">Step 3</div>
              <h3 className="hc-card-title">Review Identity &amp; Safety Info</h3>
              <p className="hc-card-desc" style={{ marginBottom: 0 }}>
                Confirm the printed manufacturing licence, expiry date, and composition match the physical pack, and review educational drug information.
              </p>
            </div>
          </div>
        </section>

        {/* Why Verification Matters & Important Safety Info */}
        <section className="hc-section">
          <div className="hc-grid-2">
            <div className="hc-card">
              <h2 className="hc-card-title">Why Medicine Verification Matters</h2>
              <p className="hc-card-desc">
                Substandard, expired, and falsified medicines can contain the wrong active ingredient, an incorrect dose, or harmful impurities. Checking batch identifiers, manufacturer licences, and official recall notices helps consumers and pharmacists detect discrepancies early.
              </p>
              <Link className="hc-btn-outline" href="/regulations">
                Learn About Indian Drug Regulations
              </Link>
            </div>

            <div className="hc-card">
              <h2 className="hc-card-title">Important Medicine Safety Information</h2>
              <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.2rem", color: "#334155", fontSize: "0.9rem", lineHeight: 1.65 }}>
                <li>A database match confirms record registration — it does not laboratory-test physical tablets or liquids.</li>
                <li>Always verify the printed expiry date, intact foil/hologram seal, and legible manufacturer licence on the pack.</li>
                <li>Never consume medicines marked <strong>Expired</strong>, <strong>Recalled</strong>, or <strong>Suspicious</strong>.</li>
                <li>Consult a qualified doctor or licensed pharmacist before starting, stopping, or combining medicines.</li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={handleQrScanned}
      />

      <PublicFooter />
    </div>
  );
}
