import type { ReactNode } from "react";
import { CheckCircle, WarningCircle, XCircle } from "@phosphor-icons/react/dist/ssr";

/** A section of an app screen: a hairline above, the heading, the content. Never a box around boxes. */
export function Card({ title, action, children, className = "" }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 border-t border-line pt-6 ${className}`}>
      {(title || action) && (
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
          {title && <h2 className="text-2xl font-medium tracking-[-0.02em]">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-[var(--radius-card)] bg-surface motion-reduce:animate-none ${className}`} />;
}

/** The verification score as an instrument reading: the figure, and a status in words with an icon, never colour alone. */
export function Score({ score, demo = false, size = "lg" }: { score: number; demo?: boolean; size?: "lg" | "md" }) {
  const [label, Icon, tone] = score >= 90 ? ["Verified", CheckCircle, "text-pass"] as const
    : score >= 50 ? ["Partial", WarningCircle, "text-warn"] as const : ["Unverified", XCircle, "text-fail"] as const;
  const text = label + (demo ? " (demo log)" : "");
  return (
    <figure className="flex flex-wrap items-end gap-4" aria-label={`Verification score ${score} out of 100, ${text}`}>
      <p aria-hidden className={`reading ${size === "lg" ? "text-6xl sm:text-[5.5rem]" : "text-5xl"}`}>{score}</p>
      <figcaption aria-hidden className="pb-1">
        <span className={`flex items-center gap-1.5 whitespace-nowrap text-sm font-medium ${tone}`}><Icon size={16} weight="fill" />{text}</span>
        <span className="text-sm text-muted">score out of 100</span>
      </figcaption>
    </figure>
  );
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const p = max > 0 ? Math.min(100, (100 * value) / max) : 0;
  const tone = p >= 90 ? "bg-fail" : "bg-cool";
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
      <div className={`h-full origin-left rounded-full ${tone}`} style={{ transform: `scaleX(${p / 100})` }} />
    </div>
  );
}

export function LogSourceNote({ source }: { source: "local" | "hedera" }) {
  return source === "hedera" ? null : (
    <p role="note" className="flex items-start gap-2 rounded-[var(--radius-pill)] bg-accent-soft px-3 py-2 text-sm text-primary">
      <WarningCircle aria-hidden size={16} weight="fill" className="mt-0.5 shrink-0" />
      Demo mode: reasoning is read from a local file, not Hedera, so this score is not tamper-proof yet.
    </p>
  );
}

export function ErrorPanel({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-[var(--radius-card)] bg-bad-soft p-5 text-sm">
      <p className="font-medium text-fail">Couldn&apos;t load this data</p>
      <p className="mt-1 text-ink-2">{message}</p>
    </div>
  );
}
