// 日付は日本時間の暦日を YYYY-MM-DD の文字列で扱う(DESIGN.md 6 章)。
// Workers の Date は UTC で動くので、地方時に頼らず UTC の暦として計算する。

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 実在する日付の YYYY-MM-DD か */
export function isDate(s: string | null | undefined): s is string {
  if (!s) return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function toUtc(date: string): Date {
  if (!isDate(date)) throw new Error(`日付の形式が正しくありません: ${date}`);
  return new Date(`${date}T00:00:00Z`);
}

function fromUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** 日本時間の今日 */
export function todayJst(now: Date = new Date()): string {
  return fromUtc(new Date(now.getTime() + JST_OFFSET_MS));
}

export function addDays(date: string, days: number): string {
  return fromUtc(new Date(toUtc(date).getTime() + days * DAY_MS));
}

/** b − a の日数 */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / DAY_MS);
}

export function weekday(date: string): string {
  return WEEKDAYS[toUtc(date).getUTCDay()]!;
}

/** 2026年12月30日(水) */
export function formatLong(date: string): string {
  const d = toUtc(date);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${weekday(date)})`;
}

/** 12/30(水)。年が今日と違えば 2027/1/5(火) */
export function formatShort(date: string, today?: string): string {
  const d = toUtc(date);
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${weekday(date)})`;
  if (today && today.slice(0, 4) !== date.slice(0, 4)) return `${d.getUTCFullYear()}/${md}`;
  return md;
}

export type DueState = "none" | "done" | "overdue" | "today" | "soon" | "later";

/**
 * 締切の状態。未完了のものだけが期限切れや7日以内になる
 * - overdue: 締切 < 今日
 * - today: 締切 = 今日(「7日以内」に含める)
 * - soon: 今日 < 締切 ≤ 今日 + 7日
 */
export function dueState(due: string | null, today: string, done: boolean): DueState {
  if (!due) return "none";
  if (done) return "done";
  const n = diffDays(today, due);
  if (n < 0) return "overdue";
  if (n === 0) return "today";
  if (n <= 7) return "soon";
  return "later";
}

/** 「あと3日」「今日まで」「2日超過」 */
export function remainingLabel(due: string, today: string): string {
  const n = diffDays(today, due);
  if (n === 0) return "今日まで";
  if (n > 0) return `あと${n}日`;
  return `${-n}日超過`;
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
