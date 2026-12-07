// 決定事項(検索・作成・詳細・編集・変更と撤回・削除)
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { formatLong, todayJst } from "../domain/dates";
import { DECISION_KIND_LABEL, canDeleteDecision, canSupersede, parseTags } from "../domain/minutes";
import {
  createDecision,
  decisionHistory,
  deleteDecision,
  getDecision,
  listActionItems,
  listMeetingOptions,
  listTags,
  releaseOptions,
  searchDecisions,
  supersedeDecision,
  updateDecisionMeta,
  type DecisionInput,
  type DecisionView,
} from "../db/minutes";
import { listActiveUsers } from "../db/users";
import { back, clip, dateOrNull, idParam, intOrNull, localPath, notFound, readForm, render, type Ctx, type Form } from "./helpers";
import { Csrf, Icon, PostButton } from "../views/ui";
import { Markdown } from "../views/markdown";
import { ActionAddForm, ActionList, DecisionList, DecisionStatusTag } from "../views/minutes";

const app = new Hono<AppEnv>();

type Opts = { releases: { id: number; title: string }[]; meetings: { id: number; held_on: string; title: string }[] };

async function loadOpts(db: D1Database): Promise<Opts> {
  const [releases, meetings] = await Promise.all([releaseOptions(db), listMeetingOptions(db)]);
  return { releases, meetings };
}

async function loadDecision(c: Ctx): Promise<DecisionView | null> {
  const id = idParam(c);
  return id === null ? null : getDecision(c.env.DB, id);
}

const releaseIdsOf = (d: Pick<DecisionView, "release_ids">) => (d.release_ids ? d.release_ids.split(",").map(Number) : []);

/** 作品のチェックボックスを読む。ない作品は捨てる */
function readReleases(f: Form, opts: Opts): number[] {
  const ids = new Set(opts.releases.map((r) => r.id));
  return [...new Set(f.all("release_id").map((v) => intOrNull(v)).filter((v): v is number => v !== null && ids.has(v)))];
}

function readDecision(f: Form, opts: Opts): { ok: true; d: DecisionInput } | { ok: false; error: string } {
  const content = clip(f.get("content"), 200);
  if (!content) return { ok: false, error: "決定の内容を入れてください。" };
  const decided_on = dateOrNull(f.get("decided_on"));
  if (!decided_on) return { ok: false, error: "決定日を入れてください。" };
  const mid = intOrNull(f.get("meeting_id"));
  const meeting_id = mid !== null && opts.meetings.some((m) => m.id === mid) ? mid : null;
  return {
    ok: true,
    d: { content, decided_on, meeting_id, detail_md: clip(f.get("detail_md"), 10000), tags: parseTags(f.get("tags")), release_ids: readReleases(f, opts) },
  };
}

function ReleaseChecks({ releases, selected }: { releases: Opts["releases"]; selected: number[] }) {
  if (releases.length === 0) return <span class="muted small">作品はまだありません。</span>;
  return (
    <div class="checks">
      {releases.map((r) => (
        <label class="check">
          <input type="checkbox" name="release_id" value={String(r.id)} checked={selected.includes(r.id)} />
          {r.title}
        </label>
      ))}
    </div>
  );
}

function MetaFields({ opts, tags, releaseIds, detail, allTags }: { opts: Opts; tags: string; releaseIds: number[]; detail: string; allTags: string[] }) {
  return (
    <>
      <fieldset class="field">
        <legend>関連する作品</legend>
        <ReleaseChecks releases={opts.releases} selected={releaseIds} />
      </fieldset>
      <label class="field">
        <span>タグ</span>
        <input type="text" name="tags" value={tags} maxlength={200} placeholder="例: 価格、告知" list="tag-list" />
        <span class="hint">カンマか読点で区切ります。1つの決定事項に10個まで付けられます。</span>
        <datalist id="tag-list">
          {allTags.map((t) => (
            <option value={t} />
          ))}
        </datalist>
      </label>
      <label class="field">
        <span>補足</span>
        <textarea name="detail_md" rows={6}>
          {detail}
        </textarea>
        <span class="hint">Markdown で書けます。決めた理由や条件を残しておくと、あとで探しやすくなります。</span>
      </label>
    </>
  );
}

function MeetingSelect({ opts, selected }: { opts: Opts; selected: number | null }) {
  return (
    <label class="field">
      <span>元になった会議</span>
      <select name="meeting_id">
        <option value="">なし(Discord などで決めた)</option>
        {opts.meetings.map((m) => (
          <option value={String(m.id)} selected={m.id === selected}>
            {m.held_on} {m.title}
          </option>
        ))}
      </select>
    </label>
  );
}

/* ---------- 検索 ---------- */

app.get("/decisions", async (c) => {
  const q = c.req.query();
  const db = c.env.DB;
  const keyword = clip((q.q ?? "").trim(), 100);
  const tag = clip((q.tag ?? "").trim(), 20);
  const releaseId = intOrNull(q.release);
  const from = dateOrNull(q.from ?? "");
  const to = dateOrNull(q.to ?? "");
  const history = q.history === "1";
  const [list, tags, opts] = await Promise.all([searchDecisions(db, { q: keyword, tag, releaseId, from, to, history }), listTags(db), loadOpts(db)]);
  const names = new Map(opts.releases.map((r) => [r.id, r.title]));
  const filtered = keyword || tag || releaseId !== null || from || to;
  return render(
    c,
    "決定事項",
    <>
      <div class="page-head">
        <div>
          <h1>決定事項</h1>
          <div class="meta">会議や Discord で決めたことの記録です。変更や撤回をしても、前の決定は履歴に残ります。</div>
        </div>
        <a class="btn btn-primary" href="/decisions/new">
          <Icon name="plus" />
          決定事項を追加する
        </a>
      </div>
      <form method="get" action="/decisions" class="filters">
        <label class="field" style="flex:1;min-width:180px">
          <span>キーワード</span>
          <input type="search" name="q" value={keyword} maxlength={100} />
        </label>
        <label class="field">
          <span>タグ</span>
          <select name="tag">
            <option value="">すべて</option>
            {tags.map((t) => (
              <option value={t} selected={t === tag}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>作品</span>
          <select name="release">
            <option value="">すべて</option>
            {opts.releases.map((r) => (
              <option value={String(r.id)} selected={r.id === releaseId}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>決定日(から)</span>
          <input type="date" name="from" value={from ?? ""} />
        </label>
        <label class="field">
          <span>決定日(まで)</span>
          <input type="date" name="to" value={to ?? ""} />
        </label>
        <label class="check filter-check">
          <input type="checkbox" name="history" value="1" checked={history} />
          履歴も含める
        </label>
        <button type="submit" class="btn">
          絞り込む
        </button>
      </form>
      <p class="sub">{history ? "変更済みと撤回済みの決定事項も出しています。" : "いま有効な決定事項だけを出しています。"}</p>
      <div class="card">
        <DecisionList list={list} releases={names} empty={filtered ? "条件に合う決定事項はありません。" : "まだ決定事項がありません。"} />
      </div>
    </>,
  );
});

/* ---------- 作成 ---------- */

app.get("/decisions/new", async (c) => {
  const db = c.env.DB;
  const [opts, allTags] = await Promise.all([loadOpts(db), listTags(db)]);
  const mid = intOrNull(c.req.query("meeting"));
  const meeting = mid !== null && opts.meetings.some((m) => m.id === mid) ? mid : null;
  const heldOn = opts.meetings.find((m) => m.id === meeting)?.held_on;
  return render(
    c,
    "決定事項を追加する",
    <>
      <div class="page-head">
        <div>
          <div class="crumb">{meeting ? <a href={`/meetings/${meeting}`}>会議</a> : <a href="/decisions">決定事項</a>}</div>
          <h1>決定事項を追加する</h1>
        </div>
      </div>
      <form method="post" action="/decisions/new" class="form card card-body">
        <Csrf token={c.get("csrf")} />
        <label class="field">
          <span>
            決定の内容<span class="req">必須</span>
          </span>
          <input type="text" name="content" required maxlength={200} placeholder="例: 新譜の頒布価格は1,000円にする" />
          <span class="hint">1〜2文で、決めたことだけを書きます。</span>
        </label>
        <div class="row">
          <label class="field">
            <span>
              決定日<span class="req">必須</span>
            </span>
            <input type="date" name="decided_on" value={heldOn ?? todayJst()} required />
          </label>
          <MeetingSelect opts={opts} selected={meeting} />
        </div>
        <MetaFields opts={opts} tags="" releaseIds={[]} detail="" allTags={allTags} />
        <div>
          <button type="submit" class="btn btn-primary">
            追加する
          </button>
        </div>
      </form>
    </>,
  );
});

app.post("/decisions/new", async (c) => {
  const db = c.env.DB;
  const r = readDecision(await readForm(c), await loadOpts(db));
  if (!r.ok) return back(c, "/decisions/new", "error", r.error);
  const id = await createDecision(db, c.get("user").id, r.d);
  return back(c, `/decisions/${id}`, "ok", "決定事項を追加しました。");
});

/* ---------- 詳細 ---------- */

app.get("/decisions/:id", async (c) => {
  const d = await loadDecision(c);
  if (!d) return notFound(c);
  const db = c.env.DB;
  const today = todayJst();
  const [history, opts, actions] = await Promise.all([decisionHistory(db, d), loadOpts(db), listActionItems(db, { assigneeId: null, status: "all", decisionId: d.id })]);
  const names = new Map(opts.releases.map((r) => [r.id, r.title]));
  const csrf = c.get("csrf");
  const editable = canSupersede(d.kind, d.successor_kind);
  const latest = history.at(-1);
  return render(
    c,
    d.content,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/decisions">決定事項</a>
          </div>
          <h1>{d.content}</h1>
          <div class="meta">
            <DecisionStatusTag status={d.status} /> <span class="mono">{formatLong(d.decided_on)}</span> ・{DECISION_KIND_LABEL[d.kind]}
          </div>
        </div>
        <div class="actions">
          {editable ? (
            <>
              <a class="btn" href={`/decisions/${d.id}/supersede?kind=change`}>
                変更する
              </a>
              <a class="btn" href={`/decisions/${d.id}/supersede?kind=revoke`}>
                撤回する
              </a>
            </>
          ) : null}
          <a class="btn" href={`/decisions/${d.id}/edit`}>
            タグと補足を編集する
          </a>
        </div>
      </div>
      {d.status !== "active" && latest && latest.id !== d.id ? (
        <p class="notice">
          この決定事項は{d.status === "revoked" && d.kind === "revoke" ? "撤回の記録です" : `${d.status === "changed" ? "変更" : "撤回"}されています`}。最新の決定事項は
          <a href={`/decisions/${latest.id}`}>「{latest.content}」</a>です。
        </p>
      ) : null}
      <div class="card card-body">
        <dl class="props">
          <dt>元になった会議</dt>
          <dd>{d.meeting_id && d.meeting_title ? <a href={`/meetings/${d.meeting_id}`}>{d.meeting_held_on} {d.meeting_title}</a> : <span class="muted">なし</span>}</dd>
          <dt>関連する作品</dt>
          <dd>
            {d.release_ids ? (
              releaseIdsOf(d)
                .filter((id) => names.has(id))
                .map((id, i) => (
                  <>
                    {i > 0 ? "、" : ""}
                    <a href={`/releases/${id}`}>{names.get(id)}</a>
                  </>
                ))
            ) : (
              <span class="muted">なし</span>
            )}
          </dd>
          <dt>タグ</dt>
          <dd>
            {d.tags ? (
              <span class="tags">
                {d.tags.split(",").map((t) => (
                  <a class="tag tag-link" href={`/decisions?tag=${encodeURIComponent(t)}`}>
                    {t}
                  </a>
                ))}
              </span>
            ) : (
              <span class="muted">なし</span>
            )}
          </dd>
        </dl>
      </div>
      {d.detail_md ? (
        <section class="section">
          <h2>補足</h2>
          <div class="card card-body">
            <Markdown src={d.detail_md} />
          </div>
        </section>
      ) : null}
      <section class="section">
        <h2>履歴</h2>
        {history.length === 1 ? (
          <p class="sub">まだ変更も撤回もされていません。</p>
        ) : (
          <ol class="timeline">
            {history.map((h) => (
              <li class={h.id === d.id ? "current" : undefined}>
                <span class="mono small muted">{h.decided_on}</span> <span class="tag">{DECISION_KIND_LABEL[h.kind]}</span>{" "}
                {h.id === d.id ? <strong>{h.content}</strong> : <a href={`/decisions/${h.id}`}>{h.content}</a>} <DecisionStatusTag status={h.status} />
              </li>
            ))}
          </ol>
        )}
      </section>
      <section class="section">
        <div class="section-head">
          <h2>アクションアイテム</h2>
        </div>
        <div class="card">
          <ActionList list={actions} today={today} csrf={csrf} back={`/decisions/${d.id}`} empty="この決定事項から出たアクションアイテムはありません。" source={false} />
        </div>
        <ActionAddForm csrf={csrf} users={await listActiveUsers(db)} decisionId={d.id} meetingId={d.meeting_id} back={`/decisions/${d.id}`} />
      </section>
      <section class="section">
        <h2>決定事項の削除</h2>
        {canDeleteDecision(d.successor_kind) ? (
          <>
            <p class="sub">
              間違えて登録したときに使います。決定を取りやめるときは、削除せずに「撤回する」を使ってください。
              {d.supersedes_id ? "削除すると、この決定事項が置き換えた前の決定事項が、ふたたび有効になります。" : ""}
            </p>
            <PostButton
              action={`/decisions/${d.id}/delete`}
              csrf={csrf}
              label="決定事項を削除する"
              kind="btn-danger"
              confirm={d.supersedes_id ? `「${d.content}」を削除します。前の決定事項がふたたび有効になります。よろしいですか。` : `「${d.content}」を削除します。よろしいですか。`}
            />
          </>
        ) : (
          <p class="sub">変更か撤回された決定事項は削除できません。先に新しい方を削除してください。</p>
        )}
      </section>
    </>,
  );
});

/* ---------- タグ・作品・補足の編集 ---------- */

app.get("/decisions/:id/edit", async (c) => {
  const d = await loadDecision(c);
  if (!d) return notFound(c);
  const db = c.env.DB;
  const [opts, allTags] = await Promise.all([loadOpts(db), listTags(db)]);
  return render(
    c,
    "決定事項の編集",
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/decisions">決定事項</a> / <a href={`/decisions/${d.id}`}>{d.content}</a>
          </div>
          <h1>タグと補足を編集する</h1>
          <div class="meta">決定の内容と決定日は、ここでは直せません。決めたことが変わったら「変更する」か「撤回する」を使ってください。</div>
        </div>
      </div>
      <form method="post" action={`/decisions/${d.id}/edit`} class="form card card-body">
        <Csrf token={c.get("csrf")} />
        <MetaFields opts={opts} tags={d.tags.split(",").filter(Boolean).join("、")} releaseIds={releaseIdsOf(d)} detail={d.detail_md} allTags={allTags} />
        <div>
          <button type="submit" class="btn btn-primary">
            保存する
          </button>
        </div>
      </form>
    </>,
  );
});

app.post("/decisions/:id/edit", async (c) => {
  const d = await loadDecision(c);
  if (!d) return notFound(c);
  const db = c.env.DB;
  const f = await readForm(c);
  const opts = await loadOpts(db);
  await updateDecisionMeta(db, c.get("user").id, d, { detail_md: clip(f.get("detail_md"), 10000), tags: parseTags(f.get("tags")), release_ids: readReleases(f, opts) });
  return back(c, `/decisions/${d.id}`, "ok", "保存しました。");
});

/* ---------- 変更・撤回 ---------- */

function kindOf(v: string | undefined): "change" | "revoke" {
  return v === "revoke" ? "revoke" : "change";
}

app.get("/decisions/:id/supersede", async (c) => {
  const d = await loadDecision(c);
  if (!d) return notFound(c);
  const kind = kindOf(c.req.query("kind"));
  if (!canSupersede(d.kind, d.successor_kind)) return back(c, `/decisions/${d.id}`, "error", "この決定事項はすでに変更か撤回されています。");
  const db = c.env.DB;
  const [opts, allTags] = await Promise.all([loadOpts(db), listTags(db)]);
  const label = DECISION_KIND_LABEL[kind];
  return render(
    c,
    `決定事項を${label}する`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/decisions">決定事項</a> / <a href={`/decisions/${d.id}`}>{d.content}</a>
          </div>
          <h1>決定事項を{label}する</h1>
          <div class="meta">
            {kind === "change"
              ? "新しい決定事項として登録し、今の決定事項は「変更済み」として履歴に残します。"
              : "撤回の記録を登録し、今の決定事項は「撤回済み」として履歴に残します。"}
          </div>
        </div>
      </div>
      <div class="card card-body">
        <dl class="props">
          <dt>今の決定</dt>
          <dd>{d.content}</dd>
          <dt>決定日</dt>
          <dd class="mono">{formatLong(d.decided_on)}</dd>
        </dl>
      </div>
      <form method="post" action={`/decisions/${d.id}/supersede`} class="form card card-body section">
        <Csrf token={c.get("csrf")} />
        <input type="hidden" name="kind" value={kind} />
        <label class="field">
          <span>
            {kind === "change" ? "新しい決定の内容" : "撤回の内容"}
            <span class="req">必須</span>
          </span>
          <input
            type="text"
            name="content"
            required
            maxlength={200}
            value={kind === "change" ? d.content : `「${d.content.length > 60 ? `${d.content.slice(0, 60)}…` : d.content}」を取りやめる`}
          />
        </label>
        <div class="row">
          <label class="field">
            <span>
              決定日<span class="req">必須</span>
            </span>
            <input type="date" name="decided_on" value={todayJst()} required />
          </label>
          <MeetingSelect opts={opts} selected={null} />
        </div>
        <MetaFields opts={opts} tags={d.tags.split(",").filter(Boolean).join("、")} releaseIds={releaseIdsOf(d)} detail="" allTags={allTags} />
        <div>
          <button type="submit" class={`btn ${kind === "revoke" ? "btn-danger" : "btn-primary"}`}>
            {label}する
          </button>
        </div>
      </form>
    </>,
  );
});

app.post("/decisions/:id/supersede", async (c) => {
  const d = await loadDecision(c);
  if (!d) return notFound(c);
  const db = c.env.DB;
  const f = await readForm(c);
  const kind = kindOf(f.get("kind"));
  const r = readDecision(f, await loadOpts(db));
  if (!r.ok) return back(c, `/decisions/${d.id}/supersede?kind=${kind}`, "error", r.error);
  const res = await supersedeDecision(db, c.get("user").id, d, kind, r.d);
  if (!res.ok) return back(c, `/decisions/${d.id}`, "error", res.reason);
  return back(c, `/decisions/${res.id}`, "ok", `決定事項を${DECISION_KIND_LABEL[kind]}しました。`);
});

/* ---------- 削除 ---------- */

app.post("/decisions/:id/delete", async (c) => {
  const d = await loadDecision(c);
  if (!d) return notFound(c);
  const res = await deleteDecision(c.env.DB, c.get("user").id, d);
  if (!res.ok) return back(c, `/decisions/${d.id}`, "error", res.reason);
  const to = d.supersedes_id ? `/decisions/${d.supersedes_id}` : d.meeting_id ? `/meetings/${d.meeting_id}` : "/decisions";
  return back(c, localPath(to, "/decisions"), "ok", d.supersedes_id ? "決定事項を削除しました。前の決定事項がふたたび有効になりました。" : "決定事項を削除しました。");
});

export default app;
