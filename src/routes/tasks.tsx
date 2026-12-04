// タスク(一覧・詳細・更新・ステータス・締切を自動に戻す・作品タスクの削除)
import { Hono } from "hono";
import type { Child } from "hono/jsx";
import type { AppEnv } from "../env";
import { addDays, formatLong, todayJst } from "../domain/dates";
import { startHint, suggestionFor } from "../domain/schedule";
import { TASK_ACTION_LABEL, TASK_STATUSES, TASK_STATUS_LABEL, canMoveTask, isTaskStatus, nextTaskStatuses, type TaskStatus } from "../domain/status";
import {
  deleteTask,
  getRelease,
  getTaskView,
  listReleases,
  listSteps,
  listTasks,
  setTaskStatus,
  stepsForSchedule,
  taskLabel,
  updateTask,
  type TaskFilter,
} from "../db/production";
import { listAuditFor } from "../db/audit";
import { listCommissionDues } from "../db/commissions";
import { COMMISSION_STATUS_LABEL } from "../domain/status";
import type { TaskView } from "../db/types";
import { listActiveUsers } from "../db/users";
import { back, clip, dateOrNull, idParam, intOrNull, notFound, readForm, render, urlOrEmpty, type Ctx } from "./helpers";
import { Csrf, Due, Empty, PostButton, Status } from "../views/ui";

const app = new Hono<AppEnv>();

async function loadTask(c: Ctx): Promise<TaskView | null> {
  const id = idParam(c);
  return id === null ? null : getTaskView(c.env.DB, id);
}

/* ---------- 一覧 ---------- */

app.get("/tasks", async (c) => {
  const q = c.req.query();
  const me = c.get("user");
  const today = todayJst();
  // 初期表示は「自分」の未完了
  const a = q.assignee ?? "me";
  const assignee: TaskFilter["assignee"] = a === "all" ? "all" : a === "none" ? "none" : a === "me" ? me.id : (intOrNull(a) ?? me.id);
  const s = q.status ?? "open";
  const status: TaskFilter["status"] = s === "all" || s === "open" || isTaskStatus(s) ? s : "open";
  const d = q.due ?? "all";
  const due: TaskFilter["due"] = d === "overdue" || d === "soon" ? d : "all";
  const releaseId = intOrNull(q.release);
  const db = c.env.DB;
  // 外注依頼の納期は「完了以外」と「すべて」のときだけ並べる。担当者は窓口のメンバーとして扱う
  const withCommissions = status === "open" || status === "all";
  const [tasks, users, releases, dues] = await Promise.all([
    listTasks(db, { assignee, releaseId, status, due, today, soonUntil: addDays(today, 7) }),
    listActiveUsers(db),
    listReleases(db, today),
    withCommissions ? listCommissionDues(db, { ownerId: assignee, releaseId, due, today, soonUntil: addDays(today, 7) }) : Promise.resolve([]),
  ]);
  type Row = { due: string | null; key: number; node: Child };
  const rows: Row[] = [
    ...tasks.map((t, i) => ({
      due: t.due_date,
      key: i,
      node: (
        <div class="list-item">
          <div class="grow">
            <a class="title" href={`/tasks/${t.id}`}>
              {taskLabel(t)}
            </a>
            <div class="meta">
              {t.release_title}
              {assignee !== me.id ? ` / ${t.assignee_name ?? "担当未定"}` : ""}
            </div>
          </div>
          <Due due={t.due_date} today={today} done={t.status === "done"} />
          <Status status={t.status} />
        </div>
      ),
    })),
    ...dues.map((cm, i) => ({
      due: cm.due_date,
      key: tasks.length + i,
      node: (
        <div class="list-item">
          <div class="grow">
            <a class="title" href={`/commissions/${cm.id}`}>
              <span class="tag">外注</span> {cm.title}
            </a>
            <div class="meta">
              {cm.vendor_name}
              {cm.release_title ? ` / ${cm.release_title}` : ""}
              {assignee !== me.id ? ` / 窓口 ${cm.owner_name ?? "未定"}` : ""}
            </div>
          </div>
          <Due due={cm.due_date} today={today} done={false} />
          <span class="small sub">{COMMISSION_STATUS_LABEL[cm.status]}</span>
        </div>
      ),
    })),
  ];
  // 締切の早い順。締切のないものは後ろ
  rows.sort((a, b) => (a.due === b.due ? a.key - b.key : a.due === null ? 1 : b.due === null ? -1 : a.due < b.due ? -1 : 1));
  return render(
    c,
    "タスク",
    <>
      <div class="page-head">
        <h1>タスク</h1>
      </div>
      <form method="get" action="/tasks" class="filters" data-autosubmit>
        <label class="field">
          <span>担当者</span>
          <select name="assignee">
            <option value="me" selected={assignee === me.id}>
              自分
            </option>
            <option value="all" selected={assignee === "all"}>
              全員
            </option>
            <option value="none" selected={assignee === "none"}>
              未定
            </option>
            {users
              .filter((u) => u.id !== me.id)
              .map((u) => (
                <option value={String(u.id)} selected={assignee === u.id}>
                  {u.circle_name || u.display_name}
                </option>
              ))}
          </select>
        </label>
        <label class="field">
          <span>作品</span>
          <select name="release">
            <option value="">すべて</option>
            {releases.map((r) => (
              <option value={String(r.id)} selected={r.id === releaseId}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>ステータス</span>
          <select name="status">
            <option value="open" selected={status === "open"}>
              完了以外
            </option>
            {TASK_STATUSES.map((st) => (
              <option value={st} selected={status === st}>
                {TASK_STATUS_LABEL[st]}
              </option>
            ))}
            <option value="all" selected={status === "all"}>
              すべて
            </option>
          </select>
        </label>
        <label class="field">
          <span>期限</span>
          <select name="due">
            <option value="all" selected={due === "all"}>
              すべて
            </option>
            <option value="overdue" selected={due === "overdue"}>
              期限切れ
            </option>
            <option value="soon" selected={due === "soon"}>
              7日以内
            </option>
          </select>
        </label>
        <noscript>
          <button type="submit" class="btn">
            絞り込む
          </button>
        </noscript>
      </form>
      <div class="card">
        {rows.length === 0 ? (
          <Empty text="条件に合うタスクはありません。" />
        ) : (
          <div class="list">{rows.map((r) => r.node)}</div>
        )}
      </div>
      {tasks.length >= 500 ? <p class="small muted">先頭の500件だけを表示しています。条件で絞り込んでください。</p> : null}
    </>,
  );
});

/* ---------- 詳細 ---------- */

const ACTION_LABEL: Record<string, string> = { create: "作成", update: "変更", delete: "削除", restore: "復元", status: "ステータス" };

function formatAt(iso: string) {
  // 履歴の日時は日本時間で出す
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

app.get("/tasks/:id", async (c) => {
  const t = await loadTask(c);
  if (!t) return notFound(c);
  const db = c.env.DB;
  const [r, users, history, steps] = await Promise.all([getRelease(db, t.release_id), listActiveUsers(db), listAuditFor(db, "task", t.id), listSteps(db, t.release_id)]);
  if (!r) return notFound(c);
  const today = todayJst();
  const csrf = c.get("csrf");
  const isReleaseTask = t.song_id === null;
  const suggested = suggestionFor(t, r.submission_deadline, r.buffer_days, stepsForSchedule(steps));
  const hint = startHint(t.due_date, t.step_duration);
  // 利用を止めた人が担当のままでも、選択肢から消えないようにする
  const assignees = t.assignee_id !== null && !users.some((u) => u.id === t.assignee_id) ? [{ id: t.assignee_id, label: t.assignee_name ?? "" }] : [];
  return render(
    c,
    taskLabel(t),
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/releases">作品</a> / <a href={`/releases/${r.id}`}>{r.title}</a>
            {t.song_id !== null ? (
              <>
                {" "}
                / <a href={`/songs/${t.song_id}`}>{t.song_title}</a>
              </>
            ) : null}
          </div>
          <h1>{isReleaseTask ? t.title : t.step_name}</h1>
          <div class="meta">
            <Status status={t.status} /> <Due due={t.due_date} today={today} done={t.status === "done"} />
          </div>
        </div>
      </div>

      <section class="section" style="margin-top:0">
        <h2>ステータスを変える</h2>
        <div class="actions">
          {nextTaskStatuses(t.status).map((to) => (
            <PostButton action={`/tasks/${t.id}/status`} csrf={csrf} label={TASK_ACTION_LABEL[`${t.status}>${to}`] ?? TASK_STATUS_LABEL[to]} kind={to === "done" ? "btn-primary" : ""} fields={{ status: to }} />
          ))}
        </div>
      </section>

      <form method="post" action={`/tasks/${t.id}`} class="form card card-body section">
        <Csrf token={csrf} />
        {isReleaseTask ? (
          <label class="field">
            <span>
              作品タスクの名前<span class="req">必須</span>
            </span>
            <input type="text" name="title" value={t.title} required maxlength={60} />
          </label>
        ) : null}
        <label class="field">
          <span>担当者</span>
          <select name="assignee_id">
            <option value="">未定</option>
            {users.map((u) => (
              <option value={String(u.id)} selected={u.id === t.assignee_id}>
                {u.circle_name || u.display_name}
              </option>
            ))}
            {assignees.map((u) => (
              <option value={String(u.id)} selected>
                {u.label}(利用停止)
              </option>
            ))}
          </select>
        </label>
        <div class="row">
          <label class="field">
            <span>締切</span>
            <input type="date" name="due_date" value={t.due_date ?? ""} />
            <span class="hint">
              {t.due_date_manual === 1
                ? "手で決めた締切です。締切の見直しでは変わりません。"
                : "入稿締切から逆算した締切です。ここで変えると、手で決めた締切になります。"}
              {hint ? ` 着手の目安は ${formatLong(hint)} です。` : ""}
            </span>
          </label>
          {isReleaseTask ? (
            <label class="field">
              <span>入稿締切の何日前</span>
              <input type="number" name="days_before_deadline" min="0" max="365" value={t.days_before_deadline !== null ? String(t.days_before_deadline) : ""} />
              <span class="hint">締切の提案と、次の作品へのコピーに使います。</span>
            </label>
          ) : null}
        </div>
        <label class="field">
          <span>参考 URL</span>
          <input type="url" name="ref_url" value={t.ref_url} maxlength={500} placeholder="https://" />
        </label>
        <label class="field">
          <span>メモ</span>
          <textarea name="memo">{t.memo}</textarea>
        </label>
        <div>
          <button type="submit" class="btn btn-primary">
            保存する
          </button>
        </div>
      </form>
      {t.ref_url ? (
        <p class="small">
          <a href={t.ref_url} rel="noopener noreferrer" target="_blank">
            参考 URL を開く
          </a>
        </p>
      ) : null}

      {t.due_date_manual === 1 ? (
        <section class="section">
          <h2>締切を自動に戻す</h2>
          <p class="sub">{suggested ? `入稿締切から逆算した ${formatLong(suggested)} にします。` : "今は提案できる締切がないので、締切は空になります。"}</p>
          <PostButton action={`/tasks/${t.id}/auto-due`} csrf={csrf} label="自動に戻す" />
        </section>
      ) : null}

      <section class="section">
        <h2>履歴</h2>
        {history.length === 0 ? (
          <p class="sub">まだ履歴はありません。</p>
        ) : (
          <ul class="history">
            {history.map((h) => (
              <li>
                <span class="mono small muted">{formatAt(h.at)}</span> {h.user_name ?? "自動"} {ACTION_LABEL[h.action] ?? h.action}: {h.summary}
              </li>
            ))}
          </ul>
        )}
      </section>

      {isReleaseTask ? (
        <section class="section">
          <h2>作品タスクの削除</h2>
          <PostButton action={`/tasks/${t.id}/delete`} csrf={csrf} label="削除する" kind="btn-danger" confirm={`作品タスク「${t.title}」を削除します。よろしいですか。`} />
        </section>
      ) : null}
    </>,
  );
});

app.post("/tasks/:id", async (c) => {
  const t = await loadTask(c);
  if (!t) return notFound(c);
  const db = c.env.DB;
  const to = `/tasks/${t.id}`;
  const f = await readForm(c);
  const isReleaseTask = t.song_id === null;
  const title = isReleaseTask ? clip(f.get("title"), 60) : t.title;
  if (isReleaseTask && !title) return back(c, to, "error", "作品タスクの名前を入れてください。");
  const rawDue = f.get("due_date");
  const due_date = dateOrNull(rawDue);
  if (rawDue && !due_date) return back(c, to, "error", "締切の日付の形式が正しくありません。");
  let days_before_deadline = t.days_before_deadline;
  if (isReleaseTask) {
    const raw = f.get("days_before_deadline");
    const n = raw === "" ? null : intOrNull(raw);
    if (raw !== "" && (n === null || n > 365)) return back(c, to, "error", "日数は 0〜365 の整数で入れてください。");
    days_before_deadline = n;
  }
  const a = intOrNull(f.get("assignee_id"));
  const users = await listActiveUsers(db);
  // 担当者に選べるのは利用中の人。もとの担当者(利用を止めた人)はそのまま残せる
  const assignee_id = a === null ? null : users.some((u) => u.id === a) || a === t.assignee_id ? a : t.assignee_id;
  const rawUrl = f.get("ref_url");
  const ref_url = urlOrEmpty(clip(rawUrl, 500));
  if (rawUrl && !ref_url) return back(c, to, "error", "参考 URL は http か https で始まる URL を入れてください。");
  // 締切を手で変えたら「手で決めた締切」にする
  const due_date_manual = due_date !== t.due_date ? 1 : t.due_date_manual;
  await updateTask(db, c.get("user").id, t, { title, assignee_id, due_date, due_date_manual, days_before_deadline, memo: clip(f.get("memo"), 4000), ref_url });
  return back(c, to, "ok", "保存しました。");
});

app.post("/tasks/:id/status", async (c) => {
  const t = await loadTask(c);
  if (!t) return notFound(c);
  const s = (await readForm(c)).get("status");
  if (!isTaskStatus(s) || !canMoveTask(t.status, s)) return back(c, `/tasks/${t.id}`, "error", "そのステータスには変更できません。");
  await setTaskStatus(c.env.DB, c.get("user").id, t, s as TaskStatus);
  return back(c, `/tasks/${t.id}`, "ok", `ステータスを「${TASK_STATUS_LABEL[s]}」にしました。`);
});

app.post("/tasks/:id/auto-due", async (c) => {
  const t = await loadTask(c);
  if (!t) return notFound(c);
  const db = c.env.DB;
  const [r, steps] = await Promise.all([getRelease(db, t.release_id), listSteps(db, t.release_id)]);
  if (!r) return notFound(c);
  const due = suggestionFor(t, r.submission_deadline, r.buffer_days, stepsForSchedule(steps));
  await updateTask(db, c.get("user").id, t, {
    title: t.title,
    assignee_id: t.assignee_id,
    due_date: due,
    due_date_manual: 0,
    days_before_deadline: t.days_before_deadline,
    memo: t.memo,
    ref_url: t.ref_url,
  });
  return back(c, `/tasks/${t.id}`, "ok", due ? `締切を ${formatLong(due)} に戻しました。` : "締切を自動に戻しました。今は提案できる締切がありません。");
});

app.post("/tasks/:id/delete", async (c) => {
  const t = await loadTask(c);
  if (!t) return notFound(c);
  // 楽曲 × 工程のタスクは、工程か楽曲を消して消す
  if (t.song_id !== null) return back(c, `/tasks/${t.id}`, "error", "楽曲と工程のタスクは削除できません。工程か楽曲を削除してください。");
  await deleteTask(c.env.DB, c.get("user").id, t);
  return back(c, `/releases/${t.release_id}`, "ok", `作品タスク「${t.title}」を削除しました。`);
});

export default app;
