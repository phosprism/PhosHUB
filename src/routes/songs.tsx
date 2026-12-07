// 楽曲(詳細・編集・削除)
import { Hono } from "hono";
import { listDriveFiles } from "../db/drive";
import { SongFiles } from "../views/drive";
import type { AppEnv } from "../env";
import { todayJst } from "../domain/dates";
import {
  addReleaseTask,
  deleteSong,
  getRelease,
  getSong,
  listCredits,
  listOriginals,
  listReleaseTasks,
  listSteps,
  originalSuggestions,
  updateSong,
  type CreditInput,
  type OriginalInput,
} from "../db/production";
import type { Song } from "../db/types";
import { listActiveUsers } from "../db/users";
import { listCommissionsFor } from "../db/commissions";
import { COMMISSION_DUE_STATUSES, COMMISSION_STATUS_LABEL } from "../domain/status";
import { back, clip, daysOrNull, fixedDate, idParam, intOrNull, notFound, readForm, render, type Ctx } from "./helpers";
import { Csrf, Due, Empty, Icon, PostButton, Status } from "../views/ui";
import { songName } from "../domain/song";

const app = new Hono<AppEnv>();

/** 担当者の役割の候補(自由入力もできる) */
const CREDIT_ROLES = ["作曲", "編曲", "作詞", "ボーカル", "ギター", "ベース", "ミックス", "マスタリング"];

async function loadSong(c: Ctx): Promise<Song | null> {
  const id = idParam(c);
  return id === null ? null : getSong(c.env.DB, id);
}

async function listVendors(db: D1Database) {
  const { results } = await db.prepare("SELECT id, name FROM vendors WHERE deleted_at IS NULL ORDER BY name").all<{ id: number; name: string }>();
  return results;
}

app.get("/songs/:id", async (c) => {
  const song = await loadSong(c);
  if (!song) return notFound(c);
  const db = c.env.DB;
  const r = await getRelease(db, song.release_id);
  if (!r) return notFound(c);
  const [steps, tasks, originals, credits, commissions, users, files] = await Promise.all([
    listSteps(db, r.id),
    listReleaseTasks(db, r.id),
    listOriginals(db, [song.id]),
    listCredits(db, [song.id]),
    listCommissionsFor(db, { songId: song.id }),
    listActiveUsers(db),
    listDriveFiles(db, r.id),
  ]);
  const mine = tasks.filter((t) => t.song_id === song.id && t.step_id !== null);
  const own = tasks.filter((t) => t.song_id === song.id && t.step_id === null);
  const today = todayJst();
  const csrf = c.get("csrf");
  return render(
    c,
    songName(song.title),
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a> / <a href={`/releases/${r.id}`}>{r.title}</a>
          </div>
          <h1>
            {song.track_no !== null ? <span class="mono muted">{String(song.track_no).padStart(2, "0")} </span> : null}
            {songName(song.title)}
          </h1>
        </div>
        <div class="actions">
          <a class="btn" href={`/songs/${song.id}/edit`}>
            楽曲を編集する
          </a>
        </div>
      </div>
      <div class="grid-2">
        <div class="card card-body">
          <h2>原曲</h2>
          {originals.length === 0 ? (
            <p class="sub">未登録</p>
          ) : (
            <ul class="plain">
              {originals.map((o) => (
                <li>
                  {o.original_title}
                  <span class="small muted">{o.original_work ? ` ${o.original_work}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div class="card card-body">
          <h2>担当者</h2>
          {credits.length === 0 ? (
            <p class="sub">未登録</p>
          ) : (
            <dl class="props">
              {credits.map((cr) => (
                <>
                  <dt>{cr.role}</dt>
                  <dd>
                    {cr.person}
                    {cr.vendor_id !== null ? <span class="small muted"> 外部</span> : null}
                  </dd>
                </>
              ))}
            </dl>
          )}
        </div>
      </div>
      {song.memo ? (
        <section class="section">
          <h2>メモ</h2>
          <p style="white-space:pre-wrap">{song.memo}</p>
        </section>
      ) : null}
      <section class="section">
        <h2>工程ごとのタスク</h2>
        <div class="card">
          {mine.length === 0 ? (
            <Empty text="この作品には工程がありません。" />
          ) : (
            <div class="list">
              {steps.map((st) => {
                const t = mine.find((x) => x.step_id === st.id);
                if (!t) return null;
                return (
                  <div class="list-item">
                    <div class="grow">
                      <a class="title" href={`/tasks/${t.id}`}>
                        {st.name}
                      </a>
                      <div class="meta">{t.assignee_name ?? "担当未定"}</div>
                    </div>
                    <Due due={t.due_date} today={today} done={t.status === "done"} />
                    <Status status={t.status} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
      {r.drive_folder_id ? <SongFiles song={song} files={files} steps={steps} releaseId={r.id} /> : null}
      <section class="section">
        <h2>楽曲タスク</h2>
        <div class="card">
          {own.length === 0 ? (
            <Empty text="歌詞カードの用意のように、工程にないこの曲だけの作業をここに追加できます。" />
          ) : (
            <div class="list">
              {own.map((t) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/tasks/${t.id}`}>
                      {t.title}
                    </a>
                    <div class="meta">{t.assignee_name ?? "担当未定"}</div>
                  </div>
                  <Due due={t.due_date} today={today} done={t.status === "done"} />
                  <Status status={t.status} />
                </div>
              ))}
            </div>
          )}
        </div>
        <form method="post" action={`/songs/${song.id}/tasks`} class="filters" style="margin-top:16px">
          <Csrf token={csrf} />
          <label class="field" style="flex:1;min-width:200px">
            <span>タスクの名前</span>
            <input type="text" name="title" required maxlength={60} placeholder="例: 歌詞カードの原稿" />
          </label>
          <label class="field" style="max-width:160px">
            <span>入稿締切の何日前</span>
            <input type="number" name="days_before_deadline" min="0" max="365" />
          </label>
          <label class="field" style="max-width:180px">
            <span>または締切日</span>
            <input type="date" name="due_date" />
          </label>
          <label class="field">
            <span>担当者</span>
            <select name="assignee_id">
              <option value="">未定</option>
              {users.map((u) => (
                <option value={String(u.id)}>{u.circle_name || u.display_name}</option>
              ))}
            </select>
          </label>
          <button type="submit" class="btn">
            <Icon name="plus" />
            タスクを追加する
          </button>
        </form>
      </section>
      <section class="section">
        <div class="section-head">
          <h2>外注依頼</h2>
          <a class="small" href={`/commissions/new?song=${song.id}`}>
            依頼を追加する
          </a>
        </div>
        <div class="card">
          {commissions.length === 0 ? (
            <Empty text="この楽曲に紐づく外注依頼はありません。" />
          ) : (
            <div class="list">
              {commissions.map((cm) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/commissions/${cm.id}`}>
                      {cm.title}
                    </a>
                    <div class="meta">{cm.vendor_name}</div>
                  </div>
                  <Due due={cm.due_date} today={today} done={!COMMISSION_DUE_STATUSES.includes(cm.status)} />
                  <span class="tag">{COMMISSION_STATUS_LABEL[cm.status]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </>,
  );
});

app.post("/songs/:id/tasks", async (c) => {
  const song = await loadSong(c);
  if (!song) return notFound(c);
  const db = c.env.DB;
  const r = await getRelease(db, song.release_id);
  if (!r) return notFound(c);
  const to = `/songs/${song.id}`;
  const f = await readForm(c);
  const title = clip(f.get("title"), 60);
  if (!title) return back(c, to, "error", "タスクの名前を入れてください。");
  const d = daysOrNull(f.get("days_before_deadline"));
  if (d === "invalid") return back(c, to, "error", "日数は 0〜365 の整数で入れてください。");
  const due = fixedDate(f.get("due_date"));
  if (due === "invalid") return back(c, to, "error", "締切日の形式が正しくありません。");
  const assignee = intOrNull(f.get("assignee_id"));
  const users = await listActiveUsers(db);
  const assignee_id = assignee !== null && users.some((u) => u.id === assignee) ? assignee : null;
  await addReleaseTask(db, c.get("user").id, r, { title, days_before_deadline: d, due_date: due, assignee_id }, song);
  return back(c, to, "ok", `タスク「${title}」を追加しました。`);
});

app.get("/songs/:id/edit", async (c) => {
  const song = await loadSong(c);
  if (!song) return notFound(c);
  const db = c.env.DB;
  const r = await getRelease(db, song.release_id);
  if (!r) return notFound(c);
  const [originals, credits, users, vendors, sugg] = await Promise.all([
    listOriginals(db, [song.id]),
    listCredits(db, [song.id]),
    listActiveUsers(db),
    listVendors(db),
    originalSuggestions(db),
  ]);
  const csrf = c.get("csrf");
  const origRows: OriginalInput[] = [...originals, { original_work: "", original_title: "" }];
  const creditRows: CreditInput[] = [...credits, { role: "", user_id: null, vendor_id: null }];
  // 利用を止めた人がすでに担当に入っていても、編集で外れないように選択肢に残す
  const people = [
    ...users.map((u) => ({ value: `u:${u.id}`, label: u.circle_name || u.display_name })),
    ...credits.filter((cr) => cr.user_id !== null && !users.some((u) => u.id === cr.user_id)).map((cr) => ({ value: `u:${cr.user_id}`, label: cr.person })),
  ];
  const personSelect = (cr: CreditInput | null, disabled = false) => {
    const sel = cr?.user_id != null ? `u:${cr.user_id}` : cr?.vendor_id != null ? `v:${cr.vendor_id}` : "";
    return (
      <select name="credit_person" aria-label="担当する人" disabled={disabled}>
        <option value="">選ぶ</option>
        <optgroup label="メンバー">
          {people.map((p) => (
            <option value={p.value} selected={p.value === sel}>
              {p.label}
            </option>
          ))}
        </optgroup>
        {vendors.length > 0 ? (
          <optgroup label="取引先">
            {vendors.map((v) => (
              <option value={`v:${v.id}`} selected={`v:${v.id}` === sel}>
                {v.name}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
    );
  };
  return render(
    c,
    `${songName(song.title)}の編集`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a> / <a href={`/releases/${r.id}`}>{r.title}</a> / <a href={`/songs/${song.id}`}>{songName(song.title)}</a>
          </div>
          <h1>楽曲を編集する</h1>
        </div>
      </div>
      <datalist id="orig-works">
        {sugg.works.map((w) => (
          <option value={w} />
        ))}
      </datalist>
      <datalist id="orig-titles">
        {sugg.titles.map((w) => (
          <option value={w} />
        ))}
      </datalist>
      <datalist id="credit-roles">
        {CREDIT_ROLES.map((w) => (
          <option value={w} />
        ))}
      </datalist>
      <form method="post" action={`/songs/${song.id}/edit`} class="form card card-body">
        <Csrf token={csrf} />
        <div class="row">
          <label class="field" style="max-width:120px">
            <span>トラック</span>
            <input type="number" name="track_no" min="1" max="99" value={song.track_no !== null ? String(song.track_no) : ""} />
          </label>
          <label class="field">
            <span>曲名</span>
            <input type="text" name="title" value={song.title} maxlength={100} />
            <span class="hint">決まっていなければ空欄でかまいません。「曲名未定」と表示します。</span>
          </label>
        </div>
        <div class="field">
          <span>原曲</span>
          <span class="hint">原作の作品名と曲名の組です。1曲に複数を付けられます。</span>
          <div class="repeat" id="orig-rows">
            {origRows.map((o) => (
              <div class="repeat-row">
                <input type="text" name="orig_work" value={o.original_work} list="orig-works" placeholder="原作の作品名" aria-label="原作の作品名" maxlength={100} />
                <input type="text" name="orig_title" value={o.original_title} list="orig-titles" placeholder="原曲名" aria-label="原曲名" maxlength={100} />
              </div>
            ))}
            <div class="repeat-row" data-template hidden>
              <input type="text" name="orig_work" list="orig-works" placeholder="原作の作品名" aria-label="原作の作品名" maxlength={100} disabled />
              <input type="text" name="orig_title" list="orig-titles" placeholder="原曲名" aria-label="原曲名" maxlength={100} disabled />
            </div>
          </div>
          <div>
            <button type="button" class="btn btn-sm btn-ghost" data-add-row="orig-rows">
              <Icon name="plus" />
              原曲の行を追加する
            </button>
          </div>
        </div>
        <div class="field">
          <span>担当者</span>
          <span class="hint">役割と人の組です。ゲストボーカルなどは、取引先台帳に登録すると選べます。</span>
          <div class="repeat" id="credit-rows">
            {creditRows.map((cr) => (
              <div class="repeat-row">
                <input type="text" name="credit_role" value={cr.role} list="credit-roles" placeholder="役割" aria-label="役割" maxlength={40} />
                {personSelect(cr)}
              </div>
            ))}
            <div class="repeat-row" data-template hidden>
              <input type="text" name="credit_role" list="credit-roles" placeholder="役割" aria-label="役割" maxlength={40} disabled />
              {personSelect(null, true)}
            </div>
          </div>
          <div>
            <button type="button" class="btn btn-sm btn-ghost" data-add-row="credit-rows">
              <Icon name="plus" />
              担当者の行を追加する
            </button>
          </div>
        </div>
        <label class="field">
          <span>メモ</span>
          <textarea name="memo">{song.memo}</textarea>
        </label>
        <div>
          <button type="submit" class="btn btn-primary">
            保存する
          </button>
        </div>
      </form>
      <section class="section">
        <h2>楽曲の削除</h2>
        <p class="sub">この楽曲のタスクも一緒に削除します。削除したデータは管理者が元に戻せます。</p>
        <PostButton action={`/songs/${song.id}/delete`} csrf={csrf} label="楽曲を削除する" kind="btn-danger" confirm={`「${songName(song.title)}」を削除します。よろしいですか。`} />
      </section>
    </>,
  );
});

app.post("/songs/:id/edit", async (c) => {
  const song = await loadSong(c);
  if (!song) return notFound(c);
  const db = c.env.DB;
  const to = `/songs/${song.id}/edit`;
  const f = await readForm(c);
  const title = clip(f.get("title"), 100);
  const track = f.get("track_no");
  const track_no = track === "" ? null : intOrNull(track);
  if (track !== "" && (track_no === null || track_no < 1 || track_no > 99)) return back(c, to, "error", "トラック番号は 1〜99 で入れてください。");

  const works = f.all("orig_work");
  const titles = f.all("orig_title");
  const originals: OriginalInput[] = [];
  for (let i = 0; i < Math.max(works.length, titles.length); i++) {
    const w = clip(works[i] ?? "", 100);
    const t = clip(titles[i] ?? "", 100);
    if (!w && !t) continue;
    if (!t) return back(c, to, "error", "原曲は曲名を入れてください。作品名だけの行は保存できません。");
    originals.push({ original_work: w, original_title: t });
  }
  if (!title && originals.length === 0) return back(c, to, "error", "曲名か原曲名を入れてください。");

  const roles = f.all("credit_role");
  const persons = f.all("credit_person");
  const [users, vendors, oldCredits] = await Promise.all([listActiveUsers(db), listVendors(db), listCredits(db, [song.id])]);
  const credits: CreditInput[] = [];
  for (let i = 0; i < Math.max(roles.length, persons.length); i++) {
    const role = clip(roles[i] ?? "", 40);
    const p = persons[i] ?? "";
    if (!role && !p) continue;
    if (!role || !p) return back(c, to, "error", "担当者は役割と人の両方を入れてください。");
    const m = /^([uv]):(\d{1,9})$/.exec(p);
    const id = m ? Number(m[2]) : NaN;
    if (m?.[1] === "u" && (users.some((u) => u.id === id) || oldCredits.some((cr) => cr.user_id === id))) credits.push({ role, user_id: id, vendor_id: null });
    else if (m?.[1] === "v" && vendors.some((v) => v.id === id)) credits.push({ role, user_id: null, vendor_id: id });
    else return back(c, to, "error", "担当者に選んだ人が見つかりません。");
  }

  await updateSong(db, c.get("user").id, song, { title, track_no, memo: clip(f.get("memo"), 2000) }, originals, credits);
  return back(c, `/songs/${song.id}`, "ok", "保存しました。");
});

app.post("/songs/:id/delete", async (c) => {
  const song = await loadSong(c);
  if (!song) return notFound(c);
  await deleteSong(c.env.DB, c.get("user").id, song);
  return back(c, `/releases/${song.release_id}`, "ok", `楽曲「${songName(song.title)}」を削除しました。`);
});

export default app;
