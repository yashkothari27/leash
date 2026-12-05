"use server";
// Read-only: the API only simulates these calls against the chain, nothing is sent or signed with real keys.
import { api, ApiError, type Attack } from "@/lib/api";

export type AttackState = { results: Attack[] | null; error: string | null; ranAt: number | null };

export async function runAttacks(vault: string): Promise<AttackState> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(vault)) return { results: null, error: "Invalid agent address.", ranAt: null };
  try {
    return { results: await api.attacks(vault), error: null, ranAt: Date.now() };
  } catch (e) {
    return { results: null, error: e instanceof ApiError ? e.message : "Unexpected error.", ranAt: null };
  }
}
