// 削除したデータの一覧と復元(DESIGN.md 4.2)。親と同じ時刻に消えた子は、親と一緒に戻す
import { nowIso } from "../domain/dates";
import { auditStmt, type EntityType } from "../services/audit";
import { songNameSql } from "../domain/song";

export const TRASH_TYPES = ["release", "song", "step", "task", "vendor", "commission", "tool"] as const;
export type TrashType = (typeof TRASH_TYPES)[number];

export const TRASH_LABEL: Record<TrashType, string> = { release: "作品", song: "楽曲", step: "工程", task: "作品タスク", vendor: "取引先", commission: "外注依頼", tool: "ツール" };

export type TrashRow = { type: TrashType; id: number; name: string; parent: string; deleted_at: string; deleted_by_name: string | null };

const BY = "CASE WHEN u.id IS NULL THEN NULL WHEN u.circle_name != '' THEN u.circle_name ELSE u.display_name END AS deleted_by_name";

// 親ごと消えたものは親から戻すので、一覧には出さない
const LIST_SQL: Record<TrashType, string> = {
  release: `SELECT 'release' AS type, x.id, x.title AS name, '' AS parent, x.deleted_at, ${BY}
    FROM releases x LEFT JOIN users u ON u.id = x.deleted_by WHERE x.deleted_at IS NOT NULL`,
  song: `SELECT 'song' AS type, x.id, ${songNameSql("x")} AS name, r.title AS parent, x.deleted_at, ${BY}
    FROM songs x JOIN releases r ON r.id = x.release_id AND r.deleted_at IS NULL LEFT JOIN users u ON u.id = x.deleted_by WHERE x.deleted_at IS NOT NULL`,
  step: `SELECT 'step' AS type, x.id, x.name AS name, r.title AS parent, x.deleted_at, ${BY}
    FROM release_steps x JOIN releases r ON r.id = x.release_id AND r.deleted_at IS NULL LEFT JOIN users u ON u.id = x.deleted_by WHERE x.deleted_at IS NOT NULL`,
  task: `SELECT 'task' AS type, x.id, x.title AS name, r.title AS parent, x.deleted_at, ${BY}
    FROM tasks x JOIN releases r ON r.id = x.release_id AND r.deleted_at IS NULL LEFT JOIN users u ON u.id = x.deleted_by
    WHERE x.deleted_at IS NOT NULL AND x.song_id IS NULL`,
  vendor: `SELECT 'vendor' AS type, x.id, x.name AS name, '' AS parent, x.deleted_at, ${BY}
    FROM vendors x LEFT JOIN users u ON u.id = x.deleted_by WHERE x.deleted_at IS NOT NULL`,
  commission: `SELECT 'commission' AS type, x.id, x.title AS name, v.name AS parent, x.deleted_at, ${BY}
    FROM commissions x JOIN vendors v ON v.id = x.vendor_id LEFT JOIN users u ON u.id = x.deleted_by WHERE x.deleted_at IS NOT NULL`,
  tool: `SELECT 'tool' AS type, x.id, x.name AS name, '' AS parent, x.deleted_at, ${BY}
    FROM tools x LEFT JOIN users u ON u.id = x.deleted_by WHERE x.deleted_at IS NOT NULL`,
};

export async function listTrash(db: D1Database, type: TrashType | null): Promise<TrashRow[]> {
  const types = type ? [type] : [...TRASH_TYPES];
  const sql = `${types.map((t) => LIST_SQL[t]).join(" UNION ALL ")} ORDER BY deleted_at DESC LIMIT 300`;
  const { results } = await db.prepare(sql).all<TrashRow>();
  return results;
}

export async function getTrash(db: D1Database, type: TrashType, id: number): Promise<TrashRow | null> {
  return db.prepare(`SELECT * FROM (${LIST_SQL[type]}) WHERE id = ?`).bind(id).first<TrashRow>();
}

// 楽曲と工程の組でタスクが欠けていれば作る(消えているあいだに足された楽曲や工程の分)。締切は見直しで入れる
const FILL_TASKS = `INSERT INTO tasks (release_id, song_id, step_id, created_at, created_by, updated_at, updated_by)
  SELECT s.release_id, s.id, st.id, ?1, ?2, ?1, ?2
  FROM songs s JOIN release_steps st ON st.release_id = s.release_id AND st.deleted_at IS NULL
  WHERE s.deleted_at IS NULL AND s.release_id = ?3
    AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.song_id = s.id AND t.step_id = st.id AND t.deleted_at IS NULL)`;

/** 復元する。戻したら true */
export async function restore(db: D1Database, userId: number, row: TrashRow): Promise<boolean> {
  const now = nowIso();
  const at = row.deleted_at;
  const id = row.id;
  const log = (entityType: EntityType, summary: string) => auditStmt(db, { userId, entityType, entityId: id, action: "restore", summary, at: now });
  const label = `${TRASH_LABEL[row.type]}「${row.name}」を復元`;
  switch (row.type) {
    case "release":
      await db.batch([
        db.prepare("UPDATE releases SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(id),
        ...["songs", "release_steps", "tasks"].map((t) =>
          db.prepare(`UPDATE ${t} SET deleted_at = NULL, deleted_by = NULL WHERE release_id = ? AND deleted_at = ?`).bind(id, at),
        ),
        log("release", label),
      ]);
      return true;
    case "song": {
      const song = await db.prepare("SELECT release_id FROM songs WHERE id = ?").bind(id).first<{ release_id: number }>();
      if (!song) return false;
      await db.batch([
        db.prepare("UPDATE songs SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(id),
        // 工程が消えているタスクは戻さない
        db
          .prepare(
            `UPDATE tasks SET deleted_at = NULL, deleted_by = NULL WHERE song_id = ? AND deleted_at = ?
             AND step_id IN (SELECT id FROM release_steps WHERE deleted_at IS NULL)`,
          )
          .bind(id, at),
        db.prepare(FILL_TASKS).bind(now, userId, song.release_id),
        log("song", label),
      ]);
      return true;
    }
    case "step": {
      const step = await db.prepare("SELECT release_id FROM release_steps WHERE id = ?").bind(id).first<{ release_id: number }>();
      if (!step) return false;
      await db.batch([
        db.prepare("UPDATE release_steps SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(id),
        // 楽曲が消えているタスクは戻さない
        db
          .prepare(
            `UPDATE tasks SET deleted_at = NULL, deleted_by = NULL WHERE step_id = ? AND deleted_at = ?
             AND song_id IN (SELECT id FROM songs WHERE deleted_at IS NULL)`,
          )
          .bind(id, at),
        db.prepare(FILL_TASKS).bind(now, userId, step.release_id),
        log("step", label),
      ]);
      return true;
    }
    case "task":
      await db.batch([db.prepare("UPDATE tasks SET deleted_at = NULL, deleted_by = NULL WHERE id = ? AND song_id IS NULL").bind(id), log("task", label)]);
      return true;
    case "vendor":
      await db.batch([db.prepare("UPDATE vendors SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(id), log("vendor", label)]);
      return true;
    case "commission":
      await db.batch([db.prepare("UPDATE commissions SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(id), log("commission", label)]);
      return true;
    case "tool":
      await db.batch([db.prepare("UPDATE tools SET deleted_at = NULL, deleted_by = NULL WHERE id = ?").bind(id), log("tool", label)]);
      return true;
  }
}
