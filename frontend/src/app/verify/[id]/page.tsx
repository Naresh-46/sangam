"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { PublicFooter } from "@/components/PublicFooter";
import {
  VerificationResultView,
  type MedicineVerificationResponse,
} from "@/components/VerificationResultView";

export default function VerifyResultPage() {
  const params = useParams<{ id: string }>();
  const rawId = params?.id ? decodeURIComponent(params.id) : "";
  const [data, setData] = useState<MedicineVerificationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!rawId) return;
    let active = true;
    setLoading(true);
    setError("");
    fetch(`/api/medicine/verify/${encodeURIComponent(rawId)}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Unable to verify identifier.");
        return body as MedicineVerificationResponse;
      })
      .then((payload) => {
        if (active) setData(payload);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Lookup failed.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [rawId]);

  return (
    <div className="hc-shell">
      <SiteHeader area="public" />
      <main className="hc-container">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "1.25rem" }}>
          <div>
            <div className="hc-eyebrow">Medicine Verification Report</div>
            <h1 style={{ margin: 0, fontSize: "1.65rem" }}>
              Lookup: <span className="hc-mono">{rawId}</span>
            </h1>
          </div>
          <Link className="hc-btn-outline" href="/">
            Verify Another Medicine
          </Link>
        </div>

        {loading && (
          <div className="hc-card">Checking registered medicine database and recall records...</div>
        )}
        {error && <div className="hc-alert hc-alert-error">{error}</div>}
        {!loading && !error && data && <VerificationResultView data={data} />}
      </main>
      <PublicFooter />
    </div>
  );
}
