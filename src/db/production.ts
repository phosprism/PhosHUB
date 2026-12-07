// 制作進行(作品・工程・楽曲・タスク)のクエリ。変更は操作ログと同じ batch で書く
import { nowIso } from "../domain/dates";
import { suggestReleaseTaskDate, suggestStepDates, type StepForSchedule } from "../domain/schedule";
import { RELEASE_STATUS_LABEL, TASK_STATUS_LABEL, type ReleaseStatus, type TaskStatus } from "../domain/status";
import { auditStmt, diff, lastIdOf } from "../services/audit";
import type { Release, Song, SongCredit, SongOriginal, Step, Task, TaskView } from "./types";
import { songName, songNameSql } from "../domain/song";
import { assignedNotification } from "../domain/notify";
import { notifyStmts } from "../services/notify";

/* ---------- 作品 ---------- */

export type ReleaseInput = {
  title: string;
  event_name: string;
  event_date: string | null;
  submission_deadline: string | null;
  buffer_days: number;
  memo: string;
};

export type ReleaseSummary = Release & { task_count: number; done_count: number; overdue_count: number; song_count: number };

export async function listReleases(db: D1Database, today: string): Promise<ReleaseSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT r.*,
        (SELECT COUNT(*) FROM tasks t WHERE t.release_id = r.id AND t.deleted_at IS NULL) AS task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.release_id = r.id AND t.deleted_at IS NULL AND t.status = 'done') AS done_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.release_id = r.id AND t.deleted_at IS NULL AND t.status != 'done' AND t.due_date < ?) AS overdue_count,
        (SELECT COUNT(*) FROM songs s WHERE s.release_id = r.id AND s.deleted_at IS NULL) AS song_count
       FROM releases r WHERE r.deleted_at IS NULL
       ORDER BY CASE r.status WHEN 'production' THEN 0 WHEN 'planning' THEN 1 WHEN 'submitted' THEN 2 WHEN 'released' THEN 3 ELSE 4 END,
         r.event_date IS NULL, r.event_date, r.id DESC`,
    )
    .bind(today)
    .all<ReleaseSummary>();
  return results;
}

export async function getRelease(db: D1Database, id: number): Promise<Release | null> {
  return db.prepare("SELECT * FROM releases WHERE id = ? AND deleted_at IS NULL").bind(id).first<Release>();
}

export type StepInput = { name: string; duration_days: number | null; due_date: string | null };
/** due_date を入れたときは、その日付を手で決めた締切にする(日数より優先) */
export type ReleaseTaskInput = { title: string; days_before_deadline: number | null; due_date: string | null };

/** 作品を作る。工程と作品タスクも同じ batch で作り、新しい作品の ID を返す */
export async function createRelease(
  db: D1Database,
  userId: number,
  r: ReleaseInput & { status: ReleaseStatus },
  steps: StepInput[],
  releaseTasks: ReleaseTaskInput[],
): Promise<number> {
  const now = nowIso();
  const rid = lastIdOf("releases").sql;
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO releases (title, event_name, event_date, submission_deadline, status, buffer_days, memo, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(r.title, r.event_name, r.event_date, r.submission_deadline, r.status, r.buffer_days, r.memo, now, userId, now, userId),
    auditStmt(db, { userId, entityType: "release", entityId: lastIdOf("releases"), action: "create", summary: `作品「${r.title}」を作成`, at: now }),
  ];
  steps.forEach((s, i) => {
    stmts.push(
      db
        .prepare(
          `INSERT INTO release_steps (release_id, name, sort_order, duration_days, due_date, created_at, created_by, updated_at, updated_by)
           VALUES (${rid}, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(s.name, i + 1, s.duration_days, s.due_date, now, userId, now, userId),
    );
  });
  for (const t of releaseTasks) {
    const due = t.due_date ?? suggestReleaseTaskDate(r.submission_deadline, t.days_before_deadline);
    stmts.push(
      db
        .prepare(
          `INSERT INTO tasks (release_id, title, due_date, due_date_manual, days_before_deadline, created_at, created_by, updated_at, updated_by)
           VALUES (${rid}, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(t.title, due, t.due_date ? 1 : 0, t.days_before_deadline, now, userId, now, userId),
    );
  }
  stmts.push(db.prepare(`SELECT ${rid} AS id`));
  const out = await db.batch<{ id: number }>(stmts);
  const id = out[out.length - 1]?.results?.[0]?.id;
  if (typeof id !== "number") throw new Error("作品を作成できませんでした");
  return id;
}

/** 作品の基本情報を変える。締切の逆算に関わる値が変わったら true を返す */
export async function updateRelease(db: D1Database, userId: number, before: Release, r: ReleaseInput): Promise<boolean> {
  const changes = diff(before, r, ["title", "event_name", "event_date", "submission_deadline", "buffer_days", "memo"]);
  if (Object.keys(changes).length === 0) return false;
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        "UPDATE releases SET title = ?, event_name = ?, event_date = ?, submission_deadline = ?, buffer_days = ?, memo = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      )
      .bind(r.title, r.event_name, r.event_date, r.submission_deadline, r.buffer_days, r.memo, now, userId, before.id),
    auditStmt(db, { userId, entityType: "release", entityId: before.id, action: "update", summary: `作品「${r.title}」を変更`, changes, at: now }),
  ]);
  return "submission_deadline" in changes || "buffer_days" in changes;
}

export async function setReleaseStatus(db: D1Database, userId: number, before: Release, to: ReleaseStatus) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE releases SET status = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(to, now, userId, before.id),
    auditStmt(db, {
      userId,
      entityType: "release",
      entityId: before.id,
      action: "status",
      summary: `作品「${before.title}」のステータスを${RELEASE_STATUS_LABEL[before.status]}から${RELEASE_STATUS_LABEL[to]}に変更`,
      changes: { status: { from: before.status, to } },
      at: now,
    }),
  ]);
}

/** 作品を論理削除する。楽曲・工程・タスクも同じ時刻で消す(復元のときにまとめて戻すため) */
export async function deleteRelease(db: D1Database, userId: number, r: Release) {
  const now = nowIso();
  const children = ["songs", "release_steps", "tasks"].map((t) =>
    db.prepare(`UPDATE ${t} SET deleted_at = ?, deleted_by = ? WHERE release_id = ? AND deleted_at IS NULL`).bind(now, userId, r.id),
  );
  await db.batch([
    db.prepare("UPDATE releases SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, r.id),
    ...children,
    auditStmt(db, { userId, entityType: "release", entityId: r.id, action: "delete", summary: `作品「${r.title}」を削除`, at: now }),
  ]);
}

/** 前の作品からコピーするための、工程と作品タスクの一覧 */
export async function templateFrom(db: D1Database, releaseId: number): Promise<{ steps: StepInput[]; tasks: ReleaseTaskInput[] }> {
  const steps = await listSteps(db, releaseId);
  const { results } = await db
    .prepare("SELECT title, days_before_deadline FROM tasks WHERE release_id = ? AND song_id IS NULL AND deleted_at IS NULL ORDER BY id")
    .bind(releaseId)
    .all<ReleaseTaskInput>();
  // 日付はその作品だけのものなので、コピーしない
  return { steps: steps.map((s) => ({ name: s.name, duration_days: s.duration_days, due_date: null })), tasks: results.map((t) => ({ ...t, due_date: null })) };
}

/* ---------- 工程 ---------- */

export async function listSteps(db: D1Database, releaseId: number): Promise<Step[]> {
  const { results } = await db
    .prepare("SELECT id, release_id, name, sort_order, duration_days, due_date FROM release_steps WHERE release_id = ? AND deleted_at IS NULL ORDER BY sort_order, id")
    .bind(releaseId)
    .all<Step>();
  return results;
}

export async function getStep(db: D1Database, id: number): Promise<Step | null> {
  return db
    .prepare("SELECT id, release_id, name, sort_order, duration_days, due_date FROM release_steps WHERE id = ? AND deleted_at IS NULL")
    .bind(id)
    .first<Step>();
}

/** 工程を最後に足し、すべての楽曲にその工程のタスクを作る */
export async function addStep(db: D1Database, userId: number, r: Release, s: StepInput) {
  const now = nowIso();
  const steps = await listSteps(db, r.id);
  const songs = await listSongs(db, r.id);
  const order = (steps.at(-1)?.sort_order ?? 0) + 1;
  // まだ ID のない新しい工程は -1 として逆算する
  const due = suggestStepDates(r.submission_deadline, r.buffer_days, [...steps, { id: -1, sort_order: order, duration_days: s.duration_days, due_date: s.due_date }]).get(-1) ?? null;
  const sid = lastIdOf("release_steps").sql;
  await db.batch([
    db
      .prepare(
        `INSERT INTO release_steps (release_id, name, sort_order, duration_days, due_date, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(r.id, s.name, order, s.duration_days, s.due_date, now, userId, now, userId),
    ...songs.map((song) =>
      db
        .prepare(
          `INSERT INTO tasks (release_id, song_id, step_id, due_date, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ${sid}, ?, ?, ?, ?, ?)`,
        )
        .bind(r.id, song.id, due, now, userId, now, userId),
    ),
    auditStmt(db, { userId, entityType: "step", entityId: lastIdOf("release_steps"), action: "create", summary: `「${r.title}」に工程「${s.name}」を追加`, at: now }),
  ]);
}

export async function updateStep(db: D1Database, userId: number, r: Release, before: Step, s: StepInput): Promise<boolean> {
  const changes = diff(before, s, ["name", "duration_days", "due_date"]);
  if (Object.keys(changes).length === 0) return false;
  const now = nowIso();
  await db.batch([
    db
      .prepare("UPDATE release_steps SET name = ?, duration_days = ?, due_date = ?, updated_at = ?, updated_by = ? WHERE id = ?")
      .bind(s.name, s.duration_days, s.due_date, now, userId, before.id),
    auditStmt(db, { userId, entityType: "step", entityId: before.id, action: "update", summary: `「${r.title}」の工程「${s.name}」を変更`, changes, at: now }),
  ]);
  return "duration_days" in changes || "due_date" in changes;
}

/** 工程を1つ前か後ろと入れ替える */
export async function moveStep(db: D1Database, userId: number, r: Release, step: Step, dir: "up" | "down"): Promise<boolean> {
  const steps = await listSteps(db, r.id);
  const i = steps.findIndex((s) => s.id === step.id);
  const j = dir === "up" ? i - 1 : i + 1;
  const other = steps[j];
  if (i < 0 || !other) return false;
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE release_steps SET sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(other.sort_order, now, userId, step.id),
    db.prepare("UPDATE release_steps SET sort_order = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(step.sort_order, now, userId, other.id),
    auditStmt(db, {
      userId,
      entityType: "step",
      entityId: step.id,
      action: "update",
      summary: `「${r.title}」の工程「${step.name}」を${dir === "up" ? "前" : "後ろ"}に移動`,
      changes: { sort_order: { from: step.sort_order, to: other.sort_order } },
      at: now,
    }),
  ]);
  return true;
}

/** 工程を論理削除する。その工程のタスクも同じ時刻で消す */
export async function deleteStep(db: D1Database, userId: number, r: Release, step: Step) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE release_steps SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, step.id),
    db.prepare("UPDATE tasks SET deleted_at = ?, deleted_by = ? WHERE step_id = ? AND deleted_at IS NULL").bind(now, userId, step.id),
    auditStmt(db, { userId, entityType: "step", entityId: step.id, action: "delete", summary: `「${r.title}」の工程「${step.name}」を削除`, at: now }),
  ]);
}

/* ---------- 楽曲 ---------- */

export type SongInput = { title: string; track_no: number | null; memo: string };
export type OriginalInput = { original_work: string; original_title: string };

export async function listSongs(db: D1Database, releaseId: number): Promise<Song[]> {
  const { results } = await db
    .prepare("SELECT id, release_id, track_no, title, memo FROM songs WHERE release_id = ? AND deleted_at IS NULL ORDER BY track_no IS NULL, track_no, id")
    .bind(releaseId)
    .all<Song>();
  return results;
}

export async function getSong(db: D1Database, id: number): Promise<Song | null> {
  return db.prepare("SELECT id, release_id, track_no, title, memo FROM songs WHERE id = ? AND deleted_at IS NULL").bind(id).first<Song>();
}

function placeholders(n: number) {
  return Array.from({ length: n }, () => "?").join(", ");
}

export async function listOriginals(db: D1Database, songIds: number[]): Promise<SongOriginal[]> {
  if (songIds.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT * FROM song_originals WHERE song_id IN (${placeholders(songIds.length)}) ORDER BY sort_order, id`)
    .bind(...songIds)
    .all<SongOriginal>();
  return results;
}

export async function listCredits(db: D1Database, songIds: number[]): Promise<SongCredit[]> {
  if (songIds.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT c.*, COALESCE(CASE WHEN u.circle_name != '' THEN u.circle_name ELSE u.display_name END, v.name, '') AS person
       FROM song_credits c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN vendors v ON v.id = c.vendor_id
       WHERE c.song_id IN (${placeholders(songIds.length)}) ORDER BY c.sort_order, c.id`,
    )
    .bind(...songIds)
    .all<SongCredit>();
  return results;
}

/** 過去に入れた原作の作品名と原曲名(入力の候補) */
export async function originalSuggestions(db: D1Database): Promise<{ works: string[]; titles: string[] }> {
  const works = await db.prepare("SELECT DISTINCT original_work AS v FROM song_originals ORDER BY v LIMIT 200").all<{ v: string }>();
  const titles = await db.prepare("SELECT DISTINCT original_title AS v FROM song_originals ORDER BY v LIMIT 500").all<{ v: string }>();
  return { works: works.results.map((r) => r.v), titles: titles.results.map((r) => r.v) };
}

/** 楽曲を足し、作品の工程の数だけタスクを作る。原曲も一緒に入れられる */
export async function addSong(db: D1Database, userId: number, r: Release, s: SongInput, originals: OriginalInput[] = []) {
  const now = nowIso();
  const steps = await listSteps(db, r.id);
  const dates = suggestStepDates(r.submission_deadline, r.buffer_days, steps);
  const songId = lastIdOf("songs").sql;
  await db.batch([
    db
      .prepare("INSERT INTO songs (release_id, track_no, title, memo, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(r.id, s.track_no, s.title, s.memo, now, userId, now, userId),
    ...originals.map((o, i) =>
      db
        .prepare(`INSERT INTO song_originals (song_id, original_work, original_title, sort_order) VALUES (${songId}, ?, ?, ?)`)
        .bind(o.original_work, o.original_title, i + 1),
    ),
    ...steps.map((st) =>
      db
        .prepare(
          `INSERT INTO tasks (release_id, song_id, step_id, due_date, created_at, created_by, updated_at, updated_by)
           VALUES (?, ${songId}, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(r.id, st.id, dates.get(st.id) ?? null, now, userId, now, userId),
    ),
    auditStmt(db, { userId, entityType: "song", entityId: lastIdOf("songs"), action: "create", summary: `「${r.title}」に楽曲「${songName(s.title)}」を追加`, at: now }),
  ]);
}

export type CreditInput = { role: string; user_id: number | null; vendor_id: number | null };

/** 曲名・原曲・担当者をまとめて保存する。原曲と担当者は入れ直す */
export async function updateSong(
  db: D1Database,
  userId: number,
  before: Song,
  s: SongInput,
  originals: OriginalInput[],
  credits: CreditInput[],
) {
  const now = nowIso();
  const [oldOriginals, oldCredits] = await Promise.all([listOriginals(db, [before.id]), listCredits(db, [before.id])]);
  const changes: Record<string, { from: unknown; to: unknown }> = diff(before, s, ["title", "track_no", "memo"]);
  const origText = (o: OriginalInput[]) => o.map((x) => `${x.original_work} / ${x.original_title}`).join("、");
  const credText = (c: CreditInput[]) => c.map((x) => `${x.role}:${x.user_id !== null ? `user#${x.user_id}` : `vendor#${x.vendor_id}`}`).join("、");
  if (origText(oldOriginals) !== origText(originals)) changes.originals = { from: origText(oldOriginals), to: origText(originals) };
  if (credText(oldCredits) !== credText(credits)) changes.credits = { from: credText(oldCredits), to: credText(credits) };
  if (Object.keys(changes).length === 0) return;
  await db.batch([
    db
      .prepare("UPDATE songs SET title = ?, track_no = ?, memo = ?, updated_at = ?, updated_by = ? WHERE id = ?")
      .bind(s.title, s.track_no, s.memo, now, userId, before.id),
    db.prepare("DELETE FROM song_originals WHERE song_id = ?").bind(before.id),
    ...originals.map((o, i) =>
      db.prepare("INSERT INTO song_originals (song_id, original_work, original_title, sort_order) VALUES (?, ?, ?, ?)").bind(before.id, o.original_work, o.original_title, i + 1),
    ),
    db.prepare("DELETE FROM song_credits WHERE song_id = ?").bind(before.id),
    ...credits.map((c, i) =>
      db.prepare("INSERT INTO song_credits (song_id, role, user_id, vendor_id, sort_order) VALUES (?, ?, ?, ?, ?)").bind(before.id, c.role, c.user_id, c.vendor_id, i + 1),
    ),
    auditStmt(db, { userId, entityType: "song", entityId: before.id, action: "update", summary: `楽曲「${songName(s.title)}」を変更`, changes, at: now }),
  ]);
}

/** 楽曲を論理削除する。その楽曲のタスクも同じ時刻で消す */
export async function deleteSong(db: D1Database, userId: number, song: Song) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE songs SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, song.id),
    db.prepare("UPDATE tasks SET deleted_at = ?, deleted_by = ? WHERE song_id = ? AND deleted_at IS NULL").bind(now, userId, song.id),
    auditStmt(db, { userId, entityType: "song", entityId: song.id, action: "delete", summary: `楽曲「${songName(song.title)}」を削除`, at: now }),
  ]);
}

/* ---------- タスク ---------- */

const TASK_VIEW_SQL = `SELECT t.*, r.title AS release_title, CASE WHEN s.id IS NULL THEN NULL ELSE ${songNameSql("s")} END AS song_title, s.track_no AS track_no,
    st.name AS step_name, st.duration_days AS step_duration,
    CASE WHEN u.id IS NULL THEN NULL WHEN u.circle_name != '' THEN u.circle_name ELSE u.display_name END AS assignee_name
  FROM tasks t
  JOIN releases r ON r.id = t.release_id AND r.deleted_at IS NULL
  LEFT JOIN songs s ON s.id = t.song_id
  LEFT JOIN release_steps st ON st.id = t.step_id
  LEFT JOIN users u ON u.id = t.assignee_id
  WHERE t.deleted_at IS NULL`;

/** 画面とログで使うタスクの呼び名 */
export function taskLabel(t: Pick<TaskView, "title" | "song_title" | "step_name">): string {
  if (t.step_name) return `${t.song_title ?? ""} / ${t.step_name}`;
  return t.song_title ? `${t.song_title} / ${t.title}` : t.title;
}

/** 名前を付けて作るタスク(作品タスクと楽曲タスク)か。楽曲 × 工程のタスクは工程から決まる */
export function isNamedTask(t: Pick<TaskView, "step_id">): boolean {
  return t.step_id === null;
}

export async function getTaskView(db: D1Database, id: number): Promise<TaskView | null> {
  return db.prepare(`${TASK_VIEW_SQL} AND t.id = ?`).bind(id).first<TaskView>();
}

export async function listReleaseTasks(db: D1Database, releaseId: number): Promise<TaskView[]> {
  const { results } = await db.prepare(`${TASK_VIEW_SQL} AND t.release_id = ? ORDER BY t.id`).bind(releaseId).all<TaskView>();
  return results;
}

export type TaskFilter = {
  /** 担当者の ID。"none" は未定、"all" はすべて */
  assignee: number | "none" | "all";
  releaseId: number | null;
  /** "open" は完了以外 */
  status: TaskStatus | "open" | "all";
  due: "overdue" | "soon" | "all";
  today: string;
  soonUntil: string;
};

export async function listTasks(db: D1Database, f: TaskFilter): Promise<TaskView[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.assignee === "none") where.push("t.assignee_id IS NULL");
  else if (f.assignee !== "all") {
    where.push("t.assignee_id = ?");
    args.push(f.assignee);
  }
  if (f.releaseId !== null) {
    where.push("t.release_id = ?");
    args.push(f.releaseId);
  }
  if (f.status === "open") where.push("t.status != 'done'");
  else if (f.status !== "all") {
    where.push("t.status = ?");
    args.push(f.status);
  }
  if (f.due === "overdue") {
    where.push("t.status != 'done' AND t.due_date < ?");
    args.push(f.today);
  } else if (f.due === "soon") {
    where.push("t.status != 'done' AND t.due_date >= ? AND t.due_date <= ?");
    args.push(f.today, f.soonUntil);
  }
  const sql = `${TASK_VIEW_SQL}${where.map((w) => ` AND ${w}`).join("")}
    ORDER BY t.due_date IS NULL, t.due_date, r.id, s.track_no IS NULL, s.track_no, st.sort_order, t.id LIMIT 500`;
  const { results } = await db.prepare(sql).bind(...args).all<TaskView>();
  return results;
}

/** 作品タスクを足す。song を渡すと、その楽曲の楽曲タスク(工程のないタスク)にする */
export async function addReleaseTask(
  db: D1Database,
  userId: number,
  r: Release,
  t: ReleaseTaskInput & { assignee_id: number | null },
  song: Song | null = null,
) {
  const now = nowIso();
  const due = t.due_date ?? suggestReleaseTaskDate(r.submission_deadline, t.days_before_deadline);
  const summary = song ? `「${r.title}」の楽曲「${songName(song.title)}」にタスク「${t.title}」を追加` : `「${r.title}」に作品タスク「${t.title}」を追加`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO tasks (release_id, song_id, title, assignee_id, due_date, due_date_manual, days_before_deadline, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(r.id, song?.id ?? null, t.title, t.assignee_id, due, t.due_date ? 1 : 0, t.days_before_deadline, now, userId, now, userId),
    auditStmt(db, { userId, entityType: "task", entityId: lastIdOf("tasks"), action: "create", summary, at: now }),
    ...notifyStmts(db, [assignedNotification({ target: "task", name: song ? `${songName(song.title)} / ${t.title}` : t.title, to: t.assignee_id, from: null, actorId: userId })], {
      at: now,
      idSql: lastIdOf("tasks").sql,
    }),
  ]);
}

export type TaskUpdate = {
  title: string;
  assignee_id: number | null;
  due_date: string | null;
  due_date_manual: number;
  days_before_deadline: number | null;
  memo: string;
  ref_url: string;
};

export async function updateTask(db: D1Database, userId: number, before: TaskView, t: TaskUpdate) {
  const changes = diff(before as Task, t, ["title", "assignee_id", "due_date", "due_date_manual", "days_before_deadline", "memo", "ref_url"]);
  if (Object.keys(changes).length === 0) return;
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        "UPDATE tasks SET title = ?, assignee_id = ?, due_date = ?, due_date_manual = ?, days_before_deadline = ?, memo = ?, ref_url = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      )
      .bind(t.title, t.assignee_id, t.due_date, t.due_date_manual, t.days_before_deadline, t.memo, t.ref_url, now, userId, before.id),
    auditStmt(db, { userId, entityType: "task", entityId: before.id, action: "update", summary: `タスク「${taskLabel({ ...before, title: t.title })}」を変更`, changes, at: now }),
    ...notifyStmts(
      db,
      [assignedNotification({ target: "task", name: taskLabel({ ...before, title: t.title }), to: t.assignee_id, from: before.assignee_id, actorId: userId })],
      { at: now, id: before.id },
    ),
  ]);
}

export async function setTaskStatus(db: D1Database, userId: number, before: TaskView, to: TaskStatus) {
  const now = nowIso();
  const completedAt = to === "done" ? now : null;
  await db.batch([
    db.prepare("UPDATE tasks SET status = ?, completed_at = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(to, completedAt, now, userId, before.id),
    auditStmt(db, {
      userId,
      entityType: "task",
      entityId: before.id,
      action: "status",
      summary: `タスク「${taskLabel(before)}」のステータスを${TASK_STATUS_LABEL[before.status]}から${TASK_STATUS_LABEL[to]}に変更`,
      changes: { status: { from: before.status, to } },
      at: now,
    }),
  ]);
}

export async function deleteTask(db: D1Database, userId: number, t: TaskView) {
  const now = nowIso();
  await db.batch([
    db.prepare("UPDATE tasks SET deleted_at = ?, deleted_by = ? WHERE id = ?").bind(now, userId, t.id),
    auditStmt(db, { userId, entityType: "task", entityId: t.id, action: "delete", summary: `タスク「${taskLabel(t)}」を削除`, at: now }),
  ]);
}

/** 締切の見直しで選んだタスクに提案日を入れる。手で決めたタスクと完了したタスクは変えない */
export async function applySchedule(db: D1Database, userId: number, r: Release, updates: { task: TaskView; due: string }[]) {
  const targets = updates.filter((u) => u.task.due_date_manual === 0 && u.task.status !== "done" && u.task.due_date !== u.due);
  if (targets.length === 0) return 0;
  const now = nowIso();
  await db.batch(
    targets.flatMap((u) => [
      db.prepare("UPDATE tasks SET due_date = ?, updated_at = ?, updated_by = ? WHERE id = ? AND due_date_manual = 0").bind(u.due, now, userId, u.task.id),
      auditStmt(db, {
        userId,
        entityType: "task",
        entityId: u.task.id,
        action: "update",
        summary: `「${r.title}」の締切の見直しで、タスク「${taskLabel(u.task)}」の締切を変更`,
        changes: { due_date: { from: u.task.due_date, to: u.due } },
        at: now,
      }),
    ]),
  );
  return targets.length;
}

export function stepsForSchedule(steps: Step[]): StepForSchedule[] {
  return steps.map((s) => ({ id: s.id, sort_order: s.sort_order, duration_days: s.duration_days, due_date: s.due_date }));
}
