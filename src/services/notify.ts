// 通知を届ける(DESIGN.md 3.5)。v1 は notifications テーブルに書くだけ。
// メールや Discord を足すときは、ここに届け方を増やす。中身は domain/notify.ts で決める
import { nowIso, todayJst } from "../domain/dates";
import { dueNotifications, type DueItem, type NotificationRow } from "../domain/notify";
import { ACTIVE_RELEASE_STATUSES } from "../domain/status";
import { songNameSql } from "../domain/song";

/**
 * 通知を書く文。データを変える文と同じ batch に入れる。
 * idSql を渡すと、同じ batch で作った行の ID をリンクの末尾に足す
 */
export function notifyStmts(db: D1Database, rows: (NotificationRow | null)[], opts: { at?: string; idSql?: string; id?: number } = {}): D1PreparedStatement[] {
  const at = opts.at ?? nowIso();
  return rows
    .filter((r): r is NotificationRow => r !== null)
    .map((r) => {
      if (opts.idSql) {
        return db
          .prepare(`INSERT OR IGNORE INTO notifications (user_id, kind, title, link, dedupe_key, created_at) VALUES (?, ?, ?, ? || ${opts.idSql}, ?, ?)`)
          .bind(r.user_id, r.kind, r.title, r.link, r.dedupe_key, at);
      }
      const link = opts.id !== undefined ? `${r.link}${opts.id}` : r.link;
      return db
        .prepare("INSERT OR IGNORE INTO notifications (user_id, kind, title, link, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(r.user_id, r.kind, r.title, link, r.dedupe_key, at);
    });
}

const ACTIVE = ACTIVE_RELEASE_STATUSES.map((s) => `'${s}'`).join(", ");

/**
 * 毎朝の cron。担当のいる未完了のタスクとアクションアイテムのうち、締切が近いものと過ぎたものを知らせる。
 * 作品が企画中・制作中のタスクだけを見る。利用を止めた人には出さない。何件作ったかを返す
 */
export async function runDueNotifications(db: D1Database, now: Date = new Date()): Promise<number> {
  const today = todayJst(now);
  const [tasks, actions] = await db.batch<DueItem>([
    db.prepare(
      `SELECT 'task' AS target, t.id,
         CASE WHEN st.id IS NOT NULL THEN ${songNameSql("s")} || ' / ' || st.name
              WHEN s.id IS NOT NULL THEN ${songNameSql("s")} || ' / ' || t.title ELSE t.title END AS name,
         t.assignee_id, t.due_date
       FROM tasks t
       JOIN releases r ON r.id = t.release_id AND r.deleted_at IS NULL AND r.status IN (${ACTIVE})
       JOIN users u ON u.id = t.assignee_id AND u.disabled_at IS NULL
       LEFT JOIN songs s ON s.id = t.song_id
       LEFT JOIN release_steps st ON st.id = t.step_id
       WHERE t.deleted_at IS NULL AND t.status != 'done' AND t.due_date IS NOT NULL`,
    ),
    // タスクにしたものはタスクの側で知らせる(タスクを消していたら、アクションアイテムで知らせる)
    db.prepare(
      `SELECT 'action_item' AS target, a.id, a.content AS name, a.assignee_id, a.due_date
       FROM action_items a
       JOIN users u ON u.id = a.assignee_id AND u.disabled_at IS NULL
       LEFT JOIN tasks t ON t.id = a.task_id AND t.deleted_at IS NULL
       WHERE a.deleted_at IS NULL AND a.status = 'open' AND a.due_date IS NOT NULL AND t.id IS NULL`,
    ),
  ]);
  const rows = dueNotifications([...(tasks?.results ?? []), ...(actions?.results ?? [])], today);
  if (rows.length === 0) return 0;
  const res = await db.batch(notifyStmts(db, rows, { at: nowIso(now) }));
  return res.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
}
