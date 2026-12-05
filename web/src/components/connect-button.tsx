"use client";

import { useEffect, useRef, useState } from "react";
import { CircleNotch, SignOut, Wallet } from "@phosphor-icons/react";
import { useConnect, useConnection, useConnectors, useDisconnect } from "wagmi";
import { short } from "@/lib/format";

export function ConnectButton() {
  const { address, status } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  const base = "btn text-sm whitespace-nowrap";

  if (status === "connected" && address) {
    return (
      <button type="button" onClick={() => disconnect.mutate()} title="Disconnect"
        className={`${base} hover:text-fail`}>
        <span className="measured">{short(address, 4)}</span>
        <SignOut aria-hidden size={16} />
        <span className="sr-only">Disconnect wallet</span>
      </button>
    );
  }

  const busy = connect.isPending || status === "connecting" || status === "reconnecting";
  return (
    <div className="relative" ref={menu}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} disabled={busy}
        onClick={() => (connectors.length === 1 ? connect.mutate({ connector: connectors[0] }) : setOpen((o) => !o))}
        className={base}>
        {busy ? <CircleNotch aria-hidden size={16} className="animate-spin motion-reduce:animate-none" /> : <Wallet aria-hidden size={16} className="hidden sm:inline" />}
        {busy ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-56 rounded-[var(--radius-card)] border border-line-2 bg-surface p-1">
          {connectors.map((c) => (
            <button key={c.uid} role="menuitem" type="button"
              onClick={() => { setOpen(false); connect.mutate({ connector: c }); }}
              className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-[var(--radius-pill)] px-3 text-left text-sm hover:bg-surface-2 active:bg-bg">
              {c.name}
            </button>
          ))}
        </div>
      )}
      {connect.error && (
        <p role="alert" className="absolute right-0 mt-2 w-64 rounded-[var(--radius-pill)] bg-bad-soft p-3 text-sm text-fail">
          {/provider not found/i.test(connect.error.message) ? "No browser wallet found. Install MetaMask or another wallet." : connect.error.message.split("\n")[0]}
        </p>
      )}
    </div>
  );
}
