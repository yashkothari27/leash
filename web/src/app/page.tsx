import Link from "next/link";
import { Suspense } from "react";
import { CheckCircle, Clock, XCircle } from "@phosphor-icons/react/dist/ssr";
import { api, ApiError, type Trade } from "@/lib/api";
import { amount, date, short } from "@/lib/format";
import { chainName } from "@/lib/chains";
import { ErrorPanel, Meter, Score, Skeleton } from "@/components/ui";

const steps = [
  { title: "The owner sets the rules", body: "Daily cap, allowed pools, maximum price impact and a co-sign threshold, published on ENS (balancedleash.eth, cautiousleash.eth, activeleash.eth, strictleash.eth) for anyone to read." },
  { title: "The pool enforces them", body: "A Uniswap v4 hook checks every swap. A prompt-injected agent can't loosen the limits, route around them or withdraw funds." },
  { title: "Reasoning is logged first", body: "Each trade carries the fingerprint of reasoning logged on Hedera before it ran. The score counts only those trades." },
];

export default function Home() {
  return (
    <>
      <section aria-labelledby="hero-h" className="flex min-h-[calc(100dvh-73px)] items-center py-16">
        <div className="container grid grid-cols-1 items-center gap-12 lg:grid-cols-[5fr_7fr] lg:gap-24">
          <div className="min-w-0">
            <h1 id="hero-h" className="text-[length:var(--text-display-s)] [max-width:16ch]">
              Don&apos;t trust the agent.<br /> Verify its rules and its record.
            </h1>
            <p className="lead mt-6 text-ink-2">
              Leash puts the owner&apos;s limits inside the trading pool, so they hold when the model doesn&apos;t.
            </p>
            <Link href="#agents" className="btn btn--primary mt-10 px-6">Browse agents</Link>
          </div>
          <Suspense fallback={<Skeleton className="h-[560px]" />}>
            <LiveAgent />
          </Suspense>
        </div>
      </section>

      <section id="how" aria-labelledby="how-h" className="scroll-mt-24 border-t border-line bg-surface-2 py-[var(--section-gap-s)]">
        <div className="container">
          <h2 id="how-h">Rules set by the owner, enforced by the pool</h2>
          <ol className="panels mt-16 grid-cols-1 [counter-reset:step] md:grid-cols-3">
            {steps.map(({ title, body }) => (
              <li key={title} className="flex min-h-72 flex-col p-8 [counter-increment:step]">
                <span aria-hidden className="text-6xl font-medium tracking-[-0.04em] text-muted before:content-[counter(step)]" />
                <h3 className="mt-auto pt-12">{title}</h3>
                <p className="mt-3 text-muted">{body}</p>
              </li>
            ))}
          </ol>
          <div id="agents" className="mt-[var(--section-gap-s)] scroll-mt-24">
            <h2 id="agents-h">Agents</h2>
            <div className="mt-16">
              <Suspense fallback={<Skeleton className="h-28" />}>
                <AgentList />
              </Suspense>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

const statusIcon = { committed: [CheckCircle, "text-pass"], hindsight: [Clock, "text-warn"], missing: [XCircle, "text-fail"] } as const;

/** The first agent's real record, read from the chain: the hero shows the product, not a picture of it. */
async function LiveAgent() {
  let a, err: unknown;
  try {
    const [first] = await api.agents();
    a = first && await api.agent(first.vault);
  } catch (e) { err = e; }
  if (err) return <ErrorPanel message={err instanceof ApiError ? err.message : "Unexpected error."} />;
  if (!a) return <p className="text-muted">No agents deployed yet. Run <code className="measured">./demo-up.sh</code>.</p>;

  return (
    <article aria-label={`${a.name}, live record`} className="panels min-w-0 grid-cols-1">
      <header className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <p className="text-lg font-medium">{a.name}</p>
        <span className="flex gap-2">
          <span className={a.paused ? "chip chip--bad" : "chip chip--ok"}>{a.paused ? "Paused" : "Active"}</span>
          <span className="chip chip--cool">{chainName(a.chainId)}</span>
        </span>
      </header>
      <div className="grid grid-cols-1 items-end gap-8 px-6 py-8 sm:grid-cols-[auto_minmax(0,1fr)]">
        <Score score={a.score} demo={a.logSource === "local"} />
        <div className="pb-1">
          <p className="flex justify-between text-sm text-muted">
            <span>Spent today</span>
            <span className="measured text-fg">{amount(a.mandate.spentToday)} / {amount(a.mandate.maxInPerDay)}</span>
          </p>
          <div className="mt-2"><Meter value={Number(a.mandate.spentToday)} max={Number(a.mandate.maxInPerDay)} label="Daily cap used" /></div>
        </div>
      </div>
      <div className="px-6 py-6">
        <p className="text-sm text-muted">Latest trades</p>
        <ol className="trail mt-4 space-y-5 pl-5">
          {a.trades.slice(0, 3).map((t) => <TrailEntry key={t.txHash} t={t} />)}
          {!a.trades.length && <li className="text-muted">No trades yet.</li>}
        </ol>
      </div>
      <p className="px-6 py-4">
        <Link href={`/agents/${a.vault}`} className="link whitespace-nowrap font-medium">View rules and record</Link>
      </p>
    </article>
  );
}

function TrailEntry({ t }: { t: Trade }) {
  const [Icon, tone] = statusIcon[t.status];
  return (
    <li className="min-w-0">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Icon aria-label={t.status === "committed" ? "Logged before the trade" : t.status === "hindsight" ? "Logged after the trade" : "No reasoning"} size={16} weight="fill" className={`shrink-0 ${tone}`} />
        <span className="font-medium">{t.direction === "sell0" ? "Sold token 0" : "Sold token 1"}</span>
        <span className="measured text-sm text-ink-2">{amount(t.amountIn)} in, {amount(t.amountOut)} out</span>
        <time className="measured text-sm text-cool">{date(t.blockTime)}</time>
      </p>
      <p className="mt-1 truncate text-sm text-muted">{t.reasoning ?? "No reasoning logged"}</p>
    </li>
  );
}

async function AgentList() {
  let agents;
  try { agents = await api.agents(); }
  catch (e) { return <ErrorPanel message={e instanceof ApiError ? e.message : "Unexpected error."} />; }
  if (!agents.length) return <p className="text-muted">No agents deployed yet. Run <code className="measured">./demo-up.sh</code>.</p>;

  const cols = "grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-[minmax(0,3fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,2.5fr)_minmax(0,2fr)] md:items-center";
  return (
    <div>
      <div aria-hidden className={`${cols} hidden border-b border-line-2 pb-3 text-sm text-muted md:grid`}>
        <span>Agent</span><span>Status</span><span>Trades</span><span>Spent today</span><span>Score</span>
      </div>
      <ul>
        {agents.map((a) => (
          <li key={a.vault} className="border-b border-line">
            <Link href={`/agents/${a.vault}`} className={`row-link ${cols} -mx-4 rounded-[var(--radius-pill)] px-4 py-6`}>
              <span className="min-w-0">
                <span className="block truncate text-xl font-medium">{a.name}</span>
                <span className="measured mt-1 block text-sm text-muted" title={a.vault}>{short(a.vault)}</span>
                <span className="mt-2 block whitespace-nowrap text-sm text-primary underline decoration-line-2 underline-offset-4">View rules and record</span>
              </span>
              <span><span className={a.paused ? "chip chip--bad" : "chip chip--ok"}>{a.paused ? "Paused by owner" : "Active"}</span></span>
              <span className="measured text-lg"><span className="text-sm text-muted md:hidden">Trades </span>{a.total}</span>
              <span className="min-w-0">
                <span className="measured block text-sm text-fg">{amount(a.mandate.spentToday)} / {amount(a.mandate.maxInPerDay)}</span>
                <span className="mt-2 block"><Meter value={Number(a.mandate.spentToday)} max={Number(a.mandate.maxInPerDay)} label="Daily cap used" /></span>
              </span>
              <Score score={a.score} demo={a.logSource === "local"} size="md" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
