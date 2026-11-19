"use client";

import { useState, type ReactNode } from "react";

export interface FlowStep {
  title: string;
  body: ReactNode;
  /** Return a message to stop on this step (shown under the buttons), or nothing to continue. */
  check?: () => string | null;
}

/** A form shown one step at a time: progress, the step, then Back / Continue (Finish on the last step). */
export function StepFlow({ steps, finishLabel, busyLabel, busy, canFinish, onFinish, start = 0 }: { steps: FlowStep[]; finishLabel: string; busyLabel: string; busy: boolean; canFinish: boolean; onFinish: () => void; start?: number }) {
  const [i, setI] = useState(start);
  const [msg, setMsg] = useState<string | null>(null);
  const step = steps[i]!;
  const last = i === steps.length - 1;

  function next() {
    const problem = step.check?.() ?? null;
    setMsg(problem);
    if (problem) return;
    if (last) onFinish();
    else setI(i + 1);
  }

  return (
    <section className="card flow" aria-label={step.title}>
      <div className="flow-progress" aria-hidden="true">
        {steps.map((s, n) => (
          <span key={s.title} className={n <= i ? "on" : ""} />
        ))}
      </div>
      <p className="flow-count">
        Step {i + 1} of {steps.length}
      </p>
      <h2 className="flow-title">{step.title}</h2>
      <div className="flow-body">{step.body}</div>
      {msg && (
        <p className="notice bad" role="alert">
          {msg}
        </p>
      )}
      <div className="flow-actions">
        {i > 0 ? (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              setMsg(null);
              setI(i - 1);
            }}
          >
            Back
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="btn" disabled={busy || (last && !canFinish)} onClick={next}>
          {last ? (busy ? busyLabel : finishLabel) : "Continue"}
        </button>
      </div>
    </section>
  );
}
