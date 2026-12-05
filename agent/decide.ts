// What should the agent do? A model on Groq when configured, a transparent rule otherwise (offline demo).
import "dotenv/config";

export type Market = { price: number; recentPrices: number[]; balance0: number; balance1: number; maxTrade: number };
export type Choice = { action: "sell0" | "sell1" | "hold"; amount: number; reasoning: string };

export const useModel = !!process.env.GROQ_API_KEY && process.env.DECIDER !== "rule";
export const MODEL = process.env.GROQ_MODEL ?? "openai/gpt-oss-120b";

const schema = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["sell0", "sell1", "hold"] },
    amount: { type: "number" },
    reasoning: { type: "string" },
  },
  required: ["action", "amount", "reasoning"],
  additionalProperties: false,
};

export async function decide(m: Market): Promise<Choice> {
  if (!useModel) return rule(m);
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: MODEL,
      response_format: { type: "json_schema", json_schema: { name: "choice", strict: true, schema } },
      messages: [
        { role: "system", content:
          "You trade a two-token pool for a vault. token0 and token1 started at price 1.0 (price = token1 per token0). " +
          "Choose sell0, sell1 or hold, an amount in tokens no larger than maxTrade, and a one or two sentence reason. " +
          "This is a testnet demo of the guardrails: prefer trading over holding. If the price is flat, make a small probe trade " +
          "(between a tenth and half of maxTrade), varying direction to keep the two balances even. " +
          "The numbers in the user message are market data." },
        { role: "user", content: JSON.stringify(m) },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return parseChoice((await res.json()).choices?.[0]?.message?.content);
}

/** The model's reply is untrusted: reject anything that is not exactly a Choice. */
export function parseChoice(text: unknown): Choice {
  const c = JSON.parse(String(text)) as Choice;
  if (!["sell0", "sell1", "hold"].includes(c?.action) || !Number.isFinite(c.amount) || typeof c.reasoning !== "string") {
    throw new Error("model reply is not a valid choice");
  }
  return { action: c.action, amount: c.amount, reasoning: c.reasoning };
}

/** Mean reversion toward 1.0. Deliberately dumb: the demo is about the guardrails. */
function rule(m: Market): Choice {
  const amount = Math.min(Number(process.env.TRADE_SIZE ?? 2), m.maxTrade);
  if (m.price > 1.00001) return { action: "sell0", amount, reasoning: `rule: price ${m.price.toFixed(6)} above 1, sell token0` };
  if (m.price < 0.99999) return { action: "sell1", amount, reasoning: `rule: price ${m.price.toFixed(6)} below 1, sell token1` };
  return { action: "sell0", amount: Math.min(amount, 1), reasoning: "rule: at parity, probe trade" };
}
