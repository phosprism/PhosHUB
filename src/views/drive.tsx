// Drive のファイルの表示(作品の画面と楽曲の画面)
import type { DriveFile } from "../db/drive";
import type { Release, Song, Step } from "../db/types";
import { fileUrl, folderUrl, NAME_RULE, newerFirst } from "../domain/drive";
import { songName } from "../domain/song";
import { Csrf, Empty, Icon, PostButton } from "./ui";

/** 日本時間の 12/7 9:07 */
function shortAt(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function trackLabel(song: Song | undefined) {
  if (!song) return "";
  return `${song.track_no !== null ? String(song.track_no).padStart(2, "0") : "--"} ${songName(song.title)}`;
}

/** 楽曲の順、工程の順、新しい版の順に並べる */
function sortLinked(files: DriveFile[], songs: Song[], steps: Step[]) {
  const songIdx = new Map(songs.map((s, i) => [s.id, i]));
  const stepIdx = new Map(steps.map((s, i) => [s.id, i]));
  return files
    .filter((f) => f.song_id !== null)
    .sort(
      (a, b) =>
        (songIdx.get(a.song_id!) ?? 999) - (songIdx.get(b.song_id!) ?? 999) ||
        (a.step_id === null ? 999 : (stepIdx.get(a.step_id) ?? 998)) - (b.step_id === null ? 999 : (stepIdx.get(b.step_id) ?? 998)) ||
        newerFirst(a, b),
    );
}

function FileRow({ f, label, stepName }: { f: DriveFile; label: string; stepName: string | undefined }) {
  return (
    <div class="list-item">
      <div class="grow">
        <a class="title" href={fileUrl(f.drive_id)} target="_blank" rel="noopener">
          {f.name}
        </a>
        <div class="meta">
          {[label, stepName ?? "工程なし", f.version !== null ? `v${f.version}` : "", f.modified_at ? `${shortAt(f.modified_at)} 更新` : ""].filter(Boolean).join(" ・")}
        </div>
        {f.note ? <div class="small drive-note">{f.note}</div> : null}
      </div>
    </div>
  );
}

/** 作品の画面の「Drive のファイル」 */
export function DriveSection({ r, files, songs, steps, csrf }: { r: Release; files: DriveFile[]; songs: Song[]; steps: Step[]; csrf: string }) {
  const songById = new Map(songs.map((s) => [s.id, s]));
  const stepById = new Map(steps.map((s) => [s.id, s]));
  const linked = sortLinked(files, songs, steps);
  const fix = files.filter((f) => f.song_id === null || f.note !== null);
  return (
    <section class="section" id="drive">
      <div class="section-head">
        <h2>Drive のファイル</h2>
        {r.drive_folder_id ? (
          <a class="small" href={folderUrl(r.drive_folder_id)} target="_blank" rel="noopener">
            フォルダを開く
          </a>
        ) : null}
      </div>
      <div class="card card-body">
        <form method="post" action={`/releases/${r.id}/drive`} class="filters" style="margin-bottom:0">
          <Csrf token={csrf} />
          <label class="field" style="flex:1;min-width:240px">
            <span>Google Drive のフォルダの URL</span>
            <input type="url" name="folder" value={r.drive_folder_id ? folderUrl(r.drive_folder_id) : ""} placeholder="https://drive.google.com/drive/folders/..." maxlength={300} />
          </label>
          <button type="submit" class="btn">
            保存する
          </button>
        </form>
        <p class="small muted" style="margin:12px 0 0">
          フォルダは「リンクを知っている全員」が閲覧できるように共有してください。ファイル名は「{NAME_RULE}.wav」のように「曲番号_曲名_工程名_版」の形にします。工程名と版は省けます。
        </p>
        {r.drive_folder_id ? (
          <div class="actions" style="margin-top:16px">
            <PostButton action={`/releases/${r.id}/drive/sync`} csrf={csrf} label="Drive から読み込む" kind="btn-primary" />
            <span class="small muted">{r.drive_synced_at ? `最後に読み込んだのは ${shortAt(r.drive_synced_at)}` : "まだ読み込んでいません"}</span>
          </div>
        ) : null}
      </div>

      {fix.length > 0 ? (
        <>
          <div class="section-head" style="margin-top:24px">
            <h3 class="drive-sub">ファイル名を直すもの</h3>
            <span class="small muted">{`${fix.length}件`}</span>
          </div>
          <div class="card">
            <div class="list">
              {fix.map((f) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={fileUrl(f.drive_id)} target="_blank" rel="noopener">
                      {f.name}
                    </a>
                    <div class={`small ${f.problem ? "drive-problem" : "drive-note"}`}>{f.problem ?? `${trackLabel(songById.get(f.song_id!))} に紐づけました。${f.note}`}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {r.drive_synced_at ? (
        <details class="disclose" style="margin-top:24px">
          <summary>{`楽曲に紐づけたファイル(${linked.length}件)`}</summary>
          <div class="card">
            {linked.length === 0 ? (
              <Empty text="楽曲に紐づいたファイルはありません。" />
            ) : (
              <div class="list">
                {linked.map((f) => (
                  <FileRow f={f} label={trackLabel(songById.get(f.song_id!))} stepName={f.step_id !== null ? stepById.get(f.step_id)?.name : undefined} />
                ))}
              </div>
            )}
          </div>
        </details>
      ) : null}
    </section>
  );
}

/** 楽曲の画面の「Drive のファイル」 */
export function SongFiles({ song, files, steps, releaseId }: { song: Song; files: DriveFile[]; steps: Step[]; releaseId: number }) {
  const stepById = new Map(steps.map((s) => [s.id, s]));
  const mine = sortLinked(
    files.filter((f) => f.song_id === song.id),
    [song],
    steps,
  );
  return (
    <section class="section">
      <div class="section-head">
        <h2>Drive のファイル</h2>
        <a class="small" href={`/releases/${releaseId}#drive`}>
          作品の画面で読み込む
        </a>
      </div>
      <div class="card">
        {mine.length === 0 ? (
          <Empty text="この楽曲に紐づいたファイルはありません。" />
        ) : (
          <div class="list">
            {mine.map((f) => (
              <FileRow f={f} label="" stepName={f.step_id !== null ? stepById.get(f.step_id)?.name : undefined} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** マトリクスのセルの右上に出す、最新のファイルへのリンク */
export function CellFile({ f }: { f: DriveFile | undefined }) {
  if (!f) return null;
  return (
    <a class="cell-file" href={fileUrl(f.drive_id)} target="_blank" rel="noopener" title={f.name} aria-label={`最新のファイル ${f.name}`}>
      <Icon name="file" size={14} />
      {f.version !== null ? `v${f.version}` : "最新"}
    </a>
  );
}
