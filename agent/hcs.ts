// Hedera Consensus Service audit log. Every agent decision is hashed; the hash goes on-chain
// in LeashVault.swap(decisionId) and the full record goes to an HCS topic. Anyone can later
// pull the record from the mirror node, re-hash it and match it to the trade.
import { createHash } from "node:crypto";
import { Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hashgraph/sdk";

export type Decision = {
  agent: string; // ENS name, e.g. alpha.yash.eth
  observed: Record<string, unknown>; // prices/signals the agent saw
  reasoning: string; // why it acted
  action: { pool: string; zeroForOne: boolean; amountIn: string; minOut: string };
  ts: number;
};

// keys sorted at every level so the same decision always hashes the same
const canonical = (v: unknown): string =>
  v && typeof v === "object" && !Array.isArray(v)
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(",")}}`
    : Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : JSON.stringify(v);

export const decisionId = (d: Decision): `0x${string}` =>
  `0x${createHash("sha256").update(canonical(d)).digest("hex")}`;

export const hederaClient = () => {
  const key = process.env.HEDERA_PRIVATE_KEY!;
  // a 0x hex key is ECDSA; passed as a bare string the SDK reads it as ED25519 and signatures fail
  return Client.forTestnet().setOperator(process.env.HEDERA_ACCOUNT_ID!, key.startsWith("0x") ? PrivateKey.fromStringECDSA(key) : key);
};

export async function createTopic(client: Client): Promise<string> {
  const rx = await (await new TopicCreateTransaction().setTopicMemo("leash audit log").execute(client)).getReceipt(client);
  return rx.topicId!.toString();
}

export async function logDecision(client: Client, topicId: string, d: Decision) {
  const id = decisionId(d);
  // ponytail: one message per decision; HCS chunks automatically above 1KB
  const rx = await (await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(JSON.stringify({ id, ...d }))
    .execute(client)).getReceipt(client);
  return { id, sequence: Number(rx.topicSequenceNumber) };
}

/** Pull the whole log from the public mirror node and check every record's hash. */
export async function verifyLog(topicId: string) {
  const base = "https://testnet.mirrornode.hedera.com";
  type Msg = { message: string; sequence_number: number; consensus_timestamp: string };
  const messages: Msg[] = [];
  let next: string | null = `/api/v1/topics/${topicId}/messages?limit=100`;
  while (next) {
    const res: Response = await fetch(base + next);
    if (!res.ok) throw new Error(`mirror node ${res.status}`);
    const page = (await res.json()) as { messages: Msg[]; links?: { next: string | null } };
    messages.push(...page.messages);
    next = page.links?.next ?? null;
  }
  // records above 1KB arrive as chunks and fail JSON.parse: reassemble before parsing
  return joinChunks(messages).map((m) => {
    const { id, ...d } = JSON.parse(m.text);
    return { seq: m.seq, at: m.at, id: id as string, valid: decisionId(d as Decision) === id, decision: d as Decision };
  });
}

type Chunk = { message: string; sequence_number: number; consensus_timestamp: string;
  chunk_info?: { initial_transaction_id: unknown; number: number; total: number } | null };

/** Merge HCS chunked messages. `at` is the time the LAST chunk reached consensus. */
export function joinChunks(messages: Chunk[]) {
  const groups = new Map<string, Chunk[]>();
  for (const m of messages) {
    const k = m.chunk_info ? JSON.stringify(m.chunk_info.initial_transaction_id) : `seq:${m.sequence_number}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  return [...groups.values()]
    .filter((g) => g.length === (g[0].chunk_info?.total ?? 1)) // incomplete records don't count
    .map((g) => {
      g.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1));
      const last = g[g.length - 1];
      return {
        seq: last.sequence_number, at: Number(last.consensus_timestamp),
        text: Buffer.concat(g.map((m) => Buffer.from(m.message, "base64"))).toString(),
      };
    });
}
