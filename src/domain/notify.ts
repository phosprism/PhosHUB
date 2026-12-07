// 通知の中身を決める純粋関数(DESIGN.md 3.5)。誰に・何を・どこへを決めるだけで、届け方は services/notify.ts
import { addDays, formatShort } from "./dates";

export type NotificationKind = "assigned" | "due_soon" | "overdue" | "delivered";

export type NotificationRow = {
  user_id: number;
  kind: NotificationKind;
  title: string;
  /** 開く画面のパス。id が同じ batch で作る行なら、パスの前半だけを持ち、id は SQL で足す */
  link: string;
  dedupe_key: string | null;
};

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  assigned: "担当",
  due_soon: "締切が近い",
  overdue: "期限切れ",
  delivered: "納品",
};

/** 締切が近いと知らせるのは、締切まで何日以内からか */
export const DUE_SOON_DAYS = 3;

export type AssignTarget = "task" | "action_item" | "commission";

const TARGET_TEXT: Record<AssignTarget, { label: string; role: string; path: string }> = {
  task: { label: "タスク", role: "担当", path: "/tasks/" },
  action_item: { label: "アクションアイテム", role: "担当", path: "/action-items/" },
  commission: { label: "外注依頼", role: "窓口", path: "/commissions/" },
};

const clipTitle = (s: string) => (s.length > 120 ? `${s.slice(0, 119)}…` : s);

/**
 * 担当(外注依頼は窓口)を割り当てたときの通知。
 * 割り当てた本人が自分を選んだときと、担当が変わっていないときは出さない
 */
export function assignedNotification(e: { target: AssignTarget; name: string; to: number | null; from: number | null; actorId: number }): NotificationRow | null {
  if (e.to === null || e.to === e.actorId || e.to === e.from) return null;
  const t = TARGET_TEXT[e.target];
  return { user_id: e.to, kind: "assigned", title: clipTitle(`${t.label}「${e.name}」の${t.role}になりました`), link: t.path, dedupe_key: null };
}

/** 外注依頼が納品済になったときの通知。窓口が自分で納品済にしたときは出さない */
export function deliveredNotification(e: { name: string; ownerId: number | null; actorId: number }): NotificationRow | null {
  if (e.ownerId === null || e.ownerId === e.actorId) return null;
  return { user_id: e.ownerId, kind: "delivered", title: clipTitle(`外注依頼「${e.name}」が納品されました`), link: "/commissions/", dedupe_key: null };
}

export type DueItem = { target: "task" | "action_item"; id: number; name: string; assignee_id: number; due_date: string };

/**
 * 毎朝の締切の通知。締切まで DUE_SOON_DAYS 日以内なら「締切が近い」、過ぎていたら「期限切れ」。
 * dedupe_key に締切日を入れるので、同じ締切では1回ずつしか出ない(締切が変われば、また出る)。
 * cron が1日動かなくても、次の日に拾えるように「ちょうど3日後」ではなく「3日以内」で判定する
 */
export function dueNotifications(items: DueItem[], today: string): NotificationRow[] {
  const soon = addDays(today, DUE_SOON_DAYS);
  const out: NotificationRow[] = [];
  for (const it of items) {
    if (it.due_date > soon) continue;
    const overdue = it.due_date < today;
    const path = it.target === "task" ? `/tasks/${it.id}` : `/action-items/${it.id}`;
    const day = formatShort(it.due_date, today);
    out.push({
      user_id: it.assignee_id,
      kind: overdue ? "overdue" : "due_soon",
      title: clipTitle(overdue ? `「${it.name}」の締切(${day})を過ぎています` : `「${it.name}」の締切は ${day} です`),
      link: path,
      dedupe_key: `${overdue ? "overdue" : "due"}:${it.target}:${it.id}:${it.due_date}`,
    });
  }
  return out;
}
