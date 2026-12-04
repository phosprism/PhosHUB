import type { AuditRow } from "./types";

const SELECT = `SELECT a.*, CASE WHEN u.id IS NULL THEN NULL WHEN u.circle_name != '' THEN u.circle_name ELSE u.display_name END AS user_name
  FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id`;

export async function listAudit(
  db: D1Database,
  f: { entityType: string | null; userId: number | null; from: string | null; to: string | null; limit: number },
): Promise<AuditRow[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.entityType) {
    where.push("a.entity_type = ?");
    args.push(f.entityType);
  }
  if (f.userId !== null) {
    where.push("a.user_id = ?");
    args.push(f.userId);
  }
  // 日付は日本時間の暦日。UTC の日時と比べるため、9時間ずらした境界にする
  if (f.from) {
    where.push("a.at >= ?");
    args.push(new Date(`${f.from}T00:00:00+09:00`).toISOString());
  }
  if (f.to) {
    where.push("a.at < ?");
    args.push(new Date(new Date(`${f.to}T00:00:00+09:00`).getTime() + 86400_000).toISOString());
  }
  const sql = `${SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY a.id DESC LIMIT ?`;
  const { results } = await db.prepare(sql).bind(...args, f.limit).all<AuditRow>();
  return results;
}

export async function listAuditFor(db: D1Database, entityType: string, entityId: number): Promise<AuditRow[]> {
  const { results } = await db
    .prepare(`${SELECT} WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id DESC LIMIT 100`)
    .bind(entityType, entityId)
    .all<AuditRow>();
  return results;
}
