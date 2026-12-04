// 取引先台帳(DESIGN.md 3.3)。振込先の情報は持たない
import { nowIso } from "../domain/dates";
import type { VendorRole } from "../domain/status";
import { auditStmt, diff, lastIdOf } from "../services/audit";
import type { Vendor, VendorLink } from "./types";
import { songNameSql } from "../domain/song";

export type VendorInput = { name: string; contact: string; memo: string };
export type LinkInput = { label: string; url: string };
export type VendorSummary = Vendor & { roles: string; commission_count: number };

const COLS = "id, name, contact, memo, updated_at";

export async function listVendors(db: D1Database, f: { role: VendorRole | null; q: string }): Promise<VendorSummary[]> {
  const where = ["v.deleted_at IS NULL"];
  const args: string[] = [];
  if (f.role) {
    where.push("EXISTS (SELECT 1 FROM vendor_roles x WHERE x.vendor_id = v.id AND x.role = ?)");
    args.push(f.role);
  }
  if (f.q) {
    where.push("v.name LIKE ? ESCAPE '\\'");
    args.push(`%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  }
  const { results } = await db
    .prepare(
      `SELECT v.id, v.name, v.contact, v.memo, v.updated_at,
         COALESCE((SELECT GROUP_CONCAT(role) FROM vendor_roles r WHERE r.vendor_id = v.id), '') AS roles,
         (SELECT COUNT(*) FROM commissions c WHERE c.vendor_id = v.id AND c.deleted_at IS NULL) AS commission_count
       FROM vendors v WHERE ${where.join(" AND ")} ORDER BY v.name COLLATE NOCASE LIMIT 500`,
    )
    .bind(...args)
    .all<VendorSummary>();
  return results;
}

/** 選択肢用。削除していない取引先 */
export async function listVendorOptions(db: D1Database): Promise<{ id: number; name: string }[]> {
  const { results } = await db.prepare("SELECT id, name FROM vendors WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE").all<{ id: number; name: string }>();
  return results;
}

export async function getVendor(db: D1Database, id: number): Promise<Vendor | null> {
  return db.prepare(`SELECT ${COLS} FROM vendors WHERE id = ? AND deleted_at IS NULL`).bind(id).first<Vendor>();
}

export async function getVendorRoles(db: D1Database, id: number): Promise<VendorRole[]> {
  const { results } = await db.prepare("SELECT role FROM vendor_roles WHERE vendor_id = ?").bind(id).all<{ role: VendorRole }>();
  return results.map((r) => r.role);
}

export async function getVendorLinks(db: D1Database, id: number): Promise<VendorLink[]> {
  const { results } = await db.prepare("SELECT * FROM vendor_links WHERE vendor_id = ? ORDER BY sort_order, id").bind(id).all<VendorLink>();
  return results;
}

/** 楽曲の担当者として載っている曲 */
export async function vendorCredits(db: D1Database, id: number) {
  const { results } = await db
    .prepare(
      `SELECT c.role, s.id AS song_id, ${songNameSql("s")} AS song_title, r.id AS release_id, r.title AS release_title
       FROM song_credits c JOIN songs s ON s.id = c.song_id AND s.deleted_at IS NULL
       JOIN releases r ON r.id = s.release_id AND r.deleted_at IS NULL
       WHERE c.vendor_id = ? ORDER BY r.id DESC, s.track_no, s.id`,
    )
    .bind(id)
    .all<{ role: string; song_id: number; song_title: string; release_id: number; release_title: string }>();
  return results;
}

function childStmts(db: D1Database, vendorId: number | { sql: string }, roles: VendorRole[], links: LinkInput[]) {
  const idSql = typeof vendorId === "number" ? "?" : vendorId.sql;
  const idArgs = typeof vendorId === "number" ? [vendorId] : [];
  return [
    ...roles.map((role) => db.prepare(`INSERT INTO vendor_roles (vendor_id, role) VALUES (${idSql}, ?)`).bind(...idArgs, role)),
    ...links.map((l, i) => db.prepare(`INSERT INTO vendor_links (vendor_id, label, url, sort_order) VALUES (${idSql}, ?, ?, ?)`).bind(...idArgs, l.label, l.url, i + 1)),
  ];
}

export async function createVendor(db: D1Database, userId: number, v: VendorInput, roles: VendorRole[], links: LinkInput[]): Promise<number> {
  const now = nowIso();
  const id = lastIdOf("vendors");
  const res = await db.batch([
    db
      .prepare("INSERT INTO vendors (name, contact, memo, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(v.name, v.contact, v.memo, now, userId, now, userId),
    ...childStmts(db, id, roles, links),
    auditStmt(db, { userId, entityType: "vendor", entityId: id, action: "create", summary: `取引先「${v.name}」を追加`, at: now }),
    db.prepare(`SELECT ${id.sql} AS id`),
  ]);
  const last = res.at(-1) as D1Result<{ id: number }> | undefined;
  const newId = last?.results?.[0]?.id;
  if (typeof newId !== "number") throw new Error("取引先を追加できませんでした");
  return newId;
}

export async function updateVendor(db: D1Database, userId: number, before: Vendor, v: VendorInput, roles: VendorRole[], links: LinkInput[]) {
  const [oldRoles, oldLinks] = await Promise.all([getVendorRoles(db, before.id), getVendorLinks(db, before.id)]);
  const changes: Record<string, { from: unknown; to: unknown }> = diff(before, v, ["name", "contact", "memo"]);
  const rolesText = (r: string[]) => [...r].sort().join(",");
  const linksText = (l: LinkInput[]) => l.map((x) => `${x.label} ${x.url}`).join("、");
  if (rolesText(oldRoles) !== rolesText(roles)) changes.roles = { from: rolesText(oldRoles), to: rolesText(roles) };
  if (linksText(oldLinks) !== linksText(links)) changes.links = { from: linksText(oldLinks), to: linksText(links) };
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE vendors SET name = ?, contact = ?, memo = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(v.name, v.contact, v.memo, now, userId, before.id),
    db.prepare("DELETE FROM vendor_roles WHERE vendor_id = ?").bind(before.id),
    db.prepare("DELETE FROM vendor_links WHERE vendor_id = ?").bind(before.id),
    ...childStmts(db, before.id, roles, links),
    auditStmt(db, { userId, entityType: "vendor", entityId: before.id, action: "update", summary: `取引先「${v.name}」を変更`, changes, at: now }),
  ]);
}

/** 論理削除する。依頼と楽曲の担当者の記録は残す */
export async function deleteVendor(db: D1Database, userId: number, v: Vendor) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE vendors SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, v.id),
    auditStmt(db, { userId, entityType: "vendor", entityId: v.id, action: "delete", summary: `取引先「${v.name}」を削除`, at: now }),
  ]);
}
