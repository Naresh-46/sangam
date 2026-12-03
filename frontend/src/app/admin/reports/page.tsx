"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useAdminDashboard } from "@/components/admin/useAdminDashboard";
import { api } from "@/lib/api";

type SafetyReportStatus = "OPEN" | "UNDER_REVIEW" | "REFERRED" | "CLOSED";

type SafetyReport = {
  id: string;
  category: string;
  batchIdentifier: string | null;
  description: string;
  status: SafetyReportStatus;
  reviewerNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
  reviewer: { email: string } | null;
  reviews: {
    status: SafetyReportStatus;
    notes: string;
    reviewedAt: string;
    reviewer: { email: string };
  }[];
};

const reportCategoryNames: Record<string, string> = {
  SUSPECTED_COUNTERFEIT: "Suspected counterfeit",
  PACKAGING_TAMPERING: "Packaging tampering",
  BATCH_MISMATCH: "Batch mismatch",
  RECALL_CONCERN: "Recall concern",
  OTHER: "Other traceability concern",
};

function downloadCsv(filename: string, rows: (string | number | boolean | null)[][]) {
  const csv = rows.map((row) => row.map((value) => {
    const text = value == null ? "" : String(value);
    return `"${text.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { dashboard, loading, error } = useAdminDashboard();
  const [safetyReports, setSafetyReports] = useState<SafetyReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState("");
  const [savingReportId, setSavingReportId] = useState("");

  const loadSafetyReports = useCallback(async () => {
    setReportsError("");
    try {
      setSafetyReports(await api<SafetyReport[]>("/regulator/reports?limit=100"));
    } catch (loadError) {
      setReportsError(loadError instanceof Error ? loadError.message : "Safety reports could not be loaded.");
    } finally {
      setReportsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSafetyReports();
  }, [loadSafetyReports]);

  async function reviewReport(event: FormEvent<HTMLFormElement>, reportId: string) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setSavingReportId(reportId);
    setReportsError("");
    try {
      await api(`/regulator/reports/${encodeURIComponent(reportId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: formData.get("status"),
          reviewerNotes: formData.get("reviewerNotes"),
        }),
      });
      await loadSafetyReports();
    } catch (saveError) {
      setReportsError(saveError instanceof Error ? saveError.message : "Review could not be saved.");
    } finally {
      setSavingReportId("");
    }
  }

  if (loading && !dashboard) {
    return <><div className="dashboard-heading"><div><div className="eyebrow">ANALYTICS</div><h1 className="page-title">Reports</h1></div></div><div className="panel"><p className="empty">Loading report data…</p></div></>;
  }

  const organizations = dashboard?.organizations ?? [];
  const recalls = dashboard?.activeRecalls ?? [];
  const transfers = dashboard?.custodyActivity ?? [];
  const reportCards = [
    {
      title: "Compliance overview",
      description: "Organization approval status and registered batch counts.",
      count: organizations.length,
      download: () => downloadCsv("sangam-compliance.csv", [
        ["Organization", "Type", "License number", "Approved"],
        ...organizations.map((org) => [org.name, org.kind, org.licenseNumber, org.approved]),
      ]),
    },
    {
      title: "Recall effectiveness",
      description: "Acknowledgment progress for each currently recorded recall.",
      count: recalls.length,
      download: () => downloadCsv("sangam-recall-effectiveness.csv", [
        ["Batch number", "Medicine", "Severity", "Acknowledged", "Total downstream", "Reason"],
        ...recalls.map((recall) => [recall.batchNumber, recall.medicineName, recall.severity, recall.acknowledgedCount, recall.totalDownstream, recall.reason]),
      ]),
    },
    {
      title: "Organization activity",
      description: "Organization directory with transfer counts from the latest custody activity returned by the API.",
      count: organizations.length,
      download: () => downloadCsv("sangam-organization-activity.csv", [
        ["Organization", "Type", "Approved", "Recent transfers"],
        ...organizations.map((org) => [org.name, org.kind, org.approved, transfers.filter((item) => item.from === org.name || item.to === org.name).length]),
      ]),
    },
  ];

  return (
    <>
      <div className="dashboard-heading">
        <div><div className="eyebrow">ANALYTICS</div><h1 className="page-title">Reports</h1><p className="muted">Download CSV snapshots from the currently available admin dashboard data.</p></div>
      </div>
      {error && <div className="message failure" role="alert">{error}</div>}
      <section className="safety-inbox" aria-labelledby="safety-inbox-title">
        <div className="safety-inbox-heading">
          <div><div className="eyebrow">PUBLIC SUBMISSIONS</div><h2 id="safety-inbox-title">Safety report inbox</h2><p className="muted">Review packaging and traceability concerns submitted by the public.</p></div>
          <button className="secondary" onClick={() => void loadSafetyReports()} disabled={reportsLoading}>Refresh inbox</button>
        </div>
        {reportsError && <div className="message failure" role="alert">{reportsError}</div>}
        {reportsLoading ? <p className="empty">Loading safety reports…</p> : safetyReports.length === 0 ? (
          <p className="empty">No public safety reports have been submitted.</p>
        ) : (
          <div className="safety-report-list">
            {safetyReports.map((report) => (
              <article className="panel safety-report-card" key={report.id}>
                <div className="safety-report-topline">
                  <span className="count-pill">{reportCategoryNames[report.category] ?? report.category}</span>
                  <span className={`safety-report-status status-${report.status.toLowerCase()}`}>{report.status.replaceAll("_", " ")}</span>
                  <code className="safety-report-reference">{report.id}</code>
                </div>
                <p className="safety-report-description">{report.description}</p>
                <div className="safety-report-meta">
                  <span>Received {new Date(report.createdAt).toLocaleString()}</span>
                  <span>Batch: {report.batchIdentifier || "Not provided"}</span>
                  {report.reviewer && <span>Last reviewed by {report.reviewer.email}{report.reviewedAt ? ` · ${new Date(report.reviewedAt).toLocaleString()}` : ""}</span>}
                </div>
                {report.reviews.length > 0 && (
                  <details className="safety-report-history">
                    <summary>Review history ({report.reviews.length})</summary>
                    <ol>
                      {report.reviews.map((review, index) => (
                        <li key={`${report.id}-${review.reviewedAt}-${index}`}>
                          <b>{review.status.replaceAll("_", " ")}</b> · {review.reviewer.email} · {new Date(review.reviewedAt).toLocaleString()}
                          <p>{review.notes}</p>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                <form className="safety-review-form" onSubmit={(event) => void reviewReport(event, report.id)}>
                  <label>
                    Update status
                    <select name="status" defaultValue={report.status} disabled={savingReportId === report.id || report.status === "CLOSED"}>
                      {report.status === "OPEN" && <option value="UNDER_REVIEW">Under review</option>}
                      {report.status === "UNDER_REVIEW" && <><option value="REFERRED">Referred</option><option value="CLOSED">Closed</option></>}
                      {report.status === "REFERRED" && <><option value="UNDER_REVIEW">Under review</option><option value="CLOSED">Closed</option></>}
                      {report.status === "CLOSED" && <option value="CLOSED">Closed</option>}
                    </select>
                  </label>
                  <label>
                    Review note
                    <textarea name="reviewerNotes" minLength={10} maxLength={2000} required defaultValue={report.reviewerNotes ?? ""} placeholder="Record the review action and rationale." disabled={savingReportId === report.id} />
                  </label>
                  <button className="primary" type="submit" disabled={savingReportId === report.id || report.status === "CLOSED"}>
                    {savingReportId === report.id ? "Saving…" : "Save review"}
                  </button>
                </form>
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="admin-report-grid">
        {reportCards.map((report) => (
          <article className="panel dashboard-panel admin-report-card" key={report.title}>
            <div className="eyebrow">CSV REPORT</div><h2>{report.title}</h2><p className="muted">{report.description}</p>
            <div className="admin-report-footer"><span className="count-pill">{report.count} rows</span><button className="primary" onClick={report.download}>Download CSV</button></div>
          </article>
        ))}
      </section>
      <p className="admin-api-note">Reports reflect the response limits of the current API: recent custody activity is limited to five transfers, and audit events to ten.</p>
    </>
  );
}
