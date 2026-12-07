// ダッシュボードの集計(DESIGN.md 3.1)。D1 から読んだ一覧を、欄ごとに分けて並べる
import { addDays } from "./dates";
import type { CommissionStatus } from "./status";

/** 外注の納品待ちを出すのは、納期が何日以内からか */
export const COMMISSION_SOON_DAYS = 14;

type CommissionLike = { status: CommissionStatus; due_date: string | null; payment_due_date: string | null; id: number };

export type PendingCommissions<T> = {
  /** 合意・制作中で、納期が14日以内か過ぎたもの */
  delivery: T[];
  /** 納品済(検収待ち) */
  acceptance: T[];
  /** 検収済(支払い待ち) */
  payment: T[];
};

const byDate = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

export function pendingCommissions<T extends CommissionLike>(list: T[], today: string): PendingCommissions<T> {
  const until = addDays(today, COMMISSION_SOON_DAYS);
  return {
    delivery: list
      .filter((c) => (c.status === "agreed" || c.status === "in_progress") && c.due_date !== null && c.due_date <= until)
      .sort((a, b) => byDate(a.due_date, b.due_date) || a.id - b.id),
    acceptance: list.filter((c) => c.status === "delivered").sort((a, b) => byDate(a.due_date, b.due_date) || a.id - b.id),
    payment: list.filter((c) => c.status === "accepted").sort((a, b) => byDate(a.payment_due_date, b.payment_due_date) || a.id - b.id),
  };
}

export type WorkItem = { kind: "task" | "action_item"; id: number; due_date: string | null };

/** 自分のタスクとアクションアイテムを、締切の近い順に1列にする。締切のないものは最後 */
export function mergeMyWork<T extends WorkItem>(items: T[]): T[] {
  return [...items].sort((a, b) => byDate(a.due_date, b.due_date) || (a.kind === b.kind ? a.id - b.id : a.kind === "task" ? -1 : 1));
}
