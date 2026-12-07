// 通知の一覧と既読(DESIGN.md 3.5)。どれも自分の通知だけを扱う
import { nowIso } from "../domain/dates";
import type { NotificationKind } from "../domain/notify";

export type Notification = { id: number; kind: NotificationKind; title: string; link: string; created_at: string; read_at: string | null };

export async function unreadCount(db: D1Database, userId: number): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL").bind(userId).first<{ n: number }>();
  return row?.n ?? 0;
}

/** 未読を先に、新しい順。onlyUnread なら未読だけ */
export async function listNotifications(db: D1Database, userId: number, opts: { onlyUnread?: boolean; limit?: number } = {}): Promise<Notification[]> {
  const { results } = await db
    .prepare(
      `SELECT id, kind, title, link, created_at, read_at FROM notifications WHERE user_id = ? ${opts.onlyUnread ? "AND read_at IS NULL" : ""}
       ORDER BY read_at IS NOT NULL, created_at DESC, id DESC LIMIT ?`,
    )
    .bind(userId, opts.limit ?? 100)
    .all<Notification>();
  return results;
}

/** 自分の通知を1件既読にして、その通知を返す。ほかの人の通知なら null */
export async function readNotification(db: D1Database, userId: number, id: number): Promise<Notification | null> {
  const n = await db
    .prepare("SELECT id, kind, title, link, created_at, read_at FROM notifications WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<Notification>();
  if (!n) return null;
  if (!n.read_at) await db.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?").bind(nowIso(), id, userId).run();
  return n;
}

export async function readAllNotifications(db: D1Database, userId: number) {
  await db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(nowIso(), userId).run();
}
