"use client";
import type { ShopView } from "@/lib/shops";
export function CardSetup({ shops, mode, setMode, onceAmount, setOnceAmount, onceHours, setOnceHours, onceShop, setOnceShop, budget, setBudget, cap, setCap, approveAbove, setApproveAbove, days, setDays, allowed, setAllowed }: { shops: ShopView[];
mode: "ongoing" | "once"; setMode: (value: "ongoing" | "once") => void;
onceAmount: string; setOnceAmount: (value: string) => void;
onceHours: string; setOnceHours: (value: string) => void;
onceShop: string; setOnceShop: (value: string) => void;
budget: string; setBudget: (value: string) => void;
cap: string; setCap: (value: string) => void;
approveAbove: string; setApproveAbove: (value: string) => void;
days: string; setDays: (value: string) => void;
allowed: Record<string, boolean>; setAllowed: (value: Record<string, boolean>) => void; }) {
  return (
    <>
      <div className="segmented" role="radiogroup" aria-label="Card type">
        <button type="button" role="radio" aria-checked={mode === "ongoing"} onClick={() => setMode("ongoing")}>
          Ongoing card
        </button>
        <button type="button" role="radio" aria-checked={mode === "once"} onClick={() => setMode("once")}>
          One-time card
        </button>
      </div>
      {mode === "once" ? (
        <>
          <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
            <label className="field">
              <span>Up to</span>
              <span className="money-input">
                <input inputMode="decimal" value={onceAmount} onChange={(e) => setOnceAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              </span>
              <span className="help">One purchase</span>
            </label>
            <label className="field">
              <span>Works for (hours)</span>
              <input inputMode="numeric" value={onceHours} onChange={(e) => setOnceHours(e.target.value.replace(/\D/g, ""))} />
            </label>
          </div>
          <div className="field">
            <span>At this shop only</span>
            <div className="row" style={{ gap: 8 }}>
              {shops.map((x) => (
                <label key={x.id.toString()} className="chip-check">
                  <input type="radio" name="once-shop" checked={onceShop === x.id.toString()} onChange={() => setOnceShop(x.id.toString())} />
                  {x.name}
                </label>
              ))}
            </div>
          </div>
          <p className="fine">Your agent can spend up to this amount at this shop, once. When it&apos;s spent or the time runs out, the card stops working. Enforced on-chain.</p>
        </>
      ) : (
      <>
      <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
        <label className="field">
          <span>Weekly spending limit</span>
          <span className="money-input">
            <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </span>
          <span className="help">Per week</span>
        </label>
        <label className="field">
          <span>Most it can pay at once</span>
          <span className="money-input">
            <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
          </span>
          <span className="help">Per bill</span>
        </label>
        <label className="field">
          <span>Ask me before paying over</span>
          <span className="money-input">
            <input inputMode="decimal" value={approveAbove} onChange={(e) => setApproveAbove(e.target.value)} />
          </span>
          <span className="help">Needs your OK above this</span>
        </label>
        <label className="field">
          <span>Card works for (days)</span>
          <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
      </div>
      <div className="field">
        <span>
          Where it can buy <span className="hint">(none = any shop)</span>
        </span>
        <div className="row" style={{ gap: 8 }}>
          {shops.map((s) => (
            <label key={s.id.toString()} className="chip-check">
              <input type="checkbox" checked={Boolean(allowed[s.id.toString()])} onChange={(e) => setAllowed({ ...allowed, [s.id.toString()]: e.target.checked })} />
              {s.name}
            </label>
          ))}
        </div>
      </div>
      </>
      )}
    </>
  );

}
