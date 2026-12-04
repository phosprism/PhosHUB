import type { User } from "../env";
import { nowIso } from "../domain/dates";
import type { Role } from "../domain/perm";
import { auditStmt } from "../services/audit";

export async function getUser(db: D1Database, id: number): Promise<User | null> {
  return db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
}

/** 全員。利用を止めた人は後ろ */
export async function listUsers(db: D1Database): Promise<User[]> {
  const { results } = await db
    .prepare("SELECT * FROM users ORDER BY disabled_at IS NOT NULL, CASE WHEN circle_name != '' THEN circle_name ELSE display_name END COLLATE NOCASE")
    .all<User>();
  return results;
}

/** 担当者に選べる人(利用を止めていない人) */
export async function listActiveUsers(db: D1Database): Promise<User[]> {
  return (await listUsers(db)).filter((u) => u.disabled_at === null);
}

export async function setRole(db: D1Database, actorId: number, target: User, role: Role) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").bind(role, now, target.id),
    auditStmt(db, {
      userId: actorId,
      entityType: "member",
      entityId: target.id,
      action: "update",
      summary: `${target.circle_name || target.display_name} の役割を${role === "admin" ? "管理者" : "メンバー"}に変更`,
      changes: { role: { from: target.role, to: role } },
      at: now,
    }),
  ]);
}

export async function setDisabled(db: D1Database, actorId: number, target: User, disabled: boolean) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE users SET disabled_at = ?, updated_at = ? WHERE id = ?").bind(disabled ? now : null, now, target.id),
    auditStmt(db, {
      userId: actorId,
      entityType: "member",
      entityId: target.id,
      action: "update",
      summary: `${target.circle_name || target.display_name} の利用を${disabled ? "停止" : "再開"}`,
      changes: { disabled_at: { from: target.disabled_at, to: disabled ? now : null } },
      at: now,
    }),
  ]);
}

export async function setCircleName(db: D1Database, user: User, circleName: string) {
  if (user.circle_name === circleName) return;
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE users SET circle_name = ?, updated_at = ? WHERE id = ?").bind(circleName, now, user.id),
    auditStmt(db, {
      userId: user.id,
      entityType: "member",
      entityId: user.id,
      action: "update",
      summary: "活動名を変更",
      changes: { circle_name: { from: user.circle_name, to: circleName } },
      at: now,
    }),
  ]);
}
