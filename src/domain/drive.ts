// Google Drive のファイル名から、楽曲と工程を決める(DESIGN.md 3.2「Drive のファイル」)
// ファイル名の決まり: 「曲番号_曲名_工程名_版.拡張子」(例: 03_夜明けの見本_ミックス_v2.wav)
// 工程名と版は省いてよい。楽曲は曲番号で決め、曲名が違っても紐づける(違うことは知らせる)

export type DriveEntry = { id: string; name: string; modifiedTime: string | null };

export type DriveRow = {
  drive_id: string;
  name: string;
  song_id: number | null;
  step_id: number | null;
  version: number | null;
  modified_at: string | null;
  problem: string | null;
  note: string | null;
};

type SongRef = { id: number; track_no: number | null; title: string };
type StepRef = { id: number; name: string };

export const NAME_RULE = "03_曲名_ミックス_v2";

/** フォルダの URL か ID から、フォルダの ID を取り出す。形が違えば null */
export function parseFolderId(input: string): string | null {
  const v = input.trim();
  const m = /^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?id=)([A-Za-z0-9_-]+)/.exec(v);
  const id = m ? m[1]! : v;
  return /^[A-Za-z0-9_-]{10,100}$/.test(id) ? id : null;
}

export function fileUrl(driveId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/view`;
}

export function folderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

/** 比べるときは、全角と半角、大文字と小文字、空白の違いを無視する */
function norm(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

function stripExt(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 1つのファイルを楽曲と工程に紐づける */
export function matchFile(f: DriveEntry, songs: SongRef[], steps: StepRef[]): DriveRow {
  const row: DriveRow = { drive_id: f.id, name: f.name, song_id: null, step_id: null, version: null, modified_at: f.modifiedTime, problem: null, note: null };
  const tokens = stripExt(f.name.normalize("NFKC"))
    .split("_")
    .map((t) => t.trim())
    .filter((t) => t !== "");
  const first = tokens[0] ?? "";
  if (!/^\d{1,3}$/.test(first)) {
    row.problem = `曲番号で始まっていません(例: ${NAME_RULE})`;
    return row;
  }
  const trackNo = Number(first);
  const song = songs.find((s) => s.track_no === trackNo);
  if (!song) {
    row.problem = `曲番号 ${pad(trackNo)} の楽曲がありません`;
    return row;
  }
  row.song_id = song.id;
  const rest = tokens.slice(1);
  const ver = /^v(\d{1,4})$/i.exec(rest[rest.length - 1] ?? "");
  if (ver) {
    row.version = Number(ver[1]);
    rest.pop();
  }
  // 最後の区切りが工程名なら工程に紐づける。ただし曲名そのものが工程名と同じときは曲名として扱う
  const last = rest[rest.length - 1];
  const step = last === undefined ? undefined : steps.find((s) => norm(s.name) === norm(last));
  if (step && (rest.length >= 2 || norm(last!) !== norm(song.title))) {
    row.step_id = step.id;
    rest.pop();
  }
  const title = rest.join("_");
  if (song.title !== "" && norm(title) !== norm(song.title)) {
    const withoutLast = rest.slice(0, -1).join("_");
    if (!step && rest.length >= 2 && norm(withoutLast) === norm(song.title)) row.note = `工程「${last}」がこの作品にありません`;
    else if (title === "") row.note = "曲名が入っていません";
    else row.note = `曲名が PhosHUB の「${song.title}」と違います`;
  }
  return row;
}

export function matchFiles(files: DriveEntry[], songs: SongRef[], steps: StepRef[]): DriveRow[] {
  return files.map((f) => matchFile(f, songs, steps));
}

type Versioned = { song_id: number | null; step_id: number | null; version: number | null; modified_at: string | null };

/** 新しいものが先。版の大きいもの、版がなければ更新日時の新しいもの */
export function newerFirst<T extends Versioned>(a: T, b: T): number {
  return (b.version ?? -1) - (a.version ?? -1) || (b.modified_at ?? "").localeCompare(a.modified_at ?? "");
}

/** 楽曲 × 工程ごとの最新のファイル。キーは「楽曲ID:工程ID」 */
export function latestByCell<T extends Versioned>(rows: T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const r of rows) {
    if (r.song_id === null || r.step_id === null) continue;
    const key = `${r.song_id}:${r.step_id}`;
    const cur = out.get(key);
    if (!cur || newerFirst(r, cur) < 0) out.set(key, r);
  }
  return out;
}
