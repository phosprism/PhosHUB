// Drive のフォルダの設定と、読み込んだファイルの一覧(DESIGN.md 3.2「Drive のファイル」)
import { nowIso } from "../domain/dates";
import type { DriveRow } from "../domain/drive";
import { auditStmt } from "../services/audit";
import type { Release } from "./types";

export type DriveFile = DriveRow & { id: number; release_id: number; synced_at: string };

export async function setDriveFolder(db: D1Database, actorId: number, r: Release, folderId: string | null) {
  if (r.drive_folder_id === folderId) return;
  const now = nowIso();
  const stmts = [
    db.prepare("UPDATE releases SET drive_folder_id = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(folderId, now, actorId, r.id),
    auditStmt(db, {
      userId: actorId,
      entityType: "release",
      entityId: r.id,
      action: "update",
      summary: folderId ? `${r.title} の Drive のフォルダを設定` : `${r.title} の Drive のフォルダを外した`,
      changes: { drive_folder_id: { from: r.drive_folder_id, to: folderId } },
      at: now,
    }),
  ];
  // フォルダを変えたら、前のフォルダから読み込んだ一覧は消す
  stmts.push(db.prepare("DELETE FROM drive_files WHERE release_id = ?").bind(r.id));
  stmts.push(db.prepare("UPDATE releases SET drive_synced_at = NULL WHERE id = ?").bind(r.id));
  await db.batch(stmts);
}

/** D1 は1つの文に100個までしか値を渡せないので、10行ずつまとめて入れる */
const CHUNK = 10;

/** 作品の一覧を、読み込んだ結果で入れ替える */
export async function replaceDriveFiles(db: D1Database, actorId: number, r: Release, rows: DriveRow[]) {
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [db.prepare("DELETE FROM drive_files WHERE release_id = ?").bind(r.id)];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    stmts.push(
      db
        .prepare(
          `INSERT INTO drive_files (release_id, drive_id, name, song_id, step_id, version, modified_at, problem, note, synced_at) VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
        )
        .bind(...part.flatMap((x) => [r.id, x.drive_id, x.name, x.song_id, x.step_id, x.version, x.modified_at, x.problem, x.note, now])),
    );
  }
  const linked = rows.filter((x) => x.song_id !== null).length;
  stmts.push(
    db.prepare("UPDATE releases SET drive_synced_at = ? WHERE id = ?").bind(now, r.id),
    auditStmt(db, {
      userId: actorId,
      entityType: "release",
      entityId: r.id,
      action: "update",
      summary: `${r.title} の Drive のファイルを読み込み(${rows.length}件、楽曲に紐づけ ${linked}件)`,
      at: now,
    }),
  );
  await db.batch(stmts);
}

/** 作品のファイル。消した楽曲と工程への紐づけは、ないものとして扱う */
export async function listDriveFiles(db: D1Database, releaseId: number): Promise<DriveFile[]> {
  const { results } = await db
    .prepare(
      `SELECT f.id, f.release_id, f.drive_id, f.name,
              CASE WHEN s.deleted_at IS NULL THEN f.song_id END AS song_id,
              CASE WHEN st.deleted_at IS NULL THEN f.step_id END AS step_id,
              f.version, f.modified_at,
              CASE WHEN f.song_id IS NOT NULL AND s.deleted_at IS NOT NULL THEN '紐づけていた楽曲が削除されました' ELSE f.problem END AS problem,
              f.note, f.synced_at
       FROM drive_files f
       LEFT JOIN songs s ON s.id = f.song_id
       LEFT JOIN release_steps st ON st.id = f.step_id
       WHERE f.release_id = ?
       ORDER BY f.name COLLATE NOCASE`,
    )
    .bind(releaseId)
    .all<DriveFile>();
  return results;
}
