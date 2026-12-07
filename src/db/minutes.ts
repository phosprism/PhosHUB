// 会議と議事録、決定事項、アクションアイテム(DESIGN.md 3.4)
import { nowIso } from "../domain/dates";
import {
  DECISION_KIND_LABEL,
  canDeleteDecision,
  canSupersede,
  decisionStatusSql,
  type ActionStatus,
  type DecisionKind,
  type DecisionStatus,
} from "../domain/minutes";
import type { TaskStatus } from "../domain/status";
import { auditStmt, diff, lastIdOf } from "../services/audit";
import type { Release, Song } from "./types";
import { songName, songNameSql } from "../domain/song";
import { assignedNotification } from "../domain/notify";
import { notifyStmts } from "../services/notify";

const NAME = (alias: string) => `CASE WHEN ${alias}.id IS NULL THEN NULL WHEN ${alias}.circle_name != '' THEN ${alias}.circle_name ELSE ${alias}.display_name END`;

/** LIKE の特殊文字を逃がす(ESCAPE '\' と組で使う) */
function like(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

/** batch の最後の SELECT が返した id を取り出す */
function lastId(res: D1Result[], what: string): number {
  const id = (res.at(-1) as D1Result<{ id: number }> | undefined)?.results?.[0]?.id;
  if (typeof id !== "number") throw new Error(`${what}を追加できませんでした`);
  return id;
}

/* ---------- 会議 ---------- */

export type Meeting = {
  id: number;
  held_on: string;
  title: string;
  agenda: string;
  body_md: string;
  guests: string;
  updated_at: string;
};
export type MeetingInput = Omit<Meeting, "id" | "updated_at">;
export type MeetingSummary = Meeting & { decision_count: number; action_count: number };

const MEETING_COLS = "id, held_on, title, agenda, body_md, guests, updated_at";

export async function listMeetings(db: D1Database, q: string): Promise<MeetingSummary[]> {
  const where = ["m.deleted_at IS NULL"];
  const args: string[] = [];
  if (q) {
    where.push("(m.title LIKE ?1 ESCAPE '\\' OR m.agenda LIKE ?1 ESCAPE '\\' OR m.body_md LIKE ?1 ESCAPE '\\')");
    args.push(like(q));
  }
  const { results } = await db
    .prepare(
      `SELECT m.id, m.held_on, m.title, m.agenda, '' AS body_md, m.guests, m.updated_at,
         (SELECT COUNT(*) FROM decisions d WHERE d.meeting_id = m.id AND d.deleted_at IS NULL) AS decision_count,
         (SELECT COUNT(*) FROM action_items a WHERE a.meeting_id = m.id AND a.deleted_at IS NULL) AS action_count
       FROM meetings m WHERE ${where.join(" AND ")} ORDER BY m.held_on DESC, m.id DESC LIMIT 300`,
    )
    .bind(...args)
    .all<MeetingSummary>();
  return results;
}

export async function listMeetingOptions(db: D1Database): Promise<{ id: number; held_on: string; title: string }[]> {
  const { results } = await db
    .prepare("SELECT id, held_on, title FROM meetings WHERE deleted_at IS NULL ORDER BY held_on DESC, id DESC LIMIT 200")
    .all<{ id: number; held_on: string; title: string }>();
  return results;
}

export async function getMeeting(db: D1Database, id: number): Promise<Meeting | null> {
  return db.prepare(`SELECT ${MEETING_COLS} FROM meetings WHERE id = ? AND deleted_at IS NULL`).bind(id).first<Meeting>();
}

export async function getAttendees(db: D1Database, meetingId: number): Promise<{ id: number; name: string }[]> {
  const { results } = await db
    .prepare(`SELECT u.id, ${NAME("u")} AS name FROM meeting_attendees a JOIN users u ON u.id = a.user_id WHERE a.meeting_id = ? ORDER BY u.id`)
    .bind(meetingId)
    .all<{ id: number; name: string }>();
  return results;
}

function attendeeStmts(db: D1Database, meetingId: number | { sql: string }, userIds: number[]) {
  const idSql = typeof meetingId === "number" ? "?" : meetingId.sql;
  const idArgs = typeof meetingId === "number" ? [meetingId] : [];
  return userIds.map((u) => db.prepare(`INSERT INTO meeting_attendees (meeting_id, user_id) VALUES (${idSql}, ?)`).bind(...idArgs, u));
}

export async function createMeeting(db: D1Database, userId: number, m: MeetingInput, attendees: number[]): Promise<number> {
  const now = nowIso();
  const id = lastIdOf("meetings");
  const res = await db.batch([
    db
      .prepare("INSERT INTO meetings (held_on, title, agenda, body_md, guests, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(m.held_on, m.title, m.agenda, m.body_md, m.guests, now, userId, now, userId),
    ...attendeeStmts(db, id, attendees),
    auditStmt(db, { userId, entityType: "meeting", entityId: id, action: "create", summary: `会議「${m.title}」を追加`, at: now }),
    db.prepare(`SELECT ${id.sql} AS id`),
  ]);
  return lastId(res, "会議");
}

export async function updateMeeting(db: D1Database, userId: number, before: Meeting, m: MeetingInput, attendees: number[]) {
  const old = (await getAttendees(db, before.id)).map((a) => a.id);
  const changes: Record<string, { from: unknown; to: unknown }> = diff(before, m, ["held_on", "title", "agenda", "body_md", "guests"]);
  const text = (ids: number[]) => [...ids].sort((a, b) => a - b).join(",");
  if (text(old) !== text(attendees)) changes.attendees = { from: text(old), to: text(attendees) };
  if (Object.keys(changes).length === 0) return;
  // 本文は長いので、ログには変わったことだけを残す
  if (changes.body_md) changes.body_md = { from: "(本文)", to: "(本文を変更)" };
  const now = nowIso();
  await db.batch([
    db
      .prepare("UPDATE meetings SET held_on = ?, title = ?, agenda = ?, body_md = ?, guests = ?, updated_at = ?, updated_by = ? WHERE id = ?")
      .bind(m.held_on, m.title, m.agenda, m.body_md, m.guests, now, userId, before.id),
    db.prepare("DELETE FROM meeting_attendees WHERE meeting_id = ?").bind(before.id),
    ...attendeeStmts(db, before.id, attendees),
    auditStmt(db, { userId, entityType: "meeting", entityId: before.id, action: "update", summary: `会議「${m.title}」を変更`, changes, at: now }),
  ]);
}

/** 論理削除する。この会議の決定事項とアクションアイテムは残す(会議との紐づけだけが見えなくなる) */
export async function deleteMeeting(db: D1Database, userId: number, m: Meeting) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE meetings SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, m.id),
    auditStmt(db, { userId, entityType: "meeting", entityId: m.id, action: "delete", summary: `会議「${m.title}」を削除`, at: now }),
  ]);
}

/* ---------- 決定事項 ---------- */

export type Decision = {
  id: number;
  content: string;
  detail_md: string;
  decided_on: string;
  kind: DecisionKind;
  supersedes_id: number | null;
  meeting_id: number | null;
  updated_at: string;
};
export type DecisionView = Decision & {
  status: DecisionStatus;
  /** この決定事項を置き換えた決定事項 */
  successor_id: number | null;
  successor_kind: DecisionKind | null;
  meeting_title: string | null;
  meeting_held_on: string | null;
  tags: string;
  release_ids: string;
};

const DECISION_VIEW_SQL = `SELECT d.id, d.content, d.detail_md, d.decided_on, d.kind, d.supersedes_id, d.meeting_id, d.updated_at,
    ${decisionStatusSql("d")} AS status,
    (SELECT n.id FROM decisions n WHERE n.supersedes_id = d.id AND n.deleted_at IS NULL) AS successor_id,
    (SELECT n.kind FROM decisions n WHERE n.supersedes_id = d.id AND n.deleted_at IS NULL) AS successor_kind,
    m.title AS meeting_title, m.held_on AS meeting_held_on,
    COALESCE((SELECT GROUP_CONCAT(tag, ',') FROM (SELECT tag FROM decision_tags t WHERE t.decision_id = d.id ORDER BY tag)), '') AS tags,
    COALESCE((SELECT GROUP_CONCAT(release_id, ',') FROM decision_releases r WHERE r.decision_id = d.id), '') AS release_ids
  FROM decisions d
  LEFT JOIN meetings m ON m.id = d.meeting_id AND m.deleted_at IS NULL
  WHERE d.deleted_at IS NULL`;

export type DecisionFilter = {
  q: string;
  tag: string;
  releaseId: number | null;
  from: string | null;
  to: string | null;
  /** false なら有効なものだけ */
  history: boolean;
  meetingId?: number | null;
};

/** 決定事項の検索(DESIGN.md 3.4)。決定日の新しい順 */
export async function searchDecisions(db: D1Database, f: DecisionFilter): Promise<DecisionView[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.q) {
    where.push("(v.content LIKE ? ESCAPE '\\' OR v.detail_md LIKE ? ESCAPE '\\')");
    args.push(like(f.q), like(f.q));
  }
  if (f.tag) {
    where.push("EXISTS (SELECT 1 FROM decision_tags t WHERE t.decision_id = v.id AND t.tag = ?)");
    args.push(f.tag);
  }
  if (f.releaseId !== null) {
    where.push("EXISTS (SELECT 1 FROM decision_releases r WHERE r.decision_id = v.id AND r.release_id = ?)");
    args.push(f.releaseId);
  }
  if (f.from) {
    where.push("v.decided_on >= ?");
    args.push(f.from);
  }
  if (f.to) {
    where.push("v.decided_on <= ?");
    args.push(f.to);
  }
  if (f.meetingId != null) {
    where.push("v.meeting_id = ?");
    args.push(f.meetingId);
  }
  if (!f.history) where.push("v.status = 'active'");
  const sql = `SELECT * FROM (${DECISION_VIEW_SQL}) v ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY v.decided_on DESC, v.id DESC LIMIT 300`;
  const { results } = await db.prepare(sql).bind(...args).all<DecisionView>();
  return results;
}

export async function getDecision(db: D1Database, id: number): Promise<DecisionView | null> {
  return db.prepare(`SELECT * FROM (${DECISION_VIEW_SQL}) v WHERE v.id = ?`).bind(id).first<DecisionView>();
}

/** 置き換えの鎖を、最初の決定事項から最新のものまで古い順に並べる */
export async function decisionHistory(db: D1Database, d: DecisionView): Promise<DecisionView[]> {
  const chain: DecisionView[] = [d];
  // さかのぼる(論理削除した行も鎖の途中にはないので、削除していないものだけで足りる)
  let cur: DecisionView | null = d;
  while (cur?.supersedes_id) {
    const prev: DecisionView | null = await getDecision(db, cur.supersedes_id);
    if (!prev || chain.some((x) => x.id === prev.id)) break;
    chain.unshift(prev);
    cur = prev;
  }
  cur = d;
  while (cur?.successor_id) {
    const next: DecisionView | null = await getDecision(db, cur.successor_id);
    if (!next || chain.some((x) => x.id === next.id)) break;
    chain.push(next);
    cur = next;
  }
  return chain;
}

export async function listTags(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT DISTINCT t.tag FROM decision_tags t JOIN decisions d ON d.id = t.decision_id AND d.deleted_at IS NULL ORDER BY t.tag LIMIT 300")
    .all<{ tag: string }>();
  return results.map((r) => r.tag);
}

export type DecisionInput = {
  content: string;
  detail_md: string;
  decided_on: string;
  meeting_id: number | null;
  tags: string[];
  release_ids: number[];
};

function decisionChildStmts(db: D1Database, decisionId: number | { sql: string }, tags: string[], releaseIds: number[]) {
  const idSql = typeof decisionId === "number" ? "?" : decisionId.sql;
  const idArgs = typeof decisionId === "number" ? [decisionId] : [];
  return [
    ...tags.map((t) => db.prepare(`INSERT INTO decision_tags (decision_id, tag) VALUES (${idSql}, ?)`).bind(...idArgs, t)),
    ...releaseIds.map((r) => db.prepare(`INSERT INTO decision_releases (decision_id, release_id) VALUES (${idSql}, ?)`).bind(...idArgs, r)),
  ];
}

/** 新規の決定事項を作る */
export async function createDecision(db: D1Database, userId: number, d: DecisionInput): Promise<number> {
  const now = nowIso();
  const id = lastIdOf("decisions");
  const res = await db.batch([
    db
      .prepare(
        `INSERT INTO decisions (content, detail_md, decided_on, kind, supersedes_id, meeting_id, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, 'new', NULL, ?, ?, ?, ?, ?)`,
      )
      .bind(d.content, d.detail_md, d.decided_on, d.meeting_id, now, userId, now, userId),
    ...decisionChildStmts(db, id, d.tags, d.release_ids),
    auditStmt(db, { userId, entityType: "decision", entityId: id, action: "create", summary: `決定事項「${d.content}」を追加`, at: now }),
    db.prepare(`SELECT ${id.sql} AS id`),
  ]);
  return lastId(res, "決定事項");
}

export type SupersedeResult = { ok: true; id: number } | { ok: false; reason: string };

/**
 * 変更・撤回する。古い決定事項は書き換えず、新しい行が supersedes_id で指す。
 * 置き換えは1件だけ(一意インデックス)。同時に2人が置き換えようとしたら、あとの方を断る
 */
export async function supersedeDecision(db: D1Database, userId: number, old: DecisionView, kind: "change" | "revoke", d: DecisionInput): Promise<SupersedeResult> {
  if (!canSupersede(old.kind, old.successor_kind)) return { ok: false, reason: "この決定事項はすでに変更か撤回されています。最新の決定事項から変更してください。" };
  const now = nowIso();
  const id = lastIdOf("decisions");
  try {
    const res = await db.batch([
      db
        .prepare(
          `INSERT INTO decisions (content, detail_md, decided_on, kind, supersedes_id, meeting_id, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(d.content, d.detail_md, d.decided_on, kind, old.id, d.meeting_id, now, userId, now, userId),
      ...decisionChildStmts(db, id, d.tags, d.release_ids),
      auditStmt(db, {
        userId,
        entityType: "decision",
        entityId: id,
        action: "create",
        summary: `決定事項「${old.content}」を${DECISION_KIND_LABEL[kind]}: 「${d.content}」`,
        at: now,
      }),
      db.prepare(`SELECT ${id.sql} AS id`),
    ]);
    return { ok: true, id: lastId(res, "決定事項") };
  } catch (e) {
    if (String(e).includes("UNIQUE")) return { ok: false, reason: "この決定事項は、ほかの人がすでに変更か撤回しました。最新の決定事項から変更してください。" };
    throw e;
  }
}

/** タグ・関連作品・補足だけを直す。内容と決定日は変更・撤回で直す */
export async function updateDecisionMeta(db: D1Database, userId: number, before: DecisionView, d: { detail_md: string; tags: string[]; release_ids: number[] }) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  if (before.detail_md !== d.detail_md) changes.detail_md = { from: "(補足)", to: "(補足を変更)" };
  const oldTags = before.tags ? before.tags.split(",") : [];
  const oldReleases = before.release_ids ? before.release_ids.split(",").map(Number) : [];
  const t = (x: string[]) => [...x].sort().join(",");
  const r = (x: number[]) => [...x].sort((a, b) => a - b).join(",");
  if (t(oldTags) !== t(d.tags)) changes.tags = { from: t(oldTags), to: t(d.tags) };
  if (r(oldReleases) !== r(d.release_ids)) changes.releases = { from: r(oldReleases), to: r(d.release_ids) };
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE decisions SET detail_md = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(d.detail_md, now, userId, before.id),
    db.prepare("DELETE FROM decision_tags WHERE decision_id = ?").bind(before.id),
    db.prepare("DELETE FROM decision_releases WHERE decision_id = ?").bind(before.id),
    ...decisionChildStmts(db, before.id, d.tags, d.release_ids),
    auditStmt(db, { userId, entityType: "decision", entityId: before.id, action: "update", summary: `決定事項「${before.content}」を変更`, changes, at: now }),
  ]);
}

/**
 * 誤登録の取り消し(論理削除)。置き換えた側を消すと、置き換えられた側は有効に戻る。
 * 置き換えられた決定事項は、履歴が途切れるので消せない
 */
export async function deleteDecision(db: D1Database, userId: number, d: DecisionView): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!canDeleteDecision(d.successor_kind)) return { ok: false, reason: "変更か撤回された決定事項は削除できません。先に新しい方を削除してください。" };
  const now = nowIso();
  const summary = d.supersedes_id ? `決定事項「${d.content}」を削除(置き換えていた決定事項を有効に戻した)` : `決定事項「${d.content}」を削除`;
  await db.batch([
    db.prepare("UPDATE decisions SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, d.id),
    auditStmt(db, { userId, entityType: "decision", entityId: d.id, action: "delete", summary, at: now }),
  ]);
  return { ok: true };
}

/** 作品に関連する、いま有効な決定事項 */
export async function decisionsForRelease(db: D1Database, releaseId: number): Promise<DecisionView[]> {
  return searchDecisions(db, { q: "", tag: "", releaseId, from: null, to: null, history: false });
}

/* ---------- アクションアイテム ---------- */

export type ActionItem = {
  id: number;
  content: string;
  assignee_id: number | null;
  due_date: string | null;
  status: ActionStatus;
  meeting_id: number | null;
  decision_id: number | null;
  task_id: number | null;
  updated_at: string;
};
export type ActionItemView = ActionItem & {
  assignee_name: string | null;
  meeting_title: string | null;
  decision_content: string | null;
  /** 変換したタスク(削除していないもの)。null なら変換していない */
  task_status: TaskStatus | null;
  task_release_id: number | null;
  task_release_title: string | null;
};

const ACTION_VIEW_SQL = `SELECT a.id, a.content, a.assignee_id, a.due_date, a.status, a.meeting_id, a.decision_id, a.updated_at,
    CASE WHEN t.id IS NULL THEN NULL ELSE a.task_id END AS task_id,
    ${NAME("u")} AS assignee_name,
    m.title AS meeting_title, d.content AS decision_content,
    t.status AS task_status, r.id AS task_release_id, r.title AS task_release_title
  FROM action_items a
  LEFT JOIN users u ON u.id = a.assignee_id
  LEFT JOIN meetings m ON m.id = a.meeting_id AND m.deleted_at IS NULL
  LEFT JOIN decisions d ON d.id = a.decision_id AND d.deleted_at IS NULL
  LEFT JOIN tasks t ON t.id = a.task_id AND t.deleted_at IS NULL
  LEFT JOIN releases r ON r.id = t.release_id AND r.deleted_at IS NULL
  WHERE a.deleted_at IS NULL`;

export type ActionFilter = {
  assigneeId: number | null;
  /** open は「未完了」。変換したものはタスクが完了していなければ未完了とみなす */
  status: "open" | "all" | ActionStatus;
  meetingId?: number | null;
  decisionId?: number | null;
};

/** 実際の状態。変換したものはタスクのステータスで決める */
export const ACTION_EFFECTIVE_STATUS_SQL = "CASE WHEN v.task_id IS NULL THEN v.status WHEN v.task_status = 'done' THEN 'done' ELSE 'open' END";

export async function listActionItems(db: D1Database, f: ActionFilter): Promise<ActionItemView[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.assigneeId !== null) {
    where.push("v.assignee_id = ?");
    args.push(f.assigneeId);
  }
  if (f.status !== "all") {
    where.push(`${ACTION_EFFECTIVE_STATUS_SQL} = ?`);
    args.push(f.status);
  }
  if (f.meetingId != null) {
    where.push("v.meeting_id = ?");
    args.push(f.meetingId);
  }
  if (f.decisionId != null) {
    where.push("v.decision_id = ?");
    args.push(f.decisionId);
  }
  const sql = `SELECT * FROM (${ACTION_VIEW_SQL}) v ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY v.due_date IS NULL, v.due_date, v.id LIMIT 500`;
  const { results } = await db.prepare(sql).bind(...args).all<ActionItemView>();
  return results;
}

export async function getActionItem(db: D1Database, id: number): Promise<ActionItemView | null> {
  return db.prepare(`SELECT * FROM (${ACTION_VIEW_SQL}) v WHERE v.id = ?`).bind(id).first<ActionItemView>();
}

export type ActionInput = { content: string; assignee_id: number | null; due_date: string | null; meeting_id: number | null; decision_id: number | null };

export async function createActionItem(db: D1Database, userId: number, a: ActionInput): Promise<number> {
  const now = nowIso();
  const id = lastIdOf("action_items");
  const res = await db.batch([
    db
      .prepare(
        `INSERT INTO action_items (content, assignee_id, due_date, meeting_id, decision_id, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(a.content, a.assignee_id, a.due_date, a.meeting_id, a.decision_id, now, userId, now, userId),
    auditStmt(db, { userId, entityType: "action_item", entityId: id, action: "create", summary: `アクションアイテム「${a.content}」を追加`, at: now }),
    ...notifyStmts(db, [assignedNotification({ target: "action_item", name: a.content, to: a.assignee_id, from: null, actorId: userId })], { at: now, idSql: id.sql }),
    db.prepare(`SELECT ${id.sql} AS id`),
  ]);
  return lastId(res, "アクションアイテム");
}

export async function updateActionItem(db: D1Database, userId: number, before: ActionItemView, a: Pick<ActionInput, "content" | "assignee_id" | "due_date">) {
  const changes = diff(before as ActionItem, a, ["content", "assignee_id", "due_date"]);
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db
      .prepare("UPDATE action_items SET content = ?, assignee_id = ?, due_date = ?, updated_at = ?, updated_by = ? WHERE id = ?")
      .bind(a.content, a.assignee_id, a.due_date, now, userId, before.id),
    auditStmt(db, { userId, entityType: "action_item", entityId: before.id, action: "update", summary: `アクションアイテム「${a.content}」を変更`, changes, at: now }),
    ...notifyStmts(db, [assignedNotification({ target: "action_item", name: a.content, to: a.assignee_id, from: before.assignee_id, actorId: userId })], {
      at: now,
      id: before.id,
    }),
  ]);
}

export async function setActionStatus(db: D1Database, userId: number, before: ActionItemView, to: ActionStatus, summary: string) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE action_items SET status = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(to, now, userId, before.id),
    auditStmt(db, { userId, entityType: "action_item", entityId: before.id, action: "status", summary, changes: { status: { from: before.status, to } }, at: now }),
  ]);
}

/**
 * タスクに変換する。内容・担当者・期限を引き継いだ作品タスク(song があれば楽曲タスク)を作り、task_id を入れる。
 * 期限は手で決めた締切として入れる(締切の見直しで変わらないように)
 */
export async function convertToTask(db: D1Database, userId: number, a: ActionItemView, r: Release, song: Song | null = null): Promise<number> {
  const now = nowIso();
  const tid = lastIdOf("tasks");
  const title = a.content.length > 100 ? `${a.content.slice(0, 99)}…` : a.content;
  const memo = `アクションアイテムから作成: ${a.content}`;
  const res = await db.batch([
    db
      .prepare(
        `INSERT INTO tasks (release_id, song_id, title, assignee_id, due_date, due_date_manual, memo, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(r.id, song?.id ?? null, title, a.assignee_id, a.due_date, a.due_date ? 1 : 0, memo, now, userId, now, userId),
    db.prepare(`UPDATE action_items SET task_id = ${tid.sql}, updated_at = ?, updated_by = ? WHERE id = ?`).bind(now, userId, a.id),
    auditStmt(db, { userId, entityType: "task", entityId: tid, action: "create", summary: song
        ? `「${r.title}」の楽曲「${songName(song.title)}」にタスク「${title}」を追加(アクションアイテムから)`
        : `「${r.title}」に作品タスク「${title}」を追加(アクションアイテムから)`, at: now }),
    auditStmt(db, { userId, entityType: "action_item", entityId: a.id, action: "update", summary: `アクションアイテム「${a.content}」をタスクにした`, at: now }),
    db.prepare(`SELECT ${tid.sql} AS id`),
  ]);
  return lastId(res, "タスク");
}

export async function deleteActionItem(db: D1Database, userId: number, a: ActionItemView) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE action_items SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, a.id),
    auditStmt(db, { userId, entityType: "action_item", entityId: a.id, action: "delete", summary: `アクションアイテム「${a.content}」を削除`, at: now }),
  ]);
}

/** 選択肢用の作品。削除していないもの、新しい順 */
export async function releaseOptions(db: D1Database): Promise<{ id: number; title: string; status: string }[]> {
  const { results } = await db
    .prepare("SELECT id, title, status FROM releases WHERE deleted_at IS NULL ORDER BY id DESC")
    .all<{ id: number; title: string; status: string }>();
  return results;
}

/** タスクにするときに選べる楽曲。削除していない作品の、削除していない楽曲 */
export async function songOptions(db: D1Database): Promise<{ id: number; release_id: number; name: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.release_id, ${songNameSql("s")} AS name FROM songs s JOIN releases r ON r.id = s.release_id AND r.deleted_at IS NULL
       WHERE s.deleted_at IS NULL ORDER BY s.release_id, s.track_no IS NULL, s.track_no, s.id`,
    )
    .all<{ id: number; release_id: number; name: string }>();
  return results;
}
