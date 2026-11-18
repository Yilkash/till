import { LogoMark } from "./Logo";
import QRCode from "qrcode";

// This illustration encodes explanatory text, never a live payment request.
const qr = QRCode.create("Till demo — digital payments made simple. This is not a payment request.", { errorCorrectionLevel: "M" });
const qrPath = Array.from(qr.modules.data).flatMap((value, index) => value ? [`M${index % qr.modules.size} ${Math.floor(index / qr.modules.size)}h1v1h-1z`] : []).join("");

export function PaymentPreview() {
  return (
    <div className="payment-illustration" role="img" aria-label="Illustration: a Till payment screen showing $25.00 and a QR code, with notes that a customer paid, an AI agent restocked, and a scam invoice was stopped">
      <div className="payment-orbit" />
      <div className="payment-ground" />
      <div className="payment-rays"><i /><i /><i /></div>
      <div className="payment-device">
        <div className="device-brand"><LogoMark size={26} /><span>Till</span></div>
        <div className="device-amount">$25.00</div>
        <div className="device-qr"><svg viewBox={`-2 -2 ${qr.modules.size + 4} ${qr.modules.size + 4}`} aria-hidden="true" shapeRendering="crispEdges"><path d={qrPath} fill="currentColor" /></svg><i /><i /><i /><i /><span className="scan-line" /></div>
        <div className="device-caption"><svg viewBox="0 0 24 26" fill="none" aria-hidden="true"><path d="M12 1 23 5v8c0 6-7 10-11 12C8 23 1 19 1 13V5Z" fill="#09c976"/><path d="m6 13 4 4 8-9" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Scan to Pay</div>
      </div>
      <div className="float-notes" aria-hidden="true">
        <span className="note n1"><b className="ok">✓</b> Customer paid <strong>$25.00</strong></span>
        <span className="note n2"><b className="ai">✦</b> AI agent restocked laces <strong>$4.00</strong></span>
        <span className="note n3"><b className="stop">✕</b> Scam invoice stopped</span>
      </div>
    </div>
  );
}
