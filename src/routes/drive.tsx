// 作品の Drive のフォルダの設定と、ファイルの読み込み(DESIGN.md 3.2「Drive のファイル」)
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { matchFiles, parseFolderId } from "../domain/drive";
import { getRelease, listSongs, listSteps } from "../db/production";
import { replaceDriveFiles, setDriveFolder } from "../db/drive";
import { listDriveFolder } from "../services/drive";
import { back, idParam, notFound, readForm } from "./helpers";

const app = new Hono<AppEnv>();

app.post("/releases/:id/drive", async (c) => {
  const id = idParam(c);
  const r = id === null ? null : await getRelease(c.env.DB, id);
  if (!r) return notFound(c);
  const raw = (await readForm(c)).get("folder");
  const folderId = raw === "" ? null : parseFolderId(raw);
  const to = `/releases/${r.id}#drive`;
  if (raw !== "" && !folderId) return back(c, to, "error", "フォルダの URL を、https://drive.google.com/drive/folders/ で始まる形で入れてください。");
  await setDriveFolder(c.env.DB, c.get("user").id, r, folderId);
  return back(c, to, "ok", folderId ? "Drive のフォルダを保存しました。「Drive から読み込む」でファイルを読み込めます。" : "Drive のフォルダを外しました。");
});

app.post("/releases/:id/drive/sync", async (c) => {
  const db = c.env.DB;
  const id = idParam(c);
  const r = id === null ? null : await getRelease(db, id);
  if (!r) return notFound(c);
  const to = `/releases/${r.id}#drive`;
  if (!r.drive_folder_id) return back(c, to, "error", "先に Drive のフォルダの URL を保存してください。");
  const list = await listDriveFolder(c.env, r.drive_folder_id);
  if (!list.ok) return back(c, to, "error", list.error);
  const [songs, steps] = await Promise.all([listSongs(db, r.id), listSteps(db, r.id)]);
  const rows = matchFiles(list.files, songs, steps);
  await replaceDriveFiles(db, c.get("user").id, r, rows);
  if (rows.length === 0) return back(c, to, "error", "ファイルが見つかりませんでした。フォルダを「リンクを知っている全員」に共有しているかを確かめてください。");
  const linked = rows.filter((x) => x.song_id !== null).length;
  const fix = rows.filter((x) => x.song_id === null || x.note !== null).length;
  const tail = list.truncated ? "ファイルが多いため、一部だけを読み込みました。" : "";
  return back(c, to, "ok", `${rows.length}件のファイルを読み込み、${linked}件を楽曲に紐づけました。${fix > 0 ? `ファイル名を直すものが${fix}件あります。` : ""}${tail}`);
});

export default app;
