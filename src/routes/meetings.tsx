// 会議と議事録(一覧・作成・詳細・編集・削除)
import { Hono } from "hono";
import type { AppEnv, User } from "../env";
import { formatLong, todayJst } from "../domain/dates";
import {
  createMeeting,
  deleteMeeting,
  getAttendees,
  getMeeting,
  listActionItems,
  listMeetings,
  releaseOptions,
  searchDecisions,
  updateMeeting,
  type Meeting,
  type MeetingInput,
} from "../db/minutes";
import { listActiveUsers, listUsers } from "../db/users";
import { back, clip, dateOrNull, idParam, intOrNull, notFound, readForm, render, type Ctx, type Form } from "./helpers";
import { Csrf, Empty, Icon, PostButton } from "../views/ui";
import { Markdown } from "../views/markdown";
import { ActionAddForm, ActionList, DecisionList } from "../views/minutes";

const app = new Hono<AppEnv>();

const nameOfUser = (u: Pick<User, "circle_name" | "display_name">) => u.circle_name || u.display_name;

async function loadMeeting(c: Ctx): Promise<Meeting | null> {
  const id = idParam(c);
  return id === null ? null : getMeeting(c.env.DB, id);
}

/** 参加者は利用中のメンバーから選ぶ。編集のときは、利用を止めた人がすでに入っていても外さない */
function readMeeting(f: Form, allowed: Set<number>): { ok: true; m: MeetingInput; attendees: number[] } | { ok: false; error: string } {
  const title = clip(f.get("title"), 100);
  if (!title) return { ok: false, error: "題名を入れてください。" };
  const held_on = dateOrNull(f.get("held_on"));
  if (!held_on) return { ok: false, error: "日付を入れてください。" };
  const attendees = [...new Set(f.all("attendee").map((v) => intOrNull(v)).filter((v): v is number => v !== null && allowed.has(v)))];
  return {
    ok: true,
    m: { title, held_on, agenda: clip(f.get("agenda"), 2000), body_md: clip(f.get("body_md"), 50000), guests: clip(f.get("guests"), 200) },
    attendees,
  };
}

function MeetingForm({ action, csrf, m, users, attendees, submit }: { action: string; csrf: string; m: Partial<Meeting>; users: User[]; attendees: number[]; submit: string }) {
  return (
    <form method="post" action={action} class="form card card-body">
      <Csrf token={csrf} />
      <div class="row">
        <label class="field">
          <span>
            日付<span class="req">必須</span>
          </span>
          <input type="date" name="held_on" value={m.held_on ?? todayJst()} required />
        </label>
        <label class="field">
          <span>
            題名<span class="req">必須</span>
          </span>
          <input type="text" name="title" value={m.title ?? ""} required maxlength={100} placeholder="例: 例大祭に向けた定例" />
        </label>
      </div>
      <fieldset class="field">
        <legend>参加者</legend>
        <div class="checks">
          {users.map((u) => (
            <label class="check">
              <input type="checkbox" name="attendee" value={String(u.id)} checked={attendees.includes(u.id)} />
              {nameOfUser(u)}
            </label>
          ))}
        </div>
      </fieldset>
      <label class="field">
        <span>メンバー以外の参加者</span>
        <input type="text" name="guests" value={m.guests ?? ""} maxlength={200} />
      </label>
      <label class="field">
        <span>議題</span>
        <textarea name="agenda" rows={3}>
          {m.agenda ?? ""}
        </textarea>
      </label>
      <label class="field">
        <span>議事録</span>
        <textarea name="body_md" rows={16} class="mono-area">
          {m.body_md ?? ""}
        </textarea>
        <span class="hint">Markdown で書けます。決まったことは、保存したあとに「決定事項を追加する」から別に登録すると、検索で探せます。</span>
      </label>
      <div>
        <button type="submit" class="btn btn-primary">
          {submit}
        </button>
      </div>
    </form>
  );
}

/* ---------- 一覧 ---------- */

app.get("/meetings", async (c) => {
  const q = clip((c.req.query("q") ?? "").trim(), 100);
  const list = await listMeetings(c.env.DB, q);
  return render(
    c,
    "会議",
    <>
      <div class="page-head">
        <div>
          <h1>会議</h1>
          <div class="meta">会議ごとの議事録です。決まったことは決定事項として別に残します。</div>
        </div>
        <a class="btn btn-primary" href="/meetings/new">
          <Icon name="plus" />
          会議を追加する
        </a>
      </div>
      <form method="get" action="/meetings" class="filters">
        <label class="field" style="flex:1;min-width:200px">
          <span>キーワード</span>
          <input type="search" name="q" value={q} maxlength={100} />
        </label>
        <button type="submit" class="btn">
          絞り込む
        </button>
      </form>
      <div class="card">
        {list.length === 0 ? (
          <Empty text={q ? "条件に合う会議はありません。" : "まだ会議がありません。"} />
        ) : (
          <div class="list">
            {list.map((m) => (
              <div class="list-item">
                <div class="grow">
                  <a class="title" href={`/meetings/${m.id}`}>
                    {m.title}
                  </a>
                  <div class="meta mono">{formatLong(m.held_on)}</div>
                </div>
                <span class="sub small">決定事項 {m.decision_count}件</span>
                <span class="sub small">アクションアイテム {m.action_count}件</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>,
  );
});

/* ---------- 作成 ---------- */

app.get("/meetings/new", async (c) => {
  const users = await listActiveUsers(c.env.DB);
  return render(
    c,
    "会議を追加する",
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/meetings">会議</a>
          </div>
          <h1>会議を追加する</h1>
        </div>
      </div>
      <MeetingForm action="/meetings/new" csrf={c.get("csrf")} m={{}} users={users} attendees={[c.get("user").id]} submit="追加する" />
    </>,
  );
});

app.post("/meetings/new", async (c) => {
  const db = c.env.DB;
  const users = await listActiveUsers(db);
  const r = readMeeting(await readForm(c), new Set(users.map((u) => u.id)));
  if (!r.ok) return back(c, "/meetings/new", "error", r.error);
  const id = await createMeeting(db, c.get("user").id, r.m, r.attendees);
  return back(c, `/meetings/${id}`, "ok", `会議「${r.m.title}」を追加しました。`);
});

/* ---------- 詳細 ---------- */

app.get("/meetings/:id", async (c) => {
  const m = await loadMeeting(c);
  if (!m) return notFound(c);
  const db = c.env.DB;
  const today = todayJst();
  const csrf = c.get("csrf");
  const [attendees, decisions, actions, releases, users] = await Promise.all([
    getAttendees(db, m.id),
    searchDecisions(db, { q: "", tag: "", releaseId: null, from: null, to: null, history: true, meetingId: m.id }),
    listActionItems(db, { assigneeId: null, status: "all", meetingId: m.id }),
    releaseOptions(db),
    listActiveUsers(db),
  ]);
  const names = new Map(releases.map((r) => [r.id, r.title]));
  return render(
    c,
    m.title,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/meetings">会議</a>
          </div>
          <h1>{m.title}</h1>
          <div class="meta mono">{formatLong(m.held_on)}</div>
        </div>
        <div class="actions">
          <a class="btn" href={`/meetings/${m.id}/edit`}>
            会議を編集する
          </a>
        </div>
      </div>
      <div class="card card-body">
        <dl class="props">
          <dt>参加者</dt>
          <dd>
            {attendees.length === 0 && !m.guests ? <span class="muted">未登録</span> : null}
            {attendees.map((a) => a.name).join("、")}
            {m.guests ? `${attendees.length > 0 ? "、" : ""}${m.guests}` : ""}
          </dd>
          {m.agenda ? (
            <>
              <dt>議題</dt>
              <dd style="white-space:pre-wrap">{m.agenda}</dd>
            </>
          ) : null}
        </dl>
      </div>
      <section class="section">
        <h2>議事録</h2>
        <div class="card card-body">{m.body_md ? <Markdown src={m.body_md} /> : <p class="sub">議事録はまだありません。「会議を編集する」から書けます。</p>}</div>
      </section>
      <section class="section">
        <div class="section-head">
          <h2>この会議の決定事項</h2>
          <a class="btn btn-sm" href={`/decisions/new?meeting=${m.id}`}>
            <Icon name="plus" />
            決定事項を追加する
          </a>
        </div>
        <div class="card">
          <DecisionList list={decisions} releases={names} empty="この会議で登録した決定事項はありません。" />
        </div>
      </section>
      <section class="section">
        <h2>アクションアイテム</h2>
        <div class="card">
          <ActionList list={actions} today={today} csrf={csrf} back={`/meetings/${m.id}`} empty="この会議のアクションアイテムはありません。" source={false} />
        </div>
        <ActionAddForm csrf={csrf} users={users} meetingId={m.id} decisionId={null} back={`/meetings/${m.id}`} />
      </section>
    </>,
  );
});

/* ---------- 編集・削除 ---------- */

app.get("/meetings/:id/edit", async (c) => {
  const m = await loadMeeting(c);
  if (!m) return notFound(c);
  const db = c.env.DB;
  const [active, all, attendees] = await Promise.all([listActiveUsers(db), listUsers(db), getAttendees(db, m.id)]);
  const ids = attendees.map((a) => a.id);
  // 利用を止めた人が参加者に入っていれば、選択肢に残す
  const users = [...active, ...all.filter((u) => ids.includes(u.id) && !active.some((a) => a.id === u.id))];
  const csrf = c.get("csrf");
  return render(
    c,
    `${m.title}の編集`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/meetings">会議</a> / <a href={`/meetings/${m.id}`}>{m.title}</a>
          </div>
          <h1>会議を編集する</h1>
        </div>
      </div>
      <MeetingForm action={`/meetings/${m.id}/edit`} csrf={csrf} m={m} users={users} attendees={ids} submit="保存する" />
      <section class="section">
        <h2>会議の削除</h2>
        <p class="sub">この会議の決定事項とアクションアイテムは削除せずに残します。削除したデータは管理者が元に戻せます。</p>
        <PostButton action={`/meetings/${m.id}/delete`} csrf={csrf} label="会議を削除する" kind="btn-danger" confirm={`「${m.title}」を削除します。よろしいですか。`} />
      </section>
    </>,
  );
});

app.post("/meetings/:id/edit", async (c) => {
  const m = await loadMeeting(c);
  if (!m) return notFound(c);
  const db = c.env.DB;
  const [active, old] = await Promise.all([listActiveUsers(db), getAttendees(db, m.id)]);
  const allowed = new Set([...active.map((u) => u.id), ...old.map((a) => a.id)]);
  const r = readMeeting(await readForm(c), allowed);
  if (!r.ok) return back(c, `/meetings/${m.id}/edit`, "error", r.error);
  await updateMeeting(db, c.get("user").id, m, r.m, r.attendees);
  return back(c, `/meetings/${m.id}`, "ok", "保存しました。");
});

app.post("/meetings/:id/delete", async (c) => {
  const m = await loadMeeting(c);
  if (!m) return notFound(c);
  await deleteMeeting(c.env.DB, c.get("user").id, m);
  return back(c, "/meetings", "ok", `会議「${m.title}」を削除しました。`);
});

export default app;
