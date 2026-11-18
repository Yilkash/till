export function FeatureIcon({ kind }: { kind: "keypad" | "scan" | "check" | "shield" }) {
  return <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    {kind === "keypad" && <><rect x="4" y="6" width="24" height="23" rx="3" stroke="currentColor" strokeWidth="2.8"/><path d="M11 3v6M21 3v6" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>{[11,17,23].flatMap(y => [10,16,22].map(x => <rect key={`${x}-${y}`} x={x-1.5} y={y} width="3" height="3" rx=".5" fill="currentColor"/>))}</>}
    {kind === "scan" && <path d="M11 5H7a2 2 0 0 0-2 2v5m16-7h4a2 2 0 0 1 2 2v5M5 21v4a2 2 0 0 0 2 2h4m10 0h4a2 2 0 0 0 2-2v-4M11 16h10" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>}
    {kind === "check" && <><circle cx="16" cy="16" r="15" fill="currentColor"/><path d="m8 16 5 5L24 10" stroke="white" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/></>}
    {kind === "shield" && <><path d="m16 2 12 5v9c0 6-8 11-12 14C12 27 4 22 4 16V7Z" fill="currentColor"/><path d="m10 16 4 4 8-9" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></>}
  </svg>;
}
