import type { Metadata } from "next";
import { Atkinson_Hyperlegible_Mono, Host_Grotesk } from "next/font/google";
import Link from "next/link";
import { ConnectButton } from "@/components/connect-button";
import { Providers } from "@/components/providers";
import "./globals.css";

const host = Host_Grotesk({ variable: "--font-host", subsets: ["latin"], weight: ["400", "500"] });
const atkinson = Atkinson_Hyperlegible_Mono({ variable: "--font-atkinson", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: { default: "Leash · verifiable guardrails for AI trading agents", template: "%s · Leash" },
  description: "Owner-set limits enforced inside the Uniswap v4 pool, reasoning logged before every trade.",
};

const layers = [
  { term: "Rules", value: "Readable on chain" },
  { term: "Enforcement", value: "A Uniswap v4 hook" },
  { term: "Reasoning", value: "Logged on Hedera" },
  { term: "Reputation", value: "ERC-8004" },
];

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${host.variable} ${atkinson.variable} h-full antialiased`}>
      <body className="flex min-h-dvh flex-col font-sans">
        <Providers>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-primary focus:px-3 focus:py-2 focus:text-on-primary">
          Skip to content
        </a>
        <header className="border-b border-line">
          <nav aria-label="Main" className="container flex h-[72px] items-center justify-between gap-6">
            <Link href="/" aria-label="Leash, home" className="text-xl font-medium tracking-[-0.02em]">Leash</Link>
            <div className="flex items-center gap-6 text-sm text-muted">
              <Link href="/#agents" className="hover:text-fg active:text-primary">Agents</Link>
              <Link href="/#how" className="hidden hover:text-fg active:text-primary sm:inline">How it works</Link>
              <ConnectButton />
            </div>
          </nav>
        </header>
        <main id="main" className="w-full flex-1">{children}</main>
        <footer className="border-t border-line bg-surface-2">
          <div className="container grid grid-cols-1 gap-10 py-16 lg:grid-cols-12">
            <p className="text-3xl font-medium tracking-[-0.03em] lg:col-span-4">Leash</p>
            <dl className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-4 lg:col-span-8">
              {layers.map((l) => (
                <div key={l.term} className="border-t border-line-2 pt-3">
                  <dt className="text-sm text-muted">{l.term}</dt>
                  <dd className="mt-1">{l.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </footer>
        </Providers>
      </body>
    </html>
  );
}
