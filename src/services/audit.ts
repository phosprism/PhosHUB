// 操作ログ(DESIGN.md 4.1)。データを変える文と同じ DB.batch に入れて、片方だけ残らないようにする
import { nowIso } from "../domain/dates";

export type EntityType = "release" | "step" | "song" | "task" | "tool" | "member" | "vendor" | "commission" | "meeting" | "decision" | "action_item";
export type AuditAction = "create" | "update" | "delete" | "restore" | "status";

export type AuditEntry = {
  userId: number | null;
  entityType: EntityType;
  /** 数値の ID か、同じ batch で作った行を指す SQL の式(例: "(SELECT MAX(id) FROM releases)") */
  entityId: number | { sql: string };
  action: AuditAction;
  summary: string;
  changes?: Record<string, { from: unknown; to: unknown }> | null;
  at?: string;
};

export function auditStmt(db: D1Database, e: AuditEntry): D1PreparedStatement {
  const changes = e.changes && Object.keys(e.changes).length > 0 ? JSON.stringify(e.changes) : null;
  const at = e.at ?? nowIso();
  if (typeof e.entityId === "number") {
    return db
      .prepare("INSERT INTO audit_logs (at, user_id, entity_type, entity_id, action, summary, changes) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(at, e.userId, e.entityType, e.entityId, e.action, e.summary, changes);
  }
  return db
    .prepare(`INSERT INTO audit_logs (at, user_id, entity_type, entity_id, action, summary, changes) VALUES (?, ?, ?, ${e.entityId.sql}, ?, ?, ?)`)
    .bind(at, e.userId, e.entityType, e.action, e.summary, changes);
}

/** 変わった列だけを { 列: { from, to } } にする */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>, keys: (keyof T & string)[]) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of keys) {
    if (!(k in after)) continue;
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    if (a !== b) out[k] = { from: a, to: b };
  }
  return out;
}

/**
 * 同じ batch で直前に INSERT した行の ID。
 * D1 の batch は1つのトランザクションとして順に実行され、ほかの書き込みは割り込まない。
 * AUTOINCREMENT の ID は増える一方なので、MAX(id) が今入れた行になる
 */
export function lastIdOf(
  table: "releases" | "release_steps" | "songs" | "tasks" | "tools" | "vendors" | "commissions" | "meetings" | "decisions" | "action_items",
): { sql: string } {
  return { sql: `(SELECT MAX(id) FROM ${table})` };
}
