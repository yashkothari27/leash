import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, CheckCircle, Clock, Question, XCircle } from "@phosphor-icons/react/dist/ssr";
import { api, ApiError, type AgentDetail, type Trade } from "@/lib/api";
import { amount, date, relative, short } from "@/lib/format";
import { addressUrl, chainName, txUrl } from "@/lib/chains";
import validation from "../../../../public/validation/index.json";
import { AttackPanel } from "@/components/attack-panel";
import { OwnerControls } from "@/components/owner-controls";
import { Card, ErrorPanel, LogSourceNote, Meter, Score, Skeleton } from "@/components/ui";

export const metadata: Metadata = { title: "Agent" };

export default function AgentPage({ params }: PageProps<"/agents/[vault]">) {
  return (
    <div className="container space-y-10 py-12">
      <Link href="/#agents" className="link inline-flex items-center gap-1.5 text-sm text-muted">
        <ArrowLeft aria-hidden size={14} /> All agents
      </Link>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: PageProps<"/agents/[vault]">["params"] }) {
  const { vault } = await params;
  let a: AgentDetail;
  try { a = await api.agent(vault); }
  catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    return <ErrorPanel message={e instanceof ApiError ? e.message : "Unexpected error."} />;
  }
  const m = a.mandate;

  return (
    <div className="space-y-16">
      <header className="flex flex-wrap items-end justify-between gap-8">
        <div className="min-w-0">
          <h1 className="text-5xl [max-width:none]">{a.name}</h1>
          <p className="mt-3 text-sm text-muted [overflow-wrap:anywhere]">
            Vault{" "}
            <span className="measured text-ink-2">
              {addressUrl(a.chainId, a.vault)
                ? <a href={addressUrl(a.chainId, a.vault)!} target="_blank" rel="noreferrer" className="link">{a.vault}</a>
                : a.vault}
            </span>
          </p>
          <p className="mt-4 flex flex-wrap items-center gap-2">
            {a.paused ? <span className="chip chip--bad">Paused: the owner switched this agent off</span>
              : m.active ? <span className="chip chip--ok">Active, rules enforced on chain</span>
              : <span className="chip chip--amber">No active mandate</span>}
            <span className="chip chip--cool">{chainName(a.chainId)}</span>
          </p>
        </div>
        <Score score={a.score} demo={a.logSource === "local"} />
      </header>

      <div className="panels grid-cols-1 lg:grid-cols-[2fr_1fr]">
        <section aria-labelledby="rules-h" className="p-6 sm:p-8">
          <h2 id="rules-h" className="text-lg font-medium tracking-normal">Rules the pool enforces</h2>
          <div className="mt-6">
            <p className="flex justify-between text-sm text-muted">
              <span>Spent today</span>
              <span className="measured text-fg">{amount(m.spentToday)} / {amount(m.maxInPerDay)} tokens</span>
            </p>
            <div className="mt-2"><Meter value={Number(m.spentToday)} max={Number(m.maxInPerDay)} label="Daily cap used" /></div>
          </div>
          <dl className="mt-8 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
            <Rule term="Owner co-signs trades above" value={`${amount(m.cosignAbove)} tokens`} />
            <Rule term="Max price impact per trade" value={`${(m.maxImpactBps / 100).toFixed(2)}%`} />
            <Rule term="Mandate expires" value={relative(m.expiry, a.blockTime)} hint={date(m.expiry)} />
            <Rule term="Agent can withdraw" value="Never" />
          </dl>
          <dl className="mt-8 grid grid-cols-1 gap-4 border-t border-line pt-5 text-sm sm:grid-cols-3">
            <Key term="Owner" value={a.owner} />
            <Key term="Agent key" value={a.agent} />
            <Key term="Hook" value={a.hook} />
          </dl>
        </section>

        <section aria-labelledby="vault-h" className="p-6 sm:p-8">
          <h2 id="vault-h" className="text-lg font-medium tracking-normal">Vault</h2>
          <dl className="mt-6 space-y-6">
            <Rule term="Token 0" value={amount(a.balances.token0)} />
            <Rule term="Token 1" value={amount(a.balances.token1)} />
            <Rule term="Pool price" value={a.price.toFixed(6)} />
          </dl>
        </section>
      </div>

      <Card title="Owner controls">
        <OwnerControls vault={a.vault as `0x${string}`} owner={a.owner as `0x${string}`} agent={a.agent as `0x${string}`}
          chainId={a.chainId} mandate={m} tokens={a.tokens} balances={a.balances} />
      </Card>

      <Card title="Red-team this agent">
        <AttackPanel vault={a.vault} />
      </Card>

      <Erc8004 vault={a.vault} chainId={a.chainId} />

      <Card title="Trade record" action={<span className="num text-sm text-muted">{a.committed} of {a.total} verified</span>}>
        <div className="space-y-4">
          <LogSourceNote source={a.logSource} />
          <TradeList trades={a.trades} chainId={a.chainId} />
        </div>
      </Card>
    </div>
  );
}

/** The score as posted to the ERC-8004 Validation Registry by an independent validator wallet (agent/erc8004.run.ts). */
function Erc8004({ vault, chainId }: { vault: string; chainId: number }) {
  const v = validation.agents.find((x) => x.vault.toLowerCase() === vault.toLowerCase());
  if (!v) return null;
  const link = (label: string, href: string | null) => href ? <a href={href} className="link" target="_blank" rel="noreferrer">{label}</a> : null;
  return (
    <Card title="ERC-8004 reputation">
      <p className="text-muted">
        This agent is registered as ERC-8004 agent <span className="measured text-fg">#{v.agentId}</span>. An independent validator
        recomputed its score from the public trades and the Hedera log, and posted <span className="measured text-fg">{v.score} / 100</span> to the
        Validation Registry. Anyone can redo the calculation from the report.
      </p>
      <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {link("Validation transaction", txUrl(chainId, v.responseTx))}
        {link("Registration transaction", txUrl(chainId, v.registerTx))}
        {link("Report", v.responseURI)}
        {link("Validator", addressUrl(chainId, validation.validator))}
      </p>
    </Card>
  );
}

function Rule({ term, value, hint }: { term: string; value: string; hint?: string }) {
  return (
    <div>
      <dt className="text-sm text-muted">{term}</dt>
      <dd className="measured mt-1 text-2xl" title={hint}>{value}</dd>
    </div>
  );
}

function Key({ term, value }: { term: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{term}</dt>
      <dd className="measured mt-1 text-ink-2" title={value}>{short(value)}</dd>
    </div>
  );
}

const statusUi = {
  committed: { icon: CheckCircle, cls: "text-pass", label: "Reasoning logged before the trade" },
  hindsight: { icon: Clock, cls: "text-warn", label: "Reasoning logged after the trade" },
  missing: { icon: XCircle, cls: "text-fail", label: "No matching reasoning" },
} as const;

function TradeList({ trades, chainId }: { trades: Trade[]; chainId: number }) {
  if (!trades.length) {
    return (
      <div className="flex items-center gap-3 rounded-[var(--radius-card)] bg-surface p-6 text-muted">
        <Question aria-hidden size={20} /> No trades yet. Run <code className="measured">npx tsx loop.ts</code> in agent/.
      </div>
    );
  }
  return (
    <ol className="trail">
      {trades.map((t) => {
        const s = statusUi[t.status];
        return (
          <li key={t.txHash} className="grid grid-cols-1 gap-2 border-b border-line py-5 pl-6 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-8">
            <div className="flex min-w-0 gap-3">
              <s.icon aria-hidden size={20} weight="fill" className={`mt-0.5 shrink-0 ${s.cls}`} />
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{t.direction === "sell0" ? "Sold token 0" : "Sold token 1"}</span>
                  <span className="measured text-sm text-ink-2">{amount(t.amountIn)} in, {amount(t.amountOut)} out</span>
                </p>
                <p className="mt-1 text-ink-2">{t.reasoning ?? "No reasoning logged"}</p>
                <p className={`mt-1 text-sm ${s.cls}`}>{s.label}</p>
              </div>
            </div>
            <div className="measured text-sm text-muted sm:text-right">
              <p className="text-cool"><time>{date(t.blockTime)}</time></p>
              <p className="mt-1" title={t.decisionId}>id {short(t.decisionId, 4)}</p>
              <p className="mt-1" title={t.txHash}>
                {txUrl(chainId, t.txHash)
                  ? <a href={txUrl(chainId, t.txHash)!} target="_blank" rel="noreferrer" className="link">tx {short(t.txHash, 4)}<span className="sr-only"> (opens block explorer)</span></a>
                  : <>tx {short(t.txHash, 4)}</>}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-16" aria-busy="true" aria-label="Loading agent">
      <Skeleton className="h-28 w-2/3" />
      <Skeleton className="h-80" />
      <Skeleton className="h-40" />
    </div>
  );
}
