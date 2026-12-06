"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle, CircleNotch, Pause, Play, WarningCircle } from "@phosphor-icons/react";
import { BaseError, UserRejectedRequestError, encodeFunctionData, formatEther, isAddress, keccak256, parseAbi, parseEther, toBytes, zeroAddress, type Address, type Hex } from "viem";
import { useBytecode, useConnection, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { amount as amountFmt, short } from "@/lib/format";
import { vaultAbi, wagmiConfig } from "@/lib/wagmi";
import { chainName } from "@/lib/chains";
import type { Mandate } from "@/lib/api";

type Props = {
  vault: Address; owner: Address; agent: Address; chainId: number; mandate: Mandate;
  tokens: { token0: Address; token1: Address }; balances: { token0: string; token1: string };
};

const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// Bloxchain refusals, by selector: a reverted receipt only carries the raw selector
const BLOX_ERRORS: Record<string, string> = {
  "0xee142cd7": "BeforeReleaseTime: the 1-day wait hasn't passed yet.",
  "0xf37a3442": "NoPermission: your wallet has no role for this on the account.",
};

function message(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "You rejected the request in your wallet.";
    const sel = Object.keys(BLOX_ERRORS).find((k) => e.message.includes(k));
    return sel ? BLOX_ERRORS[sel] : e.shortMessage;
  }
  return e instanceof Error ? e.message : "Transaction failed.";
}

/** One write + its receipt; refreshes the server-rendered page once mined. */
function useTx(label: string) {
  const router = useRouter();
  const write = useWriteContract();
  // no retry: wagmi throws on a reverted receipt, and retrying would leave "Waiting for the block…" up
  const receipt = useWaitForTransactionReceipt({ hash: write.data, query: { retry: false } });
  useEffect(() => { if (receipt.isSuccess) router.refresh(); }, [receipt.isSuccess, router]);
  const pending = write.isPending || receipt.isLoading;
  const status = write.isPending ? "Confirm in your wallet…" : receipt.isLoading ? "Waiting for the block…"
    : receipt.isSuccess ? (receipt.data.status === "success" ? `${label}: done.` : `${label}: the transaction reverted.`)
    : receipt.error ? `${label}: refused on chain. ${message(receipt.error)}`
    : write.error ? message(write.error) : null;
  const ok = receipt.isSuccess && receipt.data.status === "success";
  const failed = !!write.error || !!receipt.error || (receipt.isSuccess && receipt.data.status !== "success");
  return { write: write.mutate, pending, status, ok, failed, reset: write.reset, logs: receipt.data?.logs };
}

export function OwnerControls(p: Props) {
  const { address, chainId, status } = useConnection();
  const switchChain = useSwitchChain();
  const code = useBytecode({ address: p.owner, chainId: p.chainId as (typeof wagmiConfig)["chains"][number]["id"] });
  // an EOA with an EIP-7702 delegation (0xef0100 + address) has code but is not a contract account
  const governed = !!code.data && code.data !== "0x" && !code.data.startsWith("0xef0100");

  if (status !== "connected") {
    return <Note>Connect the owner&apos;s wallet to pause the agent, change its limits or withdraw funds. The owner is <Mono>{short(p.owner)}</Mono>.</Note>;
  }
  if (governed && chainId === p.chainId) return <GovernedControls {...p} />;
  if (!sameAddr(address, p.owner)) {
    return <Note>You&apos;re connected as <Mono>{short(address!)}</Mono>. Only the owner, <Mono>{short(p.owner)}</Mono>, can change this agent. Everything here is read-only for you.</Note>;
  }
  if (chainId !== p.chainId) {
    return (
      <div className="space-y-3">
        <Note>Your wallet is on a different network. This agent lives on {chainName(p.chainId)}.</Note>
        <button type="button" onClick={() => switchChain.mutate({ chainId: p.chainId as (typeof wagmiConfig)["chains"][number]["id"] })} disabled={switchChain.isPending}
          className="btn btn--primary">
          {switchChain.isPending ? "Switching…" : `Switch to ${chainName(p.chainId)}`}
        </button>
        {switchChain.error && <p role="alert" className="text-sm text-fail">{message(switchChain.error)}</p>}
      </div>
    );
  }
  return (
    <div className="panels grid-cols-1 lg:grid-cols-3">
      <AgentSwitch {...p} />
      <Limits {...p} />
      <Withdraw {...p} />
    </div>
  );
}

function AgentSwitch({ vault, agent }: Props) {
  const tx = useTx("Agent key");
  const paused = agent === zeroAddress;
  const [next, setNext] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  const invalid = !isAddress(next) || next === zeroAddress;

  return (
    <Panel title="Agent key">
      {paused ? (
        <form noValidate onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!invalid) tx.write({ address: vault, abi: vaultAbi, functionName: "setAgent", args: [next as Address] }); }}>
          <p className="text-sm text-fail">Paused: no key can trade from this vault.</p>
          <Field id={id} label="Agent address to resume with" error={touched && invalid ? "Enter a valid 0x address for the agent's key." : null}>
            <input id={id} value={next} onChange={(e) => setNext(e.target.value.trim())} onBlur={() => setTouched(true)}
              placeholder="0x…" autoComplete="off" spellCheck={false} aria-invalid={touched && invalid}
              aria-describedby={touched && invalid ? `${id}-err` : undefined} className={inputCls} />
          </Field>
          <Submit pending={tx.pending} icon={<Play aria-hidden size={16} />}>Resume agent</Submit>
        </form>
      ) : (
        <div>
          <p className="text-sm text-muted">Trading as <Mono>{short(agent)}</Mono>. Pausing takes effect in the next block. Funds stay in the vault.</p>
          <button type="button" disabled={tx.pending}
            onClick={() => tx.write({ address: vault, abi: vaultAbi, functionName: "setAgent", args: [zeroAddress] })}
            className="btn btn--danger mt-4 w-full">
            {tx.pending ? <CircleNotch aria-hidden size={16} className="animate-spin motion-reduce:animate-none" /> : <Pause aria-hidden size={16} weight="fill" />}
            Pause agent now
          </button>
        </div>
      )}
      <Status {...tx} />
    </Panel>
  );
}

type NewMandate = { owner: Address; maxInPerDay: bigint; cosignAbove: bigint; expiry: bigint; maxImpactBps: number; active: boolean };

/** With `propose`, the form requests the change through the governed account instead of writing the vault. */
function Limits({ vault, owner, mandate: m, propose }: Props & { propose?: { tx: ReturnType<typeof useTx>; send: (n: NewMandate) => void } }) {
  const own = useTx("Limits");
  const tx = propose?.tx ?? own;
  const [daily, setDaily] = useState(m.maxInPerDay);
  const [cosign, setCosign] = useState(m.cosignAbove);
  const [impact, setImpact] = useState(String(m.maxImpactBps / 100));
  const [days, setDays] = useState("30");
  const [tried, setTried] = useState(false);
  const ids = { d: useId(), c: useId(), i: useId(), e: useId() };

  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const errors = {
    d: !(num(daily) > 0) ? "Must be more than 0." : null,
    c: !(num(cosign) >= 0) ? "Must be 0 or more." : num(cosign) > num(daily) ? "Can't be above the daily cap." : null,
    i: !(num(impact) > 0 && num(impact) <= 100) ? "Between 0.01 and 100." : null,
    e: !(Number.isInteger(num(days)) && num(days) >= 1 && num(days) <= 365) ? "Whole days, 1 to 365." : null,
  };
  const hasError = Object.values(errors).some(Boolean);

  function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (hasError) return;
    const next: NewMandate = {
      // governed: the co-signer stays the current EOA (the hook checks ECDSA, an account can't sign)
      owner: propose ? (m.cosigner as Address) : owner, maxInPerDay: parseEther(daily), cosignAbove: parseEther(cosign),
      expiry: BigInt(Math.floor(Date.now() / 1000) + Number(days) * 86400),
      maxImpactBps: Math.round(Number(impact) * 100), active: true,
    };
    if (propose) propose.send(next);
    else tx.write({ address: vault, abi: vaultAbi, functionName: "setMandate", args: [next] });
  }

  const field = (k: keyof typeof ids, label: string, value: string, set: (v: string) => void, unit: string, hint?: string) => (
    <Field id={ids[k]} label={label} hint={hint} error={tried ? errors[k] : null}>
      <div className="relative">
        <input id={ids[k]} inputMode="decimal" value={value} onChange={(e) => set(e.target.value)}
          aria-invalid={tried && !!errors[k]} aria-describedby={tried && errors[k] ? `${ids[k]}-err` : ids[k] + "-hint"}
          className={`${inputCls} num pr-16`} />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">{unit}</span>
      </div>
    </Field>
  );

  return (
    <Panel title="Limits">
      <form noValidate onSubmit={submit}>
        {field("d", "Daily cap", daily, setDaily, "tokens")}
        {field("c", "Co-sign above", cosign, setCosign, "tokens", "Larger trades need your signature.")}
        {field("i", "Max price impact", impact, setImpact, "%")}
        {field("e", "Expires in", days, setDays, "days")}
        <p className="mt-4 text-sm text-muted">{propose ? "Applies once a reviewer approves it, after the 1-day wait." : <>Applies to the next trade. Today&apos;s spend so far still counts toward the new cap.</>}</p>
        <Submit pending={tx.pending}>{propose ? "Request new limits" : "Save limits"}</Submit>
      </form>
      {!propose && <Status {...tx} />}
    </Panel>
  );
}

function Withdraw({ vault, tokens, balances }: Props) {
  const tx = useTx("Withdrawal");
  const [token, setToken] = useState<"token0" | "token1">("token0");
  const [amount, setAmount] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [tried, setTried] = useState(false);
  const id = useId();
  const max = balances[token];
  const n = Number(amount);
  const error = !(n > 0) ? "Enter an amount above 0." : n > Number(max) ? `The vault holds ${amountFmt(max)}.` : null;

  return (
    <Panel title="Withdraw">
      <form noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!error) setConfirming(true); }}>
        <fieldset>
          <legend className="text-sm font-medium text-muted">Token</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["token0", "token1"] as const).map((t) => (
              <label key={t} className={`flex h-11 cursor-pointer items-center justify-center rounded-[var(--radius-pill)] border text-sm font-medium transition-colors hover:text-fg active:bg-surface has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${token === t ? "border-cool bg-cool-soft text-cool" : "border-line-2 text-muted"}`}>
                <input type="radio" name="token" value={t} checked={token === t} onChange={() => { setToken(t); setConfirming(false); }} className="sr-only" />
                {t === "token0" ? "Token 0" : "Token 1"}
              </label>
            ))}
          </div>
        </fieldset>
        <Field id={id} label="Amount" hint={`Vault balance: ${amountFmt(max)}`} error={tried ? error : null}>
          <div className="flex gap-2">
            <input id={id} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setConfirming(false); }}
              aria-invalid={tried && !!error} aria-describedby={tried && error ? `${id}-err` : `${id}-hint`} className={`${inputCls} num`} />
            <button type="button" onClick={() => { setAmount(formatEther(parseEther(max))); setConfirming(false); }}
              className="btn text-sm">Max</button>
          </div>
        </Field>
        {!confirming ? <Submit pending={tx.pending}>Review withdrawal</Submit> : (
          <div className="mt-4 rounded-[var(--radius-pill)] bg-accent-soft p-4">
            <p>Send <span className="num font-medium">{amount}</span> {token === "token0" ? "token 0" : "token 1"} to your owner wallet?</p>
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={tx.pending}
                onClick={() => { setConfirming(false); tx.write({ address: vault, abi: vaultAbi, functionName: "withdraw", args: [tokens[token], parseEther(amount)] }); }}
                className="btn btn--primary flex-1">Confirm</button>
              <button type="button" onClick={() => setConfirming(false)}
                className="btn flex-1">Cancel</button>
            </div>
          </div>
        )}
      </form>
      <Status {...tx} />
    </Panel>
  );
}

// --- Bloxchain-governed owner: the vault's owner is a BasicAccount; changes go through its roles + timelock ---
const accountAbi = parseAbi([
  "function executeWithTimeLock(address target, uint256 value, bytes4 functionSelector, bytes params, uint256 gasLimit, bytes32 operationType)",
  "function approveTimeLockExecution(uint256 txId)",
  "function cancelTimeLockExecution(uint256 txId)",
  // Bloxchain errors (from @bloxchain/sdk ALL_ERROR_ABI) so a refusal reads by name
  "error NoPermission(address caller)",
  "error BeforeReleaseTime(uint256 releaseTime, uint256 currentTime)",
  "error SignerNotAuthorized(address signer)",
  "error TargetNotWhitelisted(address target, bytes4 selector)",
  "error ResourceNotFound(bytes32 resource)",
]);
const TX_EVENT = keccak256(toBytes("TransactionEvent(uint256,bytes4,uint8,address,address,bytes32,bytes32)"));
const op = (name: string) => keccak256(toBytes(name));

function GovernedControls(p: Props) {
  const { vault, owner, agent, tokens, balances } = p;
  const propose = useTx("Request");
  const review = useTx("Review");
  const [token, setToken] = useState<"token0" | "token1">("token0");
  const [amount, setAmount] = useState("");
  const [txId, setTxId] = useState("");
  const ids = { a: useId(), t: useId() };
  const requested = propose.ok ? propose.logs?.find((l) => l.topics[0] === TX_EVENT)?.topics[1] : undefined;
  const ask = (fn: "setAgent" | "setMandate" | "withdraw", name: string, args: readonly unknown[]) => {
    const data = encodeFunctionData({ abi: vaultAbi, functionName: fn, args } as never);
    propose.write({
      address: owner, abi: accountAbi, functionName: "executeWithTimeLock",
      args: [vault, BigInt(0), data.slice(0, 10) as Hex, `0x${data.slice(10)}`, BigInt(300_000), op(name)],
    });
  };
  const amountOk = Number(amount) > 0 && Number(amount) <= Number(balances[token]);
  const idOk = /^\d+$/.test(txId);

  return (
    <div className="space-y-4">
      <Note>This vault&apos;s owner is a Bloxchain account, <Mono>{short(owner)}</Mono>. No single key can change it: a proposer requests, and after a 1-day wait a reviewer approves or cancels. Your wallet&apos;s role is checked on-chain.</Note>
      <div className="panels grid-cols-1 lg:grid-cols-2">
        <Limits {...p} propose={{ tx: propose, send: (m) => ask("setMandate", "LEASH_SET_MANDATE", [m]) }} />
        <Panel title="Request a pause">
          <p className="text-sm text-muted">{agent === zeroAddress ? "The agent is already paused." : <>Trading as <Mono>{short(agent)}</Mono>. The pause applies once a reviewer approves it.</>}</p>
          <button type="button" disabled={propose.pending || agent === zeroAddress} className="btn btn--danger mt-4 w-full"
            onClick={() => ask("setAgent", "LEASH_SET_AGENT", [zeroAddress])}>
            <Pause aria-hidden size={16} weight="fill" /> Request pause
          </button>
        </Panel>
        <Panel title="Request a withdrawal">
          <div className="grid grid-cols-2 gap-2">
            {(["token0", "token1"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={token === t} onClick={() => setToken(t)}
                className={`btn text-sm ${token === t ? "border-cool text-cool" : ""}`}>{t === "token0" ? "Token 0" : "Token 1"}</button>
            ))}
          </div>
          <Field id={ids.a} label="Amount" hint={`Vault balance: ${amountFmt(balances[token])}. Paid to the account, not a key.`} error={amount && !amountOk ? "Enter an amount above 0, up to the balance." : null}>
            <input id={ids.a} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} num`} />
          </Field>
          <button type="button" disabled={propose.pending || !amountOk} className="btn btn--primary mt-4 w-full"
            onClick={() => ask("withdraw", "LEASH_WITHDRAW", [tokens[token], parseEther(amount)])}>
            Request withdrawal
          </button>
        </Panel>
        <Panel title="Review a request">
          <Field id={ids.t} label="Request ID" hint="Shown to the proposer after a request." error={txId && !idOk ? "A whole number." : null}>
            <input id={ids.t} inputMode="numeric" value={txId} onChange={(e) => setTxId(e.target.value.trim())} className={`${inputCls} num`} />
          </Field>
          <div className="mt-4 flex gap-2">
            <button type="button" disabled={!idOk || review.pending} className="btn btn--primary flex-1"
              onClick={() => review.write({ address: owner, abi: accountAbi, functionName: "approveTimeLockExecution", args: [BigInt(txId)] })}>Approve</button>
            <button type="button" disabled={!idOk || review.pending} className="btn flex-1"
              onClick={() => review.write({ address: owner, abi: accountAbi, functionName: "cancelTimeLockExecution", args: [BigInt(txId)] })}>Cancel</button>
          </div>
          <Status {...review} />
        </Panel>
      </div>
      <Status {...propose} status={requested ? `Requested. Request ID ${BigInt(requested)}: a reviewer can approve it after the 1-day wait.` : propose.status} />
    </div>
  );
}

const inputCls = "measured h-11 w-full rounded-[var(--radius-pill)] border border-line-2 bg-surface-2 px-3 text-base text-fg placeholder:text-muted focus-visible:outline-offset-[-2px] aria-[invalid=true]:border-fail";

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="p-6">
      <h3 className="mb-4 text-xl">{title}</h3>
      {children}
    </section>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error: string | null; children: ReactNode }) {
  return (
    <div className="mt-3">
      <label htmlFor={id} className="text-sm font-medium text-muted">{label}</label>
      <div className="mt-1.5">{children}</div>
      {error ? <p id={`${id}-err`} className="mt-1 text-sm text-fail">{error}</p>
        : hint ? <p id={`${id}-hint`} className="mt-1 text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

function Submit({ pending, icon, children }: { pending: boolean; icon?: ReactNode; children: ReactNode }) {
  return (
    <button type="submit" disabled={pending}
      className="btn btn--primary mt-4 w-full">
      {pending ? <CircleNotch aria-hidden size={16} className="animate-spin motion-reduce:animate-none" /> : icon}
      {children}
    </button>
  );
}

function Status({ status, ok, failed }: { status: string | null; ok: boolean; failed: boolean }) {
  return (
    <p role="status" aria-live="polite" className={`mt-3 flex min-h-5 items-start gap-1.5 text-sm ${ok ? "text-pass" : failed ? "text-fail" : "text-muted"}`}>
      {status && ok && <CheckCircle aria-hidden size={16} weight="fill" className="mt-0.5 shrink-0" />}
      {status && failed && <WarningCircle aria-hidden size={16} weight="fill" className="mt-0.5 shrink-0" />}
      {status}
    </p>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-[var(--radius-card)] bg-surface p-5 leading-relaxed text-ink-2">{children}</p>;
}
function Mono({ children }: { children: ReactNode }) {
  return <span className="measured text-fg">{children}</span>;
}
