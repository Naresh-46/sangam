"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Html5Qrcode } from "html5-qrcode";

type QrScannerModalProps = {
  open: boolean;
  onClose: () => void;
  onScanned: (decodedText: string) => void;
};

export function QrScannerModal({ open, onClose, onScanned }: QrScannerModalProps) {
  const readerId = useId().replace(/:/g, "_");
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const runningRef = useRef(false);
  const [cameraStarted, setCameraStarted] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    "Camera permission is requested only when you click Start Camera below."
  );
  const [error, setError] = useState("");
  const [scannedValue, setScannedValue] = useState("");

  const stopCamera = async () => {
    const scanner = scannerRef.current;
    if (scanner && runningRef.current) {
      try {
        await scanner.stop();
      } catch {
        // Ignore stop errors if already stopped
      }
      runningRef.current = false;
    }
    if (scanner) {
      try {
        scanner.clear();
      } catch {
        // Ignore clear errors
      }
      scannerRef.current = null;
    }
    setCameraStarted(false);
  };

  useEffect(() => {
    if (!open) {
      void stopCamera();
      setError("");
      setScannedValue("");
      setStatusMessage("Camera permission is requested only when you click Start Camera below.");
    }
    return () => {
      void stopCamera();
    };
  }, [open]);

  if (!open) return null;

  const startCameraScan = async () => {
    setError("");
    setStatusMessage("Requesting camera permission...");
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      await stopCamera();
      const instance = new Html5Qrcode(readerId);
      scannerRef.current = instance;
      await instance.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        async (decodedText) => {
          setScannedValue(decodedText);
          setStatusMessage("QR code scanned. Opening verification record...");
          await stopCamera();
          onScanned(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
      runningRef.current = true;
      setCameraStarted(true);
      setStatusMessage("Point your camera steadily at the medicine QR code.");
    } catch (err) {
      setCameraStarted(false);
      setStatusMessage("");
      setError(
        err instanceof Error
          ? `Camera access failed: ${err.message}. You can upload a QR image below instead.`
          : "Unable to access camera. Check browser permissions or upload a QR image below."
      );
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setStatusMessage("Reading QR code from image...");
    try {
      await stopCamera();
      const { Html5Qrcode } = await import("html5-qrcode");
      const instance = new Html5Qrcode(readerId);
      const decoded = await instance.scanFile(file, true);
      instance.clear();
      setScannedValue(decoded);
      setStatusMessage("QR image decoded. Opening verification record...");
      onScanned(decoded);
    } catch {
      setStatusMessage("");
      setError("No readable QR code was found in that image. Ensure the QR code is clear and well-lit.");
    }
  };

  return (
    <div className="hc-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="qr-modal-title">
      <div className="hc-modal">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
          <h2 id="qr-modal-title" className="hc-card-title" style={{ margin: 0 }}>
            Scan Medicine QR Code
          </h2>
          <button
            type="button"
            className="hc-btn-outline"
            onClick={async () => {
              await stopCamera();
              onClose();
            }}
          >
            Close
          </button>
        </div>

        <p className="hc-card-desc">
          A QR code identifies a medicine record; scanning alone does not confirm physical authenticity until verified against the database.
        </p>

        <div
          id={readerId}
          style={{
            width: "100%",
            minHeight: cameraStarted ? "260px" : "120px",
            background: "#f8fafc",
            border: "1px dashed #cbd5e1",
            borderRadius: "6px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: "0.9rem",
            overflow: "hidden",
          }}
        >
          {!cameraStarted && (
            <span style={{ fontSize: "0.86rem", color: "#64748b", padding: "1rem", textAlign: "center" }}>
              Camera preview will appear here after permission is granted.
            </span>
          )}
        </div>

        {statusMessage && <div className="hc-alert hc-alert-info" style={{ marginTop: 0, marginBottom: "0.8rem" }}>{statusMessage}</div>}
        {scannedValue && (
          <div className="hc-alert hc-alert-info" style={{ marginTop: 0, marginBottom: "0.8rem" }}>
            Scanned Medicine ID: <span className="hc-mono">{scannedValue}</span>
          </div>
        )}
        {error && <div className="hc-alert hc-alert-error" style={{ marginTop: 0, marginBottom: "0.8rem" }}>{error}</div>}

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem", alignItems: "center", justifyContent: "space-between" }}>
          {!cameraStarted ? (
            <button type="button" className="hc-btn-teal" onClick={startCameraScan}>
              Allow Camera &amp; Start Scan
            </button>
          ) : (
            <button type="button" className="hc-btn-outline" onClick={stopCamera}>
              Stop Camera
            </button>
          )}

          <label className="hc-btn-outline" style={{ cursor: "pointer" }}>
            Upload QR Image
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileUpload}
              style={{ display: "none" }}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
