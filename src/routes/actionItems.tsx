// アクションアイテム(一覧・追加・詳細と編集・ステータス・タスクにする・削除)
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { todayJst } from "../domain/dates";
import { songName } from "../domain/song";
import { ACTION_MOVE_LABEL, ACTION_STATUS_LABEL, actionNext, canMoveAction, isActionStatus, type ActionStatus } from "../domain/minutes";
import {
  convertToTask,
  createActionItem,
  deleteActionItem,
  getActionItem,
  getDecision,
  getMeeting,
  listActionItems,
  releaseOptions,
  songOptions,
  setActionStatus,
  updateActionItem,
  type ActionFilter,
  type ActionItemView,
} from "../db/minutes";
import { getRelease, getSong } from "../db/production";
import { listActiveUsers } from "../db/users";
import { back, clip, dateOrNull, idParam, intOrNull, localPath, notFound, readForm, render, type Ctx } from "./helpers";
import { Csrf, Due, Icon, PostButton } from "../views/ui";
import { ActionList, ActionState } from "../views/minutes";

const app = new Hono<AppEnv>();

async function loadItem(c: Ctx): Promise<ActionItemView | null> {
  const id = idParam(c);
  return id === null ? null : getActionItem(c.env.DB, id);
}

/** 担当者は利用中のメンバーから選ぶ。編集のときは、いまの担当者が利用を止めていてもそのまま残せる */
async function readAssignee(c: Ctx, raw: string, keep: number | null): Promise<{ ok: true; id: number | null } | { ok: false }> {
  const id = intOrNull(raw);
  if (id === null) return { ok: true, id: null };
  if (id === keep) return { ok: true, id };
  const users = await listActiveUsers(c.env.DB);
  return users.some((u) => u.id === id) ? { ok: true, id } : { ok: false };
}

/* ---------- 一覧 ---------- */

const STATUS_FILTERS: { value: ActionFilter["status"]; label: string }[] = [
  { value: "open", label: "未完了" },
  { value: "done", label: "完了" },
  { value: "cancelled", label: "取り消し" },
  { value: "all", label: "すべて" },
];

app.get("/action-items", async (c) => {
  const me = c.get("user");
  const who = c.req.query("who") === "all" ? "all" : "me";
  const rawStatus = c.req.query("status") ?? "open";
  const status: ActionFilter["status"] = rawStatus === "all" || isActionStatus(rawStatus) ? (rawStatus as ActionFilter["status"]) : "open";
  const list = await listActionItems(c.env.DB, { assigneeId: who === "me" ? me.id : null, status });
  const here = `/action-items?who=${who}&status=${status}`;
  return render(
    c,
    "アクションアイテム",
    <>
      <div class="page-head">
        <div>
          <h1>アクションアイテム</h1>
          <div class="meta">会議や決定事項から出た、やることです。作品の作業にするなら、タスクにできます。</div>
        </div>
      </div>
      <form method="get" action="/action-items" class="filters" data-autosubmit>
        <label class="field">
          <span>担当者</span>
          <select name="who">
            <option value="me" selected={who === "me"}>
              自分
            </option>
            <option value="all" selected={who === "all"}>
              全員
            </option>
          </select>
        </label>
        <label class="field">
          <span>状態</span>
          <select name="status">
            {STATUS_FILTERS.map((s) => (
              <option value={s.value} selected={status === s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" class="btn">
          絞り込む
        </button>
      </form>
      <div class="card">
        <ActionList list={list} today={todayJst()} csrf={c.get("csrf")} back={here} empty="条件に合うアクションアイテムはありません。" />
      </div>
    </>,
  );
});

/* ---------- 追加 ---------- */

app.post("/action-items", async (c) => {
  const db = c.env.DB;
  const f = await readForm(c);
  const to = localPath(f.get("back"), "/action-items");
  const content = clip(f.get("content"), 200);
  if (!content) return back(c, to, "error", "やることを入れてください。");
  const a = await readAssignee(c, f.get("assignee_id"), null);
  if (!a.ok) return back(c, to, "error", "担当者は利用中のメンバーから選んでください。");
  // 会議と決定事項は、削除していないものだけを紐づける
  const meetingId = intOrNull(f.get("meeting_id"));
  const decisionId = intOrNull(f.get("decision_id"));
  const meeting = meetingId === null ? null : await getMeeting(db, meetingId);
  const decision = decisionId === null ? null : await getDecision(db, decisionId);
  await createActionItem(db, c.get("user").id, {
    content,
    assignee_id: a.id,
    due_date: dateOrNull(f.get("due_date")),
    meeting_id: meeting ? meeting.id : decision?.meeting_id ?? null,
    decision_id: decision ? decision.id : null,
  });
  return back(c, to, "ok", "アクションアイテムを追加しました。");
});

/* ---------- 詳細と編集 ---------- */

app.get("/action-items/:id", async (c) => {
  const a = await loadItem(c);
  if (!a) return notFound(c);
  const db = c.env.DB;
  const csrf = c.get("csrf");
  const today = todayJst();
  const converted = a.task_id !== null;
  const [users, releases, songs] = await Promise.all([
    listActiveUsers(db),
    converted ? Promise.resolve([]) : releaseOptions(db),
    converted ? Promise.resolve([]) : songOptions(db),
  ]);
  const done = converted ? a.task_status === "done" : a.status !== "open";
  const here = `/action-items/${a.id}`;
  // いまの担当者が利用を止めていても、選択肢に残す
  const options = users.map((u) => ({ id: u.id, name: u.circle_name || u.display_name }));
  if (a.assignee_id !== null && !options.some((u) => u.id === a.assignee_id)) options.push({ id: a.assignee_id, name: a.assignee_name ?? "利用停止中のメンバー" });
  return render(
    c,
    a.content,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/action-items">アクションアイテム</a>
          </div>
          <h1>{a.content}</h1>
          <div class="meta">
            <ActionState a={a} /> <Due due={a.due_date} today={today} done={done} />
          </div>
        </div>
        {actionNext(a.status, converted).length > 0 ? (
          <div class="actions">
            {actionNext(a.status, converted).map((to) => (
              <PostButton action={`${here}/status`} csrf={csrf} label={ACTION_MOVE_LABEL[`${a.status}>${to}`] ?? to} fields={{ status: to, back: here }} />
            ))}
          </div>
        ) : null}
      </div>
      <div class="card card-body">
        <dl class="props">
          <dt>担当者</dt>
          <dd>{a.assignee_name ?? <span class="muted">未定</span>}</dd>
          <dt>元になった会議・決定事項</dt>
          <dd>
            {a.meeting_id && a.meeting_title ? <a href={`/meetings/${a.meeting_id}`}>会議「{a.meeting_title}」</a> : null}
            {a.meeting_id && a.meeting_title && a.decision_id && a.decision_content ? "、" : null}
            {a.decision_id && a.decision_content ? <a href={`/decisions/${a.decision_id}`}>決定事項「{a.decision_content}」</a> : null}
            {!(a.meeting_id && a.meeting_title) && !(a.decision_id && a.decision_content) ? <span class="muted">なし</span> : null}
          </dd>
          {converted ? (
            <>
              <dt>タスク</dt>
              <dd>
                <a href={`/tasks/${a.task_id}`}>タスクを開く</a>
                {a.task_release_title ? `(${a.task_release_title})` : ""}
              </dd>
            </>
          ) : null}
        </dl>
      </div>

      {converted ? (
        <p class="notice">タスクにしたので、内容と状態はタスクの画面で変えます。完了はタスクの完了に合わせて決まります。</p>
      ) : (
        <>
          <section class="section">
            <h2>編集</h2>
            <form method="post" action={here} class="form card card-body">
              <Csrf token={csrf} />
              <label class="field">
                <span>
                  やること<span class="req">必須</span>
                </span>
                <input type="text" name="content" value={a.content} required maxlength={200} />
              </label>
              <div class="row">
                <label class="field">
                  <span>担当者</span>
                  <select name="assignee_id">
                    <option value="">未定</option>
                    {options.map((u) => (
                      <option value={String(u.id)} selected={u.id === a.assignee_id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label class="field">
                  <span>期限</span>
                  <input type="date" name="due_date" value={a.due_date ?? ""} />
                </label>
              </div>
              <div>
                <button type="submit" class="btn btn-primary">
                  保存する
                </button>
              </div>
            </form>
          </section>
          {a.status === "open" ? (
            <section class="section">
              <h2>タスクにする</h2>
              {releases.length === 0 ? (
                <p class="sub">作品がまだないので、タスクにできません。</p>
              ) : (
                <form method="post" action={`${here}/to-task`} class="filters">
                  <Csrf token={csrf} />
                  <label class="field" style="flex:1;min-width:200px">
                    <span>作品と楽曲</span>
                    <select name="target" required>
                      {releases.map((r) => (
                        <optgroup label={r.title}>
                          <option value={`r:${r.id}`}>{r.title}(作品全体)</option>
                          {songs
                            .filter((s) => s.release_id === r.id)
                            .map((s) => (
                              <option value={`s:${s.id}`}>{s.name}</option>
                            ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  <button type="submit" class="btn">
                    <Icon name="plus" />
                    タスクにする
                  </button>
                </form>
              )}
              <p class="sub small">内容・担当者・期限を引き継いで、作品タスクか、選んだ楽曲の楽曲タスクを作ります。期限は手で決めた締切として入ります。</p>
            </section>
          ) : null}
        </>
      )}

      <section class="section">
        <h2>アクションアイテムの削除</h2>
        <p class="sub">{converted ? "作ったタスクは削除しません。" : ""}削除したデータは管理者が元に戻せます。</p>
        <PostButton action={`${here}/delete`} csrf={csrf} label="削除する" kind="btn-danger" confirm={`「${a.content}」を削除します。よろしいですか。`} />
      </section>
    </>,
  );
});

app.post("/action-items/:id", async (c) => {
  const a = await loadItem(c);
  if (!a) return notFound(c);
  const here = `/action-items/${a.id}`;
  if (a.task_id !== null) return back(c, here, "error", "タスクにしたものは、タスクの画面で変えてください。");
  const f = await readForm(c);
  const content = clip(f.get("content"), 200);
  if (!content) return back(c, here, "error", "やることを入れてください。");
  const as = await readAssignee(c, f.get("assignee_id"), a.assignee_id);
  if (!as.ok) return back(c, here, "error", "担当者は利用中のメンバーから選んでください。");
  await updateActionItem(c.env.DB, c.get("user").id, a, { content, assignee_id: as.id, due_date: dateOrNull(f.get("due_date")) });
  return back(c, here, "ok", "保存しました。");
});

app.post("/action-items/:id/status", async (c) => {
  const a = await loadItem(c);
  if (!a) return notFound(c);
  const f = await readForm(c);
  const to = localPath(f.get("back"), `/action-items/${a.id}`);
  const raw = f.get("status");
  if (!isActionStatus(raw)) return back(c, to, "error", "状態の指定が正しくありません。");
  const next: ActionStatus = raw;
  if (!canMoveAction(a.status, next, a.task_id !== null)) {
    return back(c, to, "error", a.task_id !== null ? "タスクにしたものは、タスクの画面で完了にしてください。" : "この状態には変えられません。");
  }
  await setActionStatus(c.env.DB, c.get("user").id, a, next, `アクションアイテム「${a.content}」を${ACTION_STATUS_LABEL[next]}にした`);
  return back(c, to, "ok", `「${a.content}」を${ACTION_STATUS_LABEL[next]}にしました。`);
});

app.post("/action-items/:id/to-task", async (c) => {
  const a = await loadItem(c);
  if (!a) return notFound(c);
  const db = c.env.DB;
  const here = `/action-items/${a.id}`;
  if (a.task_id !== null) return back(c, here, "error", "すでにタスクにしています。");
  if (a.status !== "open") return back(c, here, "error", "未完了のものだけをタスクにできます。");
  // 値は「r:作品の ID」か「s:楽曲の ID」
  const m = /^([rs]):(\d+)$/.exec((await readForm(c)).get("target"));
  const song = m?.[1] === "s" ? await getSong(db, Number(m[2])) : null;
  const rid = m?.[1] === "r" ? Number(m[2]) : (song?.release_id ?? null);
  const r = rid === null ? null : await getRelease(db, rid);
  if (!r) return back(c, here, "error", "作品か楽曲を選んでください。");
  const tid = await convertToTask(db, c.get("user").id, a, r, song);
  return back(c, `/tasks/${tid}`, "ok", song ? `「${songName(song.title)}」の楽曲タスクにしました。` : `「${r.title}」の作品タスクにしました。`);
});

app.post("/action-items/:id/delete", async (c) => {
  const a = await loadItem(c);
  if (!a) return notFound(c);
  await deleteActionItem(c.env.DB, c.get("user").id, a);
  const to = a.decision_id ? `/decisions/${a.decision_id}` : a.meeting_id ? `/meetings/${a.meeting_id}` : "/action-items";
  return back(c, to, "ok", `「${a.content}」を削除しました。`);
});

export default app;
