// 外注依頼と支払い(DESIGN.md 3.3、7.2)
import { nowIso } from "../domain/dates";
import { COMMISSION_DUE_STATUSES, COMMISSION_STATUS_LABEL, type CommissionStatus, type SecondaryUse } from "../domain/status";
import { auditStmt, diff, lastIdOf } from "../services/audit";
import type { Commission, CommissionView } from "./types";
import { songNameSql } from "../domain/song";
import { assignedNotification, deliveredNotification } from "../domain/notify";
import { notifyStmts } from "../services/notify";

const VIEW_SQL = `SELECT c.*, v.name AS vendor_name, r.title AS release_title, CASE WHEN s.id IS NULL THEN NULL ELSE ${songNameSql("s")} END AS song_title,
    CASE WHEN u.id IS NULL THEN NULL WHEN u.circle_name != '' THEN u.circle_name ELSE u.display_name END AS owner_name,
    p.amount, p.payment_due_date, p.paid_on, COALESCE(p.memo, '') AS payment_memo, COALESCE(p.accounting_ref, '') AS accounting_ref
  FROM commissions c
  JOIN vendors v ON v.id = c.vendor_id
  LEFT JOIN releases r ON r.id = c.release_id AND r.deleted_at IS NULL
  LEFT JOIN songs s ON s.id = c.song_id AND s.deleted_at IS NULL
  LEFT JOIN users u ON u.id = c.owner_id
  LEFT JOIN commission_payments p ON p.commission_id = c.id
  WHERE c.deleted_at IS NULL`;

export type CommissionInput = {
  vendor_id: number;
  release_id: number | null;
  song_id: number | null;
  title: string;
  description: string;
  owner_id: number | null;
  due_date: string | null;
  credit_text: string;
  secondary_use: SecondaryUse;
  rights_memo: string;
  deliverable_url: string;
};

export type PaymentInput = { amount: number | null; payment_due_date: string | null; paid_on: string | null; memo: string };

export type CommissionFilter = {
  status: CommissionStatus | "open" | "all";
  releaseId: number | null;
  vendorId: number | null;
};

export async function getCommission(db: D1Database, id: number): Promise<CommissionView | null> {
  return db.prepare(`${VIEW_SQL} AND c.id = ?`).bind(id).first<CommissionView>();
}

export async function listCommissions(db: D1Database, f: CommissionFilter): Promise<CommissionView[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  // 「進行中」は、支払いまで終わっていないもの(キャンセルを除く)
  if (f.status === "open") where.push("c.status NOT IN ('paid', 'cancelled')");
  else if (f.status !== "all") {
    where.push("c.status = ?");
    args.push(f.status);
  }
  if (f.releaseId !== null) {
    where.push("c.release_id = ?");
    args.push(f.releaseId);
  }
  if (f.vendorId !== null) {
    where.push("c.vendor_id = ?");
    args.push(f.vendorId);
  }
  const { results } = await db
    .prepare(`${VIEW_SQL}${where.map((w) => ` AND ${w}`).join("")} ORDER BY c.due_date IS NULL, c.due_date, c.id DESC LIMIT 500`)
    .bind(...args)
    .all<CommissionView>();
  return results;
}

export type DueFilter = {
  ownerId: number | "none" | "all";
  releaseId: number | null;
  due: "overdue" | "soon" | "all";
  today: string;
  soonUntil: string;
};

/** タスク一覧とマトリクスに出す、合意から納品までの依頼の納期 */
export async function listCommissionDues(db: D1Database, f: DueFilter): Promise<CommissionView[]> {
  const where = [`c.status IN (${COMMISSION_DUE_STATUSES.map(() => "?").join(", ")})`];
  const args: (string | number)[] = [...COMMISSION_DUE_STATUSES];
  if (f.ownerId === "none") where.push("c.owner_id IS NULL");
  else if (f.ownerId !== "all") {
    where.push("c.owner_id = ?");
    args.push(f.ownerId);
  }
  if (f.releaseId !== null) {
    where.push("c.release_id = ?");
    args.push(f.releaseId);
  }
  if (f.due === "overdue") {
    where.push("c.due_date < ?");
    args.push(f.today);
  } else if (f.due === "soon") {
    where.push("c.due_date >= ? AND c.due_date <= ?");
    args.push(f.today, f.soonUntil);
  }
  const { results } = await db
    .prepare(`${VIEW_SQL} AND ${where.join(" AND ")} ORDER BY c.due_date IS NULL, c.due_date, c.id LIMIT 500`)
    .bind(...args)
    .all<CommissionView>();
  return results;
}

/** 作品か楽曲に紐づく依頼(キャンセルを除く) */
export async function listCommissionsFor(db: D1Database, by: { releaseId?: number; songId?: number; vendorId?: number }): Promise<CommissionView[]> {
  const col = by.songId !== undefined ? "c.song_id" : by.releaseId !== undefined ? "c.release_id" : "c.vendor_id";
  const id = by.songId ?? by.releaseId ?? by.vendorId;
  const cancelled = by.vendorId !== undefined ? "" : " AND c.status != 'cancelled'";
  const { results } = await db
    .prepare(`${VIEW_SQL} AND ${col} = ?${cancelled} ORDER BY c.due_date IS NULL, c.due_date, c.id DESC`)
    .bind(id ?? -1)
    .all<CommissionView>();
  return results;
}

export async function createCommission(db: D1Database, userId: number, c: CommissionInput, vendorName: string): Promise<number> {
  const now = nowIso();
  const id = lastIdOf("commissions");
  const res = await db.batch([
    db
      .prepare(
        `INSERT INTO commissions (vendor_id, release_id, song_id, title, description, owner_id, due_date, credit_text, secondary_use, rights_memo,
           deliverable_url, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(c.vendor_id, c.release_id, c.song_id, c.title, c.description, c.owner_id, c.due_date, c.credit_text, c.secondary_use, c.rights_memo, c.deliverable_url, now, userId, now, userId),
    db.prepare(`INSERT INTO commission_payments (commission_id, updated_at, updated_by) VALUES (${id.sql}, ?, ?)`).bind(now, userId),
    auditStmt(db, { userId, entityType: "commission", entityId: id, action: "create", summary: `${vendorName} への依頼「${c.title}」を追加`, at: now }),
    ...notifyStmts(db, [assignedNotification({ target: "commission", name: c.title, to: c.owner_id, from: null, actorId: userId })], { at: now, idSql: id.sql }),
    db.prepare(`SELECT ${id.sql} AS id`),
  ]);
  const last = res.at(-1) as D1Result<{ id: number }> | undefined;
  const newId = last?.results?.[0]?.id;
  if (typeof newId !== "number") throw new Error("依頼を追加できませんでした");
  return newId;
}

const BODY_KEYS = [
  "vendor_id",
  "release_id",
  "song_id",
  "title",
  "description",
  "owner_id",
  "due_date",
  "credit_text",
  "secondary_use",
  "rights_memo",
  "deliverable_url",
] as const;

/** 支払い以外の項目を変える */
export async function updateCommission(db: D1Database, userId: number, before: CommissionView, c: CommissionInput) {
  const changes = diff(before as Commission, c, [...BODY_KEYS]);
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE commissions SET vendor_id = ?, release_id = ?, song_id = ?, title = ?, description = ?, owner_id = ?, due_date = ?,
           credit_text = ?, secondary_use = ?, rights_memo = ?, deliverable_url = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      )
      .bind(c.vendor_id, c.release_id, c.song_id, c.title, c.description, c.owner_id, c.due_date, c.credit_text, c.secondary_use, c.rights_memo, c.deliverable_url, now, userId, before.id),
    auditStmt(db, { userId, entityType: "commission", entityId: before.id, action: "update", summary: `依頼「${c.title}」を変更`, changes, at: now }),
    ...notifyStmts(db, [assignedNotification({ target: "commission", name: c.title, to: c.owner_id, from: before.owner_id, actorId: userId })], { at: now, id: before.id }),
  ]);
}

/** 支払いの項目を変える */
export async function setPayment(db: D1Database, userId: number, before: CommissionView, p: PaymentInput) {
  const old = { amount: before.amount, payment_due_date: before.payment_due_date, paid_on: before.paid_on, memo: before.payment_memo };
  const changes = diff(old, p, ["amount", "payment_due_date", "paid_on", "memo"]);
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO commission_payments (commission_id, amount, payment_due_date, paid_on, memo, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(commission_id) DO UPDATE SET amount = excluded.amount, payment_due_date = excluded.payment_due_date,
           paid_on = excluded.paid_on, memo = excluded.memo, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(before.id, p.amount, p.payment_due_date, p.paid_on, p.memo, now, userId),
    auditStmt(db, { userId, entityType: "commission", entityId: before.id, action: "update", summary: `依頼「${before.title}」の支払いを変更`, changes, at: now }),
  ]);
}

/**
 * ステータスを変える。条件(7.2)はルートで checkCommissionMove を通してから呼ぶ
 * date は納品日か検収日、reason はキャンセルの理由
 */
export async function setCommissionStatus(
  db: D1Database,
  userId: number,
  before: CommissionView,
  to: CommissionStatus,
  opts: { back: boolean; date: string | null; reason: string },
) {
  const now = nowIso();
  const sets: string[] = ["status = ?"];
  const args: (string | number | null)[] = [to];
  const changes: Record<string, { from: unknown; to: unknown }> = { status: { from: before.status, to } };
  if (!opts.back && to === "delivered") {
    sets.push("delivered_on = ?");
    args.push(opts.date);
    changes.delivered_on = { from: before.delivered_on, to: opts.date };
  }
  if (!opts.back && to === "accepted") {
    sets.push("accepted_on = ?");
    args.push(opts.date);
    changes.accepted_on = { from: before.accepted_on, to: opts.date };
  }
  if (to === "cancelled") {
    sets.push("cancel_reason = ?", "cancelled_from = ?");
    args.push(opts.reason, before.status);
    changes.cancel_reason = { from: before.cancel_reason, to: opts.reason };
  }
  if (before.status === "cancelled") sets.push("cancelled_from = NULL");
  const verb = opts.back ? "に戻した" : "に変更";
  await db.batch([
    db.prepare(`UPDATE commissions SET ${sets.join(", ")}, updated_at = ?, updated_by = ? WHERE id = ?`).bind(...args, now, userId, before.id),
    auditStmt(db, {
      userId,
      entityType: "commission",
      entityId: before.id,
      action: "status",
      summary: `依頼「${before.title}」のステータスを${COMMISSION_STATUS_LABEL[before.status]}から${COMMISSION_STATUS_LABEL[to]}${verb}`,
      changes,
      at: now,
    }),
    // 納品済になったら窓口に知らせる(戻したときは出さない)
    ...notifyStmts(db, [!opts.back && to === "delivered" ? deliveredNotification({ name: before.title, ownerId: before.owner_id, actorId: userId }) : null], {
      at: now,
      id: before.id,
    }),
  ]);
}

export async function deleteCommission(db: D1Database, userId: number, c: CommissionView) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE commissions SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, c.id),
    auditStmt(db, { userId, entityType: "commission", entityId: c.id, action: "delete", summary: `依頼「${c.title}」を削除`, at: now }),
  ]);
}
