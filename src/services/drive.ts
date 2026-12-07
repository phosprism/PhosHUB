// Google Drive のフォルダにあるファイルの一覧を読む(DESIGN.md 3.2「Drive のファイル」)
// フォルダは「リンクを知っている全員」が閲覧できるように共有しておき、API キーで読む
import type { Env } from "../env";
import type { DriveEntry } from "../domain/drive";

const API = "https://www.googleapis.com/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
/** 作品ごとのフォルダなので、下のフォルダは3段まで、ファイルは2000件までで打ち切る */
const MAX_DEPTH = 3;
const MAX_FILES = 2000;

export type DriveList = { ok: true; files: DriveEntry[]; truncated: boolean } | { ok: false; error: string };

type ApiFile = { id: string; name: string; mimeType: string; modifiedTime?: string };

function errorText(status: number): string {
  if (status === 400 || status === 403) return "Google の API キーが使えません。GOOGLE_API_KEY と、Google Cloud で Drive API を有効にしているかを確かめてください。";
  if (status === 404) return "フォルダが見つかりません。URL と、フォルダを「リンクを知っている全員」に共有しているかを確かめてください。";
  if (status === 429) return "Google の利用制限にかかりました。少し待ってから読み込み直してください。";
  return `Drive からファイルの一覧を取れませんでした(HTTP ${status})。`;
}

export async function listDriveFolder(env: Env, folderId: string): Promise<DriveList> {
  const key = env.GOOGLE_API_KEY;
  if (!key) return { ok: false, error: "Google の API キー(GOOGLE_API_KEY)が登録されていません。" };
  // folderId は domain/drive.ts の parseFolderId で英数字と - _ だけに絞ってある
  if (!/^[A-Za-z0-9_-]+$/.test(folderId)) return { ok: false, error: "フォルダの ID が正しくありません。" };
  const files: DriveEntry[] = [];
  let truncated = false;
  try {
    const queue: { id: string; depth: number; prefix: string }[] = [{ id: folderId, depth: 0, prefix: "" }];
    while (queue.length > 0) {
      const dir = queue.shift()!;
      let pageToken = "";
      do {
        const q = new URLSearchParams({
          q: `'${dir.id}' in parents and trashed = false`,
          fields: "nextPageToken,files(id,name,mimeType,modifiedTime)",
          pageSize: "1000",
          supportsAllDrives: "true",
          includeItemsFromAllDrives: "true",
          key,
        });
        if (pageToken) q.set("pageToken", pageToken);
        const res = await fetch(`${API}?${q}`);
        if (!res.ok) return { ok: false, error: errorText(res.status) };
        const body = (await res.json()) as { files?: ApiFile[]; nextPageToken?: string };
        for (const f of body.files ?? []) {
          if (f.mimeType === FOLDER) {
            if (dir.depth + 1 <= MAX_DEPTH) queue.push({ id: f.id, depth: dir.depth + 1, prefix: `${dir.prefix}${f.name}/` });
            else truncated = true;
            continue;
          }
          if (files.length >= MAX_FILES) {
            truncated = true;
            break;
          }
          files.push({ id: f.id, name: f.name, modifiedTime: f.modifiedTime ?? null });
        }
        pageToken = files.length >= MAX_FILES ? "" : (body.nextPageToken ?? "");
      } while (pageToken);
    }
  } catch {
    return { ok: false, error: "Google Drive につながりませんでした。少し待ってから読み込み直してください。" };
  }
  return { ok: true, files, truncated };
}
