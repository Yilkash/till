/** Till's mark: a till receipt with a tick ("paid, here's your receipt"). */
export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg className="brand-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="18" fill="#0257ff" />
      <path d="M18 13h28v36l-4.7-3-4.6 3-4.7-3-4.7 3-4.6-3L18 49z" fill="#fff" />
      <path d="m24.5 30 5 5 10-10" stroke="#0257ff" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
