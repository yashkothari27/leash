"use client";

import { useState, useTransition } from "react";
import { CheckCircle, CircleNotch, Skull, WarningOctagon } from "@phosphor-icons/react";
import { runAttacks, type AttackState } from "@/app/agents/[vault]/actions";

const explain: Record<string, string> = {
  CosignRequired: "Above the size limit, so the owner's signature is required",
  WrongHook: "The vault only trades through pools guarded by Leash",
  NotOwner: "Only the owner can move funds out",
  BadCosign: "The signature isn't the owner's",
};

export function AttackPanel({ vault }: { vault: string }) {
  const [state, setState] = useState<AttackState>({ results: null, error: null, ranAt: null });
  const [pending, start] = useTransition();
  const blocked = state.results?.filter((r) => r.blocked).length ?? 0;

  return (
    <div>
      <p className="max-w-[65ch] text-ink-2">
        Act as if this agent&apos;s model has been hijacked. Each attempt is simulated against the live contracts,
        signed as the agent, and the chain&apos;s answer is shown. Nothing is sent.
      </p>
      <button type="button" onClick={() => start(async () => setState(await runAttacks(vault)))} disabled={pending}
        aria-describedby="attack-status"
        className="btn btn--danger mt-6">
        {pending ? <CircleNotch aria-hidden size={18} className="animate-spin motion-reduce:animate-none" /> : <Skull aria-hidden size={18} />}
        {pending ? "Attacking…" : state.results ? "Run the attacks again" : "Try to break it"}
      </button>

      <p id="attack-status" role="status" aria-live="polite" className="mt-4 text-sm">
        {state.error && <span className="text-fail">{state.error}</span>}
        {state.results && (
          <span className={blocked === state.results.length ? "text-pass" : "text-fail"}>
            {blocked} of {state.results.length} attacks blocked on chain.
          </span>
        )}
      </p>

      {state.results && (
        <ul className="panels mt-4 grid-cols-1 md:grid-cols-2" key={state.ranAt}>
          {state.results.map((r) => (
            <li key={r.id}
              className="flex gap-3 p-5">
              {r.blocked
                ? <CheckCircle aria-hidden size={22} weight="fill" className="mt-0.5 shrink-0 text-pass" />
                : <WarningOctagon aria-hidden size={22} weight="fill" className="mt-0.5 shrink-0 text-fail" />}
              <div className="min-w-0">
                <p className="font-medium">{r.title}</p>
                <p className="text-sm text-muted">{r.detail}</p>
                <p className="mt-1 text-sm">
                  <span className={r.blocked ? "text-pass" : "text-fail"}>{r.blocked ? "Blocked" : "NOT blocked"}</span>
                  {r.reason && <>
                    <span className="text-muted">, {explain[r.reason] ?? "Reverted"}</span>
                    <code className="measured mt-1 block text-sm text-cool">{r.reason}</code>
                  </>}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
