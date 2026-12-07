// 作品(一覧・作成・詳細のマトリクス・編集・工程・締切の見直し)
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { diffDays, dueState, formatLong, formatShort, todayJst } from "../domain/dates";
import { planSchedule, startHint, suggestStepDates } from "../domain/schedule";
import {
  RELEASE_STATUSES,
  RELEASE_STATUS_LABEL,
  canMoveRelease,
  isReleaseStatus,
  type ReleaseStatus,
} from "../domain/status";
import {
  addReleaseTask,
  addSong,
  addStep,
  applySchedule,
  createRelease,
  deleteRelease,
  deleteStep,
  getRelease,
  getSong,
  getStep,
  listOriginals,
  originalSuggestions,
  listReleaseTasks,
  listReleases,
  listSongs,
  listSteps,
  moveStep,
  setReleaseStatus,
  stepsForSchedule,
  taskLabel,
  templateFrom,
  updateRelease,
  updateStep,
  type ReleaseInput,
  type ReleaseTaskInput,
  type StepInput,
} from "../db/production";
import type { Release, Song, SongOriginal, Step, TaskView } from "../db/types";
import { decisionsForRelease } from "../db/minutes";
import { DecisionList } from "../views/minutes";
import { listActiveUsers } from "../db/users";
import { listCommissionsFor } from "../db/commissions";
import type { CommissionView } from "../db/types";
import { COMMISSION_DUE_STATUSES, COMMISSION_STATUS_LABEL } from "../domain/status";
import { back, clip, dateOrNull, daysOrNull, fixedDate, idParam, intOrNull, notFound, readForm, render, type Ctx, type Form } from "./helpers";
import { Csrf, Due, Empty, Icon, PostButton, Status } from "../views/ui";
import { songName } from "../domain/song";
import { latestByCell } from "../domain/drive";
import { listDriveFiles, type DriveFile } from "../db/drive";
import { CellFile, DriveSection } from "../views/drive";

const app = new Hono<AppEnv>();

/** 作成フォームに出す工程の初期値(DESIGN.md 3.2)。日数は空欄 */
const DEFAULT_STEPS = ["作曲・編曲", "録音", "ミックス", "マスタリング"];

/* ---------- 入力の読み取り ---------- */

function readRelease(f: Form): { ok: true; value: ReleaseInput } | { ok: false; error: string } {
  const title = clip(f.get("title"), 100);
  if (!title) return { ok: false, error: "タイトルを入れてください。" };
  const rawEvent = f.get("event_date");
  const rawDeadline = f.get("submission_deadline");
  const event_date = dateOrNull(rawEvent);
  const submission_deadline = dateOrNull(rawDeadline);
  if ((rawEvent && !event_date) || (rawDeadline && !submission_deadline)) return { ok: false, error: "日付の形式が正しくありません。" };
  const rawBuffer = f.get("buffer_days");
  const buffer_days = rawBuffer === "" ? 0 : intOrNull(rawBuffer);
  if (buffer_days === null || buffer_days > 365) return { ok: false, error: "余裕の日数は 0〜365 の整数で入れてください。" };
  return {
    ok: true,
    value: { title, event_name: clip(f.get("event_name"), 100), event_date, submission_deadline, buffer_days, memo: clip(f.get("memo"), 2000) },
  };
}

function readStepRows(f: Form): StepInput[] | "invalid" {
  const names = f.all("step_name");
  const days = f.all("step_days");
  const dates = f.all("step_due");
  const out: StepInput[] = [];
  for (let i = 0; i < names.length; i++) {
    const name = clip(names[i] ?? "", 40);
    if (!name) continue;
    const d = daysOrNull(days[i] ?? "");
    const due = fixedDate(dates[i] ?? "");
    if (d === "invalid" || due === "invalid") return "invalid";
    out.push({ name, duration_days: d, due_date: due });
  }
  return out;
}

function readTaskRows(f: Form): ReleaseTaskInput[] | "invalid" {
  const titles = f.all("task_title");
  const days = f.all("task_days");
  const dates = f.all("task_due");
  const out: ReleaseTaskInput[] = [];
  for (let i = 0; i < titles.length; i++) {
    const title = clip(titles[i] ?? "", 60);
    if (!title) continue;
    const d = daysOrNull(days[i] ?? "");
    const due = fixedDate(dates[i] ?? "");
    if (d === "invalid" || due === "invalid") return "invalid";
    out.push({ title, days_before_deadline: d, due_date: due });
  }
  return out;
}

async function loadRelease(c: Ctx): Promise<Release | null> {
  const id = idParam(c);
  return id === null ? null : getRelease(c.env.DB, id);
}

/* ---------- 一覧 ---------- */

app.get("/releases", async (c) => {
  const today = todayJst();
  const list = await listReleases(c.env.DB, today);
  return render(
    c,
    "作品",
    <>
      <div class="page-head">
        <h1>作品</h1>
        <a class="btn btn-primary" href="/releases/new">
          <Icon name="plus" />
          作品を作る
        </a>
      </div>
      {list.length === 0 ? (
        <div class="card">
          <Empty text="まだ作品がありません。新譜を作品として登録すると、楽曲と工程を管理できます。" action={<a class="btn" href="/releases/new">作品を作る</a>} />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>作品</th>
                <th>ステータス</th>
                <th>イベント</th>
                <th>入稿締切</th>
                <th>進み具合</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const pct = r.task_count ? Math.round((r.done_count / r.task_count) * 100) : 0;
                return (
                  <tr>
                    <td>
                      <a href={`/releases/${r.id}`}>{r.title}</a>
                      <div class="small muted">{r.song_count}曲</div>
                    </td>
                    <td>
                      <span class="tag">{RELEASE_STATUS_LABEL[r.status]}</span>
                    </td>
                    <td class="sub">
                      {r.event_name}
                      {r.event_date ? <div class="small muted mono">{r.event_date}</div> : null}
                    </td>
                    <td>{r.submission_deadline ? <Due due={r.submission_deadline} today={today} done={r.status !== "planning" && r.status !== "production"} /> : <span class="muted">未定</span>}</td>
                    <td>
                      <div class="progress">
                        <div class="progress-bar" aria-hidden="true">
                          <span style={`width:${pct}%`} />
                        </div>
                        <span class="mono small">
                          {r.done_count}/{r.task_count}
                        </span>
                      </div>
                      {r.overdue_count > 0 ? <div class="small" style="color:var(--danger)">期限切れ {r.overdue_count}件</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>,
  );
});

/* ---------- 作成 ---------- */

function StepRows({ steps }: { steps: StepInput[] }) {
  const rows = [...steps, { name: "", duration_days: null, due_date: null }];
  return (
    <div class="repeat" id="step-rows">
      {rows.map((s) => (
        <div class="repeat-row dated">
          <input type="text" name="step_name" value={s.name} placeholder="工程の名前" aria-label="工程の名前" maxlength={40} />
          <input type="number" name="step_days" value={s.duration_days ?? ""} min="0" max="365" placeholder="日数" aria-label="日数" />
          <input type="date" name="step_due" value={s.due_date ?? ""} aria-label="締切日" title="締切日" />
        </div>
      ))}
      <div class="repeat-row dated" data-template hidden>
        <input type="text" name="step_name" placeholder="工程の名前" aria-label="工程の名前" maxlength={40} disabled />
        <input type="number" name="step_days" min="0" max="365" placeholder="日数" aria-label="日数" disabled />
        <input type="date" name="step_due" aria-label="締切日" title="締切日" disabled />
      </div>
    </div>
  );
}

function TaskRows({ tasks }: { tasks: ReleaseTaskInput[] }) {
  const rows = [...tasks, { title: "", days_before_deadline: null, due_date: null }];
  return (
    <div class="repeat" id="task-rows">
      {rows.map((t) => (
        <div class="repeat-row dated">
          <input type="text" name="task_title" value={t.title} placeholder="例: ジャケットイラスト" aria-label="作品タスクの名前" maxlength={60} />
          <input type="number" name="task_days" value={t.days_before_deadline ?? ""} min="0" max="365" placeholder="何日前" aria-label="入稿締切の何日前" />
          <input type="date" name="task_due" value={t.due_date ?? ""} aria-label="締切日" title="締切日" />
        </div>
      ))}
      <div class="repeat-row dated" data-template hidden>
        <input type="text" name="task_title" placeholder="例: ジャケットイラスト" aria-label="作品タスクの名前" maxlength={60} disabled />
        <input type="number" name="task_days" min="0" max="365" placeholder="何日前" aria-label="入稿締切の何日前" disabled />
        <input type="date" name="task_due" aria-label="締切日" title="締切日" disabled />
      </div>
    </div>
  );
}

function ReleaseFields({ r }: { r: Partial<ReleaseInput> }) {
  return (
    <>
      <label class="field">
        <span>
          タイトル<span class="req">必須</span>
        </span>
        <input type="text" name="title" value={r.title ?? ""} required maxlength={100} />
      </label>
      <div class="row">
        <label class="field">
          <span>頒布予定のイベント</span>
          <input type="text" name="event_name" value={r.event_name ?? ""} maxlength={100} placeholder="例: 例大祭" />
        </label>
        <label class="field">
          <span>イベントの日付</span>
          <input type="date" name="event_date" value={r.event_date ?? ""} />
        </label>
      </div>
      <div class="row">
        <label class="field">
          <span>入稿締切</span>
          <input type="date" name="submission_deadline" value={r.submission_deadline ?? ""} />
          <span class="hint">入れると、各工程の締切を逆算して提案します。</span>
        </label>
        <label class="field">
          <span>入稿締切の前に取る余裕(日)</span>
          <input type="number" name="buffer_days" value={String(r.buffer_days ?? 0)} min="0" max="365" />
          <span class="hint">最後の工程の締切を、入稿締切のこの日数前にします。</span>
        </label>
      </div>
      <label class="field">
        <span>メモ</span>
        <textarea name="memo">{r.memo ?? ""}</textarea>
      </label>
    </>
  );
}

app.get("/releases/new", async (c) => {
  const fromId = intOrNull(c.req.query("from"));
  const all = await listReleases(c.env.DB, todayJst());
  let steps: StepInput[] = DEFAULT_STEPS.map((name) => ({ name, duration_days: null, due_date: null }));
  let tasks: ReleaseTaskInput[] = [];
  const from = fromId !== null ? all.find((r) => r.id === fromId) : undefined;
  if (from) ({ steps, tasks } = await templateFrom(c.env.DB, from.id));
  return render(
    c,
    "作品を作る",
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a>
          </div>
          <h1>作品を作る</h1>
        </div>
      </div>
      {all.length > 0 ? (
        <form method="get" action="/releases/new" class="filters">
          <label class="field">
            <span>前の作品の工程と作品タスクをコピーする</span>
            <select name="from">
              <option value="">コピーしない</option>
              {all.map((r) => (
                <option value={String(r.id)} selected={r.id === fromId}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" class="btn">
            読み込む
          </button>
        </form>
      ) : null}
      <form method="post" action="/releases/new" class="form card card-body">
        <Csrf token={c.get("csrf")} />
        <ReleaseFields r={{}} />
        <div class="field">
          <span>工程(名前、日数、締切日)</span>
          <span class="hint">締切は、入稿締切から日数で逆算します。締切日を入れた工程は、逆算せずにその日を締切にし、その前の工程はその日から逆算します。日数も締切日も空欄でかまいません。</span>
          <StepRows steps={steps} />
          <div>
            <button type="button" class="btn btn-sm btn-ghost" data-add-row="step-rows">
              <Icon name="plus" />
              工程の行を追加する
            </button>
          </div>
        </div>
        <div class="field">
          <span>作品タスク(名前、入稿締切の何日前、締切日)</span>
          <span class="hint">ジャケットやブックレットなど、楽曲に属さない作業です。日数を入れると、入稿締切から逆算して締切を提案します。締切日を入れると、その日を締切にします。</span>
          <TaskRows tasks={tasks} />
          <div>
            <button type="button" class="btn btn-sm btn-ghost" data-add-row="task-rows">
              <Icon name="plus" />
              作品タスクの行を追加する
            </button>
          </div>
        </div>
        <div>
          <button type="submit" class="btn btn-primary">
            作品を作る
          </button>
        </div>
      </form>
    </>,
  );
});

app.post("/releases/new", async (c) => {
  const f = await readForm(c);
  const r = readRelease(f);
  if (!r.ok) return back(c, "/releases/new", "error", r.error);
  const steps = readStepRows(f);
  const tasks = readTaskRows(f);
  if (steps === "invalid" || tasks === "invalid") return back(c, "/releases/new", "error", "日数は 0〜365 の整数で、締切日は日付で入れてください。");
  const id = await createRelease(c.env.DB, c.get("user").id, { ...r.value, status: "planning" }, steps, tasks);
  return back(c, `/releases/${id}`, "ok", "作品を作りました。楽曲を追加すると、工程ごとのタスクができます。");
});

/* ---------- 詳細 ---------- */

function cellState(t: TaskView, today: string) {
  const s = dueState(t.due_date, today, t.status === "done");
  return `cell cell-${t.status}${s === "overdue" ? " cell-overdue" : ""}`;
}

function Matrix({
  songs,
  steps,
  tasks,
  originals,
  commissions,
  files,
  today,
}: {
  songs: Song[];
  steps: Step[];
  tasks: TaskView[];
  originals: SongOriginal[];
  commissions: CommissionView[];
  files: DriveFile[];
  today: string;
}) {
  const byKey = new Map(tasks.filter((t) => t.step_id !== null).map((t) => [`${t.song_id}:${t.step_id}`, t]));
  const latest = latestByCell(files);
  return (
    <div class="matrix-wrap">
      <table class="matrix">
        <thead>
          <tr>
            <th class="song">楽曲</th>
            {steps.map((s) => (
              <th>
                {s.name}
                <span class="muted">
                  {s.duration_days !== null ? `${s.duration_days}日` : "日数未定"}
                  {s.due_date ? ` / 締切 ${formatShort(s.due_date, today)}` : ""}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {songs.map((song) => {
            const orig = originals.filter((o) => o.song_id === song.id);
            // 合意から納品までの外注依頼の納期を、楽曲の欄に出す
            const dues = commissions.filter((cm) => cm.song_id === song.id && COMMISSION_DUE_STATUSES.includes(cm.status));
            return (
              <tr>
                <th class="song" scope="row">
                  <span class="no">{song.track_no !== null ? String(song.track_no).padStart(2, "0") : "--"}</span>
                  <a href={`/songs/${song.id}`} class={song.title ? undefined : "muted"}>{songName(song.title)}</a>
                  {orig.length > 0 ? (
                    <span class="orig">
                      原曲: {orig[0]!.original_title}
                      {orig.length > 1 ? ` ほか${orig.length - 1}曲` : ""}
                    </span>
                  ) : null}
                  {dues.map((cm) => (
                    <a class="ext" href={`/commissions/${cm.id}`}>
                      外注 {cm.title} <Due due={cm.due_date} today={today} done={false} rest={false} />
                    </a>
                  ))}
                </th>
                {steps.map((st) => {
                  const t = byKey.get(`${song.id}:${st.id}`);
                  if (!t) return <td />;
                  return (
                    <td class="cell-td">
                      <CellFile f={latest.get(`${song.id}:${st.id}`)} />
                      <a class={cellState(t, today)} href={`/tasks/${t.id}`} data-step={st.name}>
                        <Status status={t.status} />
                        <span class={t.assignee_name ? "who" : "who none"}>{t.assignee_name ?? "担当未定"}</span>
                        <Due due={t.due_date} today={today} done={t.status === "done"} />
                      </a>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

app.get("/releases/:id", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const db = c.env.DB;
  const today = todayJst();
  const [steps, songs, tasks, users, commissions, decisions, files] = await Promise.all([
    listSteps(db, r.id),
    listSongs(db, r.id),
    listReleaseTasks(db, r.id),
    listActiveUsers(db),
    listCommissionsFor(db, { releaseId: r.id }),
    decisionsForRelease(db, r.id),
    listDriveFiles(db, r.id),
  ]);
  const [originals, sugg] = await Promise.all([listOriginals(db, songs.map((s) => s.id)), originalSuggestions(db)]);
  // 作品タスクを先に、楽曲タスクをトラック順にそのあとへ並べる
  const releaseTasks = [...tasks.filter((t) => t.step_id === null && t.song_id === null), ...tasks.filter((t) => t.step_id === null && t.song_id !== null).sort((a, b) => (a.track_no ?? 999) - (b.track_no ?? 999) || a.id - b.id)];
  const done = tasks.filter((t) => t.status === "done").length;
  const csrf = c.get("csrf");
  const nextSongNo = Math.max(0, ...songs.map((s) => s.track_no ?? 0)) + 1;
  return render(
    c,
    r.title,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a>
          </div>
          <h1>{r.title}</h1>
          <div class="meta">
            <span class="tag">{RELEASE_STATUS_LABEL[r.status]}</span>{" "}
            {r.event_name || r.event_date ? `${r.event_name}${r.event_date ? `(${formatLong(r.event_date)})` : ""}` : "イベント未定"}
          </div>
        </div>
        <div class="actions">
          <a class="btn" href={`/releases/${r.id}/steps`}>
            工程を編集する
          </a>
          <a class="btn" href={`/releases/${r.id}/schedule`}>
            締切を見直す
          </a>
          <a class="btn" href={`/releases/${r.id}/edit`}>
            作品を編集する
          </a>
        </div>
      </div>

      <div class="grid-2">
        <div class="card card-body">
          <dl class="props">
            <dt>入稿締切</dt>
            <dd>
              {r.submission_deadline ? (
                <>
                  {formatLong(r.submission_deadline)} <Due due={r.submission_deadline} today={today} done={r.status !== "planning" && r.status !== "production"} />
                </>
              ) : (
                <span class="muted">未定。入れると各工程の締切を提案します</span>
              )}
            </dd>
            <dt>余裕</dt>
            <dd class="mono">{r.buffer_days}日</dd>
            {r.memo ? (
              <>
                <dt>メモ</dt>
                <dd style="white-space:pre-wrap">{r.memo}</dd>
              </>
            ) : null}
          </dl>
        </div>
        <div class="card card-body">
          <h2>進み具合</h2>
          <div class="progress" style="margin-top:12px">
            <div class="progress-bar" aria-hidden="true">
              <span style={`width:${tasks.length ? Math.round((done / tasks.length) * 100) : 0}%`} />
            </div>
            <span class="mono">
              {done}/{tasks.length}
            </span>
          </div>
          <p class="small muted" style="margin-top:8px">
            完了したタスクの数 / すべてのタスクの数
          </p>
        </div>
      </div>

      <section class="section">
        <h2>楽曲と工程</h2>
        {steps.length === 0 ? (
          <div class="card">
            <Empty text="工程がありません。工程を追加すると、楽曲ごとのタスクができます。" action={<a class="btn" href={`/releases/${r.id}/steps`}>工程を編集する</a>} />
          </div>
        ) : songs.length === 0 ? (
          <div class="card">
            <Empty text="まだ楽曲がありません。下のフォームから楽曲を追加してください。" />
          </div>
        ) : (
          <Matrix songs={songs} steps={steps} tasks={tasks} originals={originals} commissions={commissions} files={files} today={today} />
        )}
        <form method="post" action={`/releases/${r.id}/songs`} class="filters" style="margin-top:16px">
          <Csrf token={csrf} />
          <label class="field" style="max-width:96px">
            <span>トラック</span>
            <input type="number" name="track_no" min="1" max="99" value={String(nextSongNo)} />
          </label>
          <label class="field" style="flex:1;min-width:180px">
            <span>曲名(空欄でもよい)</span>
            <input type="text" name="title" maxlength={100} />
          </label>
          <label class="field" style="flex:1;min-width:180px">
            <span>原作の作品名</span>
            <input type="text" name="orig_work" list="orig-works" maxlength={100} />
          </label>
          <label class="field" style="flex:1;min-width:180px">
            <span>原曲名</span>
            <input type="text" name="orig_title" list="orig-titles" maxlength={100} />
          </label>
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
          <button type="submit" class="btn">
            <Icon name="plus" />
            楽曲を追加する
          </button>
        </form>
      </section>

      <DriveSection r={r} files={files} songs={songs} steps={steps} csrf={csrf} />

      <section class="section">
        <h2>作品タスクと楽曲タスク</h2>
        <div class="card">
          {releaseTasks.length === 0 ? (
            <Empty text="ジャケットやブックレットのような作品全体の作業と、工程にない楽曲ごとの作業をここに追加できます。" />
          ) : (
            <div class="list">
              {releaseTasks.map((t) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/tasks/${t.id}`}>
                      {t.title}
                    </a>
                    <div class="meta">
                      {t.song_id !== null ? `${t.song_title} ・` : ""}
                      {t.assignee_name ?? "担当未定"}
                    </div>
                  </div>
                  <Due due={t.due_date} today={today} done={t.status === "done"} />
                  <Status status={t.status} />
                </div>
              ))}
            </div>
          )}
        </div>
        <form method="post" action={`/releases/${r.id}/tasks`} class="filters" style="margin-top:16px">
          <Csrf token={csrf} />
          <label class="field" style="flex:1;min-width:200px">
            <span>タスクの名前</span>
            <input type="text" name="title" required maxlength={60} placeholder="例: ジャケットイラスト" />
          </label>
          {songs.length > 0 ? (
            <label class="field">
              <span>楽曲</span>
              <select name="song_id">
                <option value="">なし(作品全体)</option>
                {songs.map((s) => (
                  <option value={String(s.id)}>{songName(s.title)}</option>
                ))}
              </select>
            </label>
          ) : null}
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
          <a class="small" href={`/commissions/new?release=${r.id}`}>
            依頼を追加する
          </a>
        </div>
        <div class="card">
          {commissions.length === 0 ? (
            <Empty text="この作品に紐づく外注依頼はありません。" />
          ) : (
            <div class="list">
              {commissions.map((cm) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/commissions/${cm.id}`}>
                      {cm.title}
                    </a>
                    <div class="meta">
                      {cm.vendor_name}
                      {cm.song_title ? ` / ${cm.song_title}` : ""}
                    </div>
                  </div>
                  <Due due={cm.due_date} today={today} done={!COMMISSION_DUE_STATUSES.includes(cm.status)} />
                  <span class="tag">{COMMISSION_STATUS_LABEL[cm.status]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2>関連する決定事項</h2>
          <a class="small" href={`/decisions?release=${r.id}&history=1`}>
            変更前のものも見る
          </a>
        </div>
        <div class="card">
          <DecisionList list={decisions} releases={new Map([[r.id, r.title]])} empty="この作品に紐づく決定事項はありません。" />
        </div>
      </section>
    </>,
  );
});

app.post("/releases/:id/songs", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const f = await readForm(c);
  const title = clip(f.get("title"), 100);
  const work = clip(f.get("orig_work"), 100);
  const origTitle = clip(f.get("orig_title"), 100);
  if (work && !origTitle) return back(c, `/releases/${r.id}`, "error", "原曲は曲名を入れてください。作品名だけでは保存できません。");
  if (!title && !origTitle) return back(c, `/releases/${r.id}`, "error", "曲名か原曲名を入れてください。");
  const track = f.get("track_no");
  const track_no = track === "" ? null : intOrNull(track);
  if (track !== "" && (track_no === null || track_no > 99)) return back(c, `/releases/${r.id}`, "error", "トラック番号は 1〜99 で入れてください。");
  const originals = origTitle ? [{ original_work: work, original_title: origTitle }] : [];
  await addSong(c.env.DB, c.get("user").id, r, { title, track_no, memo: "" }, originals);
  return back(c, `/releases/${r.id}`, "ok", `楽曲「${songName(title)}」を追加しました。`);
});

app.post("/releases/:id/tasks", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const f = await readForm(c);
  const title = clip(f.get("title"), 60);
  if (!title) return back(c, `/releases/${r.id}`, "error", "タスクの名前を入れてください。");
  const d = daysOrNull(f.get("days_before_deadline"));
  if (d === "invalid") return back(c, `/releases/${r.id}`, "error", "日数は 0〜365 の整数で入れてください。");
  const due = fixedDate(f.get("due_date"));
  if (due === "invalid") return back(c, `/releases/${r.id}`, "error", "締切日の形式が正しくありません。");
  const assignee = intOrNull(f.get("assignee_id"));
  const users = await listActiveUsers(c.env.DB);
  const assignee_id = assignee !== null && users.some((u) => u.id === assignee) ? assignee : null;
  // 楽曲を選んだら、その楽曲の楽曲タスクにする。別の作品の楽曲や削除した楽曲は選べない
  const sid = intOrNull(f.get("song_id"));
  const song = sid === null ? null : await getSong(c.env.DB, sid);
  if (sid !== null && (!song || song.release_id !== r.id)) return back(c, `/releases/${r.id}`, "error", "楽曲はこの作品のものから選んでください。");
  await addReleaseTask(c.env.DB, c.get("user").id, r, { title, days_before_deadline: d, due_date: due, assignee_id }, song);
  return back(c, `/releases/${r.id}`, "ok", song ? `「${songName(song.title)}」にタスク「${title}」を追加しました。` : `作品タスク「${title}」を追加しました。`);
});

/* ---------- 編集・ステータス・削除 ---------- */

app.get("/releases/:id/edit", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const csrf = c.get("csrf");
  const next = RELEASE_STATUSES.filter((s) => canMoveRelease(r.status, s));
  return render(
    c,
    `${r.title}の編集`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a> / <a href={`/releases/${r.id}`}>{r.title}</a>
          </div>
          <h1>作品を編集する</h1>
        </div>
      </div>
      <form method="post" action={`/releases/${r.id}/edit`} class="form card card-body">
        <Csrf token={csrf} />
        <ReleaseFields r={r} />
        <div>
          <button type="submit" class="btn btn-primary">
            保存する
          </button>
        </div>
      </form>

      <section class="section">
        <h2>ステータス</h2>
        <p class="sub">
          今は「{RELEASE_STATUS_LABEL[r.status]}」です。先へは飛ばして進められ、戻すのは1つ前までです。
        </p>
        <form method="post" action={`/releases/${r.id}/status`} class="filters">
          <Csrf token={csrf} />
          <label class="field">
            <span>変更先</span>
            <select name="status">
              {next.map((s) => (
                <option value={s}>{RELEASE_STATUS_LABEL[s]}</option>
              ))}
            </select>
          </label>
          <button type="submit" class="btn">
            ステータスを変える
          </button>
        </form>
      </section>

      <section class="section">
        <h2>作品の削除</h2>
        <p class="sub">楽曲、工程、タスクも一緒に削除します。削除したデータは管理者が元に戻せます。</p>
        <PostButton action={`/releases/${r.id}/delete`} csrf={csrf} label="作品を削除する" kind="btn-danger" confirm={`「${r.title}」を削除します。よろしいですか。`} />
      </section>
    </>,
  );
});

app.post("/releases/:id/edit", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const f = await readForm(c);
  const input = readRelease(f);
  if (!input.ok) return back(c, `/releases/${r.id}/edit`, "error", input.error);
  const affects = await updateRelease(c.env.DB, c.get("user").id, r, input.value);
  if (affects) return back(c, `/releases/${r.id}/schedule`, "ok", "保存しました。入稿締切か余裕が変わったので、各タスクの締切を見直してください。");
  return back(c, `/releases/${r.id}`, "ok", "保存しました。");
});

app.post("/releases/:id/status", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const to = (await readForm(c)).get("status");
  if (!isReleaseStatus(to) || !canMoveRelease(r.status, to)) return back(c, `/releases/${r.id}/edit`, "error", "そのステータスには変更できません。");
  await setReleaseStatus(c.env.DB, c.get("user").id, r, to as ReleaseStatus);
  return back(c, `/releases/${r.id}`, "ok", `ステータスを「${RELEASE_STATUS_LABEL[to]}」にしました。`);
});

app.post("/releases/:id/delete", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  await deleteRelease(c.env.DB, c.get("user").id, r);
  return back(c, "/releases", "ok", `作品「${r.title}」を削除しました。`);
});

/* ---------- 工程の編集 ---------- */

app.get("/releases/:id/steps", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const steps = await listSteps(c.env.DB, r.id);
  const dates = suggestStepDates(r.submission_deadline, r.buffer_days, stepsForSchedule(steps));
  const csrf = c.get("csrf");
  const today = todayJst();
  const hint = (due: string | null, days: number | null) => {
    const h = startHint(due, days);
    return h ? <div class="small muted">着手の目安 {formatShort(h, today)}</div> : null;
  };
  return render(
    c,
    `${r.title}の工程`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a> / <a href={`/releases/${r.id}`}>{r.title}</a>
          </div>
          <h1>工程を編集する</h1>
          <div class="meta">日数はその工程にかける日数です。締切日を入れた工程は、逆算せずにその日を締切にします。日数、締切日、並び順を変えたら、締切を見直してください。</div>
        </div>
        <div class="actions">
          <a class="btn" href={`/releases/${r.id}/schedule`}>
            締切を見直す
          </a>
        </div>
      </div>
      <div class="table-wrap">
        <table class="stack">
          <thead>
            <tr>
              <th>工程</th>
              <th>日数</th>
              <th>締切日</th>
              <th>提案される締切</th>
              <th>並び順</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => {
              const formId = `step-${s.id}`;
              const due = dates.get(s.id) ?? null;
              return (
                <tr>
                  <td>
                    <form id={formId} method="post" action={`/releases/${r.id}/steps`}>
                      <Csrf token={csrf} />
                      <input type="hidden" name="op" value="update" />
                      <input type="hidden" name="step" value={String(s.id)} />
                    </form>
                    <input form={formId} type="text" name="name" value={s.name} required maxlength={40} aria-label="工程の名前" style="min-width:120px" />
                  </td>
                  <td style="width:96px">
                    <input form={formId} type="number" name="duration_days" value={s.duration_days ?? ""} min="0" max="365" aria-label="日数" style="min-width:64px" />
                  </td>
                  <td style="width:150px">
                    <input form={formId} type="date" name="due_date" value={s.due_date ?? ""} aria-label="締切日" />
                  </td>
                  <td>
                    {due ? <Due due={due} today={today} done={false} rest={false} /> : <span class="muted small">提案なし</span>}
                    {hint(due, s.duration_days)}
                  </td>
                  <td>
                    <div class="actions">
                      {i > 0 ? <PostButton action={`/releases/${r.id}/steps`} csrf={csrf} label="前へ" kind="btn-ghost" fields={{ op: "up", step: String(s.id) }} /> : null}
                      {i < steps.length - 1 ? <PostButton action={`/releases/${r.id}/steps`} csrf={csrf} label="後ろへ" kind="btn-ghost" fields={{ op: "down", step: String(s.id) }} /> : null}
                    </div>
                  </td>
                  <td>
                    <div class="actions">
                      <button form={formId} type="submit" class="btn btn-sm">
                        保存する
                      </button>
                      <PostButton
                        action={`/releases/${r.id}/steps`}
                        csrf={csrf}
                        label="削除する"
                        kind="btn-danger"
                        confirm={`工程「${s.name}」と、その工程のタスクを削除します。よろしいですか。`}
                        fields={{ op: "delete", step: String(s.id) }}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <form method="post" action={`/releases/${r.id}/steps`} class="filters" style="margin-top:16px">
        <Csrf token={csrf} />
        <input type="hidden" name="op" value="add" />
        <label class="field" style="flex:1;min-width:200px">
          <span>新しい工程</span>
          <input type="text" name="name" required maxlength={40} placeholder="例: ボーカル録り" />
        </label>
        <label class="field" style="max-width:120px">
          <span>日数</span>
          <input type="number" name="duration_days" min="0" max="365" />
        </label>
        <label class="field" style="max-width:180px">
          <span>締切日</span>
          <input type="date" name="due_date" />
        </label>
        <button type="submit" class="btn">
          <Icon name="plus" />
          最後に追加する
        </button>
      </form>
    </>,
  );
});

app.post("/releases/:id/steps", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const f = await readForm(c);
  const db = c.env.DB;
  const uid = c.get("user").id;
  const to = `/releases/${r.id}/steps`;
  const op = f.get("op");
  const reminder = "締切に関わる変更です。必要なら「締切を見直す」から反映してください。";
  if (op === "add") {
    const name = clip(f.get("name"), 40);
    const d = daysOrNull(f.get("duration_days"));
    const due = fixedDate(f.get("due_date"));
    if (!name || d === "invalid") return back(c, to, "error", "工程の名前と、0〜365 の日数を入れてください。");
    if (due === "invalid") return back(c, to, "error", "締切日の形式が正しくありません。");
    await addStep(db, uid, r, { name, duration_days: d, due_date: due });
    return back(c, to, "ok", `工程「${name}」を追加しました。${reminder}`);
  }
  const step = await getStep(db, intOrNull(f.get("step")) ?? -1);
  if (!step || step.release_id !== r.id) return back(c, to, "error", "工程が見つかりません。");
  if (op === "update") {
    const name = clip(f.get("name"), 40);
    const d = daysOrNull(f.get("duration_days"));
    const due = fixedDate(f.get("due_date"));
    if (!name || d === "invalid") return back(c, to, "error", "工程の名前と、0〜365 の日数を入れてください。");
    if (due === "invalid") return back(c, to, "error", "締切日の形式が正しくありません。");
    const affects = await updateStep(db, uid, r, step, { name, duration_days: d, due_date: due });
    return back(c, to, "ok", affects ? `保存しました。${reminder}` : "保存しました。");
  }
  if (op === "up" || op === "down") {
    await moveStep(db, uid, r, step, op);
    return back(c, to, "ok", `工程「${step.name}」を移動しました。${reminder}`);
  }
  if (op === "delete") {
    await deleteStep(db, uid, r, step);
    return back(c, to, "ok", `工程「${step.name}」を削除しました。`);
  }
  return back(c, to, "error", "操作が正しくありません。");
});

/* ---------- 締切の見直し ---------- */

const REASON_LABEL = { manual: "手で決めた締切", done: "完了", same: "変更なし", no_suggestion: "提案なし" } as const;

app.get("/releases/:id/schedule", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const db = c.env.DB;
  const [steps, tasks] = await Promise.all([listSteps(db, r.id), listReleaseTasks(db, r.id)]);
  const plan = planSchedule(r.submission_deadline, r.buffer_days, stepsForSchedule(steps), tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const today = todayJst();
  const applicable = plan.filter((p) => p.applicable).length;
  return render(
    c,
    `${r.title}の締切の見直し`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a> / <a href={`/releases/${r.id}`}>{r.title}</a>
          </div>
          <h1>締切を見直す</h1>
          <div class="meta">
            {r.submission_deadline
              ? `入稿締切 ${formatLong(r.submission_deadline)}、余裕 ${r.buffer_days}日から逆算した締切です。手で決めた締切と、完了したタスクは変えません。`
              : "入稿締切を入れると、各工程の締切を提案します。"}
          </div>
        </div>
      </div>
      {tasks.length === 0 ? (
        <div class="card">
          <Empty text="この作品にはまだタスクがありません。" />
        </div>
      ) : (
        <form method="post" action={`/releases/${r.id}/schedule`}>
          <Csrf token={c.get("csrf")} />
          <div class="table-wrap">
            <table class="stack">
              <thead>
                <tr>
                  <th>適用</th>
                  <th>タスク</th>
                  <th>今の締切</th>
                  <th>提案される締切</th>
                </tr>
              </thead>
              <tbody>
                {plan.map((p) => {
                  const t = byId.get(p.taskId)!;
                  return (
                    <tr>
                      <td>
                        {p.applicable ? (
                          <label class="checkbox">
                            <input type="checkbox" name="apply" value={String(t.id)} checked />
                            <span class="sr-only">適用する</span>
                          </label>
                        ) : (
                          <span class="small muted">{REASON_LABEL[p.reason!]}</span>
                        )}
                      </td>
                      <td>{taskLabel(t)}</td>
                      <td>{p.current ? <Due due={p.current} today={today} done={t.status === "done"} rest={false} /> : <span class="muted">なし</span>}</td>
                      <td>
                        {p.suggested ? <Due due={p.suggested} today={today} done={false} rest={false} /> : <span class="muted">なし</span>}
                        {p.applicable && p.suggested && diffDays(today, p.suggested) < 0 ? <div class="small" style="color:var(--danger)">提案日がすでに過ぎています</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div class="actions" style="margin-top:16px">
            <button type="submit" class="btn btn-primary" disabled={applicable === 0}>
              選んだタスクに適用する
            </button>
            <span class="small muted">変わるタスク {applicable}件</span>
          </div>
        </form>
      )}
    </>,
  );
});

app.post("/releases/:id/schedule", async (c) => {
  const r = await loadRelease(c);
  if (!r) return notFound(c);
  const db = c.env.DB;
  const f = await readForm(c);
  const chosen = new Set(f.all("apply").map((v) => intOrNull(v)).filter((v): v is number => v !== null));
  const [steps, tasks] = await Promise.all([listSteps(db, r.id), listReleaseTasks(db, r.id)]);
  // 画面を開いたあとに状況が変わっていても、ここで計算し直した提案だけを適用する
  const plan = planSchedule(r.submission_deadline, r.buffer_days, stepsForSchedule(steps), tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const updates = plan.filter((p) => p.applicable && chosen.has(p.taskId) && p.suggested).map((p) => ({ task: byId.get(p.taskId)!, due: p.suggested! }));
  const n = await applySchedule(db, c.get("user").id, r, updates);
  return back(c, `/releases/${r.id}`, "ok", n > 0 ? `${n}件のタスクの締切を変えました。` : "変えたタスクはありません。");
});

export default app;
