import { nowIso } from "../domain/dates";
import { auditStmt, diff, lastIdOf } from "../services/audit";
import type { Tool } from "./types";

export type ToolInput = { name: string; url: string; description: string; sort_order: number };

export async function listTools(db: D1Database): Promise<Tool[]> {
  const { results } = await db.prepare("SELECT id, name, url, description, sort_order FROM tools WHERE deleted_at IS NULL ORDER BY sort_order, id").all<Tool>();
  return results;
}

export async function getTool(db: D1Database, id: number): Promise<Tool | null> {
  return db.prepare("SELECT id, name, url, description, sort_order FROM tools WHERE id = ? AND deleted_at IS NULL").bind(id).first<Tool>();
}

export async function createTool(db: D1Database, userId: number, t: ToolInput) {
  const now = nowIso();
  await db.batch([
    db
      .prepare("INSERT INTO tools (name, url, description, sort_order, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(t.name, t.url, t.description, t.sort_order, now, userId, now, userId),
    auditStmt(db, { userId, entityType: "tool", entityId: lastIdOf("tools"), action: "create", summary: `ツール「${t.name}」を追加`, at: now }),
  ]);
}

export async function updateTool(db: D1Database, userId: number, before: Tool, t: ToolInput) {
  const changes = diff(before, t, ["name", "url", "description", "sort_order"]);
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db
      .prepare("UPDATE tools SET name = ?, url = ?, description = ?, sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ?")
      .bind(t.name, t.url, t.description, t.sort_order, now, userId, before.id),
    auditStmt(db, { userId, entityType: "tool", entityId: before.id, action: "update", summary: `ツール「${t.name}」を変更`, changes, at: now }),
  ]);
}

export async function deleteTool(db: D1Database, userId: number, tool: Tool) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE tools SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, tool.id),
    auditStmt(db, { userId, entityType: "tool", entityId: tool.id, action: "delete", summary: `ツール「${tool.name}」を削除`, at: now }),
  ]);
}
