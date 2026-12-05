export const short = (h: string, n = 6) => (h.length > 2 * n + 2 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h);
export const amount = (s: string) => Number(s).toLocaleString("en-US", { maximumFractionDigits: 4 });
export const pct = (a: string, b: string) => (Number(b) > 0 ? Math.min(100, (100 * Number(a)) / Number(b)) : 0);
export const date = (unix: number) =>
  new Date(unix * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
export function relative(unix: number, now: number) {
  const s = unix - now;
  const abs = Math.abs(s);
  const [v, u] = abs < 3600 ? [Math.round(abs / 60), "min"] : abs < 86400 ? [Math.round(abs / 3600), "h"] : [Math.round(abs / 86400), "d"];
  return s >= 0 ? `in ${v} ${u}` : `${v} ${u} ago`;
}
