import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container flex min-h-[60dvh] flex-col justify-center py-24">
      <h1 className="text-[length:var(--text-display-s)]">No agent at that address</h1>
      <p className="lead mt-6 text-ink-2">Leash only shows vaults from its own deployment.</p>
      <Link href="/#agents" className="btn mt-10 self-start">Back to agents</Link>
    </div>
  );
}
