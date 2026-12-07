// 管理者の画面(メンバー、ツール一覧、操作ログ、削除したデータ)
import { Hono } from "hono";
import type { AppEnv, User } from "../env";
import { nameOf } from "../env";
import { isDate } from "../domain/dates";
import { checkMemberChange, effectiveRole, parseAdminIds, type MemberChange } from "../domain/perm";
import { getUser, importMembers, listUsers, setDisabled, setRole } from "../db/users";
import { importCandidates, leavers } from "../domain/discord";
import { fetchGuild } from "../services/discord";
import { createTool, deleteTool, getTool, listTools, updateTool, type ToolInput } from "../db/tools";
import { listAudit } from "../db/audit";
import { TRASH_LABEL, TRASH_TYPES, getTrash, listTrash, restore, type TrashType } from "../db/trash";
import { adminOnly, back, clip, idParam, intOrNull, notFound, readForm, render, urlOrEmpty, type Ctx, type Form } from "./helpers";
import { Csrf, Empty, PostButton } from "../views/ui";

const app = new Hono<AppEnv>();

// /admin 以下はすべて管理者だけ。画面だけでなくルートで断る
app.use("/admin/*", adminOnly);

function formatAt(iso: string | null) {
  if (!iso) return "";
  return new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

/* ---------- メンバー ---------- */

app.get("/admin/members", async (c) => {
  const users = await listUsers(c.env.DB);
  const adminIds = parseAdminIds(c.env.ADMIN_DISCORD_IDS);
  const me = c.get("user");
  const csrf = c.get("csrf");
  return render(
    c,
    "メンバー",
    <>
      <div class="page-head">
        <div>
          <h1>メンバー</h1>
          <div class="meta">PhosSSO でログインした人は、メンバーとして自動で登録されます。まだログインしていない人は、Discord のサーバーから取り込めます。</div>
        </div>
        <div class="actions">
          <a class="btn" href="/admin/members/import">
            Discord から取り込む
          </a>
        </div>
      </div>
      <div class="table-wrap">
        <table class="stack">
          <thead>
            <tr>
              <th>名前</th>
              <th>役割</th>
              <th>最後のログイン</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const role = effectiveRole(u, adminIds);
              const fixed = adminIds.includes(u.discord_id);
              const self = u.id === me.id;
              return (
                <tr>
                  <td>
                    {nameOf(u)}
                    {self ? <span class="small muted"> 自分</span> : null}
                    <div class="small muted mono">{u.username || u.discord_id}</div>
                  </td>
                  <td>
                    <span class="tag">{role === "admin" ? "管理者" : "メンバー"}</span>
                    {fixed ? <div class="small muted">初期の管理者</div> : null}
                    {u.disabled_at ? <div class="small" style="color:var(--danger)">利用停止中</div> : null}
                  </td>
                  <td class="mono small">{formatAt(u.last_login_at) || "なし"}</td>
                  <td>
                    {self || fixed ? null : (
                      <div class="actions">
                        {role === "admin" ? (
                          <PostButton action={`/admin/members/${u.id}/role`} csrf={csrf} label="メンバーにする" fields={{ role: "member" }} confirm={`${nameOf(u)} を管理者から外します。よろしいですか。`} />
                        ) : (
                          <PostButton action={`/admin/members/${u.id}/role`} csrf={csrf} label="管理者にする" fields={{ role: "admin" }} confirm={`${nameOf(u)} を管理者にします。よろしいですか。`} />
                        )}
                        {u.disabled_at ? (
                          <PostButton action={`/admin/members/${u.id}/enable`} csrf={csrf} label="利用を再開する" />
                        ) : (
                          <PostButton
                            action={`/admin/members/${u.id}/disable`}
                            csrf={csrf}
                            label="利用を止める"
                            kind="btn-danger"
                            confirm={`${nameOf(u)} の利用を止めます。次の操作からログインできなくなります。よろしいですか。`}
                          />
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>,
  );
});

async function memberChange(c: Ctx, change: MemberChange) {
  const db = c.env.DB;
  const id = idParam(c);
  const target = id === null ? null : await getUser(db, id);
  if (!target) return notFound(c);
  const adminIds = parseAdminIds(c.env.ADMIN_DISCORD_IDS);
  const members = await listUsers(db);
  const check = checkMemberChange(c.get("user"), target, change, members, adminIds);
  if (!check.ok) return back(c, "/admin/members", "error", check.reason);
  const actor = c.get("user").id;
  if (change.kind === "role") await setRole(db, actor, target, change.to);
  else await setDisabled(db, actor, target, change.kind === "disable");
  const done = change.kind === "role" ? `役割を${change.to === "admin" ? "管理者" : "メンバー"}にしました` : change.kind === "disable" ? "利用を止めました" : "利用を再開しました";
  return back(c, "/admin/members", "ok", `${nameOf(target)} の${done}。`);
}

app.post("/admin/members/:id/role", async (c) => {
  const to = (await readForm(c)).get("role");
  if (to !== "admin" && to !== "member") return back(c, "/admin/members", "error", "役割が正しくありません。");
  return memberChange(c, { kind: "role", to });
});
app.post("/admin/members/:id/disable", (c) => memberChange(c, { kind: "disable" }));
app.post("/admin/members/:id/enable", (c) => memberChange(c, { kind: "enable" }));

/* ---------- Discord のサーバーからの取り込み ---------- */

app.get("/admin/members/import", async (c) => {
  const guild = await fetchGuild(c.env);
  const head = (
    <div class="page-head">
      <div>
        <div class="crumb">
          <a href="/admin/members">メンバー</a>
        </div>
        <h1>Discord から取り込む</h1>
        <div class="meta">サークルの Discord サーバーにいる人の一覧です。取り込む人を選んでください。</div>
      </div>
    </div>
  );
  if (!guild.ok) {
    return render(
      c,
      "Discord から取り込む",
      <>
        {head}
        <div class="notice">{guild.error}</div>
      </>,
    );
  }
  const users = await listUsers(c.env.DB);
  const list = importCandidates(guild.members, guild.roles, users);
  const stops = leavers(users, guild.members, parseAdminIds(c.env.ADMIN_DISCORD_IDS), c.get("user").discord_id);
  const fresh = list.filter((m) => m.state === "new").length;
  const confirm = stops.length > 0 ? `サーバーにいない ${stops.length}人の利用を止めます。よろしいですか。` : undefined;
  return render(
    c,
    "Discord から取り込む",
    <>
      {head}
      <form method="post" action="/admin/members/import" data-confirm={confirm}>
        <Csrf token={c.get("csrf")} />
        <section class="section" style="margin-top:0">
          <div class="section-head">
            <h2>サーバーのメンバー</h2>
            <span class="small muted">{`${list.length}人 ・未登録 ${fresh}人`}</span>
          </div>
          <div class="card">
            {list.length === 0 ? (
              <Empty text="サーバーにメンバーがいません。" />
            ) : (
              <div class="list">
                {list.map((m) => (
                  <label class={`list-item pick${m.state === "new" ? "" : " pick-off"}`}>
                    {m.state === "new" ? <input type="checkbox" name="discord_id" value={m.discordId} /> : <span class="pick-space" />}
                    {m.avatarUrl ? <img class="avatar" src={m.avatarUrl} alt="" width="32" height="32" /> : <span class="avatar" />}
                    <div class="grow">
                      <div class="title">{m.name}</div>
                      <div class="meta mono">{m.username}</div>
                      {m.roles.length > 0 ? (
                        <div class="tags">
                          {m.roles.map((r) => (
                            <span class="tag">{r}</span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    {m.state === "active" ? <span class="tag">登録済み</span> : m.state === "disabled" ? <span class="tag">利用停止中</span> : null}
                  </label>
                ))}
              </div>
            )}
          </div>
        </section>
        {stops.length > 0 ? (
          <section class="section">
            <div class="section-head">
              <h2>サーバーにいないメンバー</h2>
              <span class="small muted">{`${stops.length}人`}</span>
            </div>
            <p class="small muted">取り込むと、この人たちの利用を止めます。サーバーに戻ったら、メンバーの画面で利用を再開できます。</p>
            <div class="card">
              <div class="list">
                {stops.map((u) => (
                  <div class="list-item">
                    <div class="grow">
                      <div class="title">{nameOf(u)}</div>
                      <div class="meta mono">{u.username || u.discord_id}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}
        {fresh > 0 || stops.length > 0 ? (
          <div class="actions" style="margin-top:24px">
            <button type="submit" class="btn btn-primary">
              取り込む
            </button>
            <a class="btn btn-ghost" href="/admin/members">
              やめる
            </a>
          </div>
        ) : (
          <p class="small muted" style="margin-top:16px">
            取り込める人はいません。
          </p>
        )}
      </form>
    </>,
  );
});

app.post("/admin/members/import", async (c) => {
  const picked = new Set((await readForm(c)).all("discord_id"));
  // 画面を開いたあとに変わっているかもしれないので、Discord から読み直して決める
  const guild = await fetchGuild(c.env);
  if (!guild.ok) return back(c, "/admin/members/import", "error", guild.error);
  const db = c.env.DB;
  const users = await listUsers(db);
  const adds = importCandidates(guild.members, guild.roles, users)
    .filter((m) => m.state === "new" && picked.has(m.discordId))
    .map((m) => ({ discord_id: m.discordId, display_name: m.name, username: m.username, avatar_url: m.avatarUrl }));
  const stops = leavers(users, guild.members, parseAdminIds(c.env.ADMIN_DISCORD_IDS), c.get("user").discord_id);
  if (adds.length === 0 && stops.length === 0) return back(c, "/admin/members/import", "error", "取り込む人を選んでください。");
  await importMembers(db, c.get("user").id, adds, stops);
  const parts = [adds.length > 0 ? `${adds.length}人を取り込みました` : "", stops.length > 0 ? `${stops.length}人の利用を止めました` : ""].filter(Boolean);
  return back(c, "/admin/members", "ok", `${parts.join("。")}。`);
});

/* ---------- ツール一覧 ---------- */

function readTool(f: Form): ToolInput | string {
  const name = clip(f.get("name"), 40);
  const rawUrl = f.get("url");
  const url = urlOrEmpty(clip(rawUrl, 500));
  if (!name || !url) return "名前と、http か https で始まる URL を入れてください。";
  const order = f.get("sort_order");
  const sort_order = order === "" ? 0 : intOrNull(order);
  if (sort_order === null) return "並び順は 0 以上の整数で入れてください。";
  return { name, url, description: clip(f.get("description"), 200), sort_order };
}

app.get("/admin/tools", async (c) => {
  const tools = await listTools(c.env.DB);
  const csrf = c.get("csrf");
  const next = Math.max(0, ...tools.map((t) => t.sort_order)) + 10;
  return render(
    c,
    "ツール一覧",
    <>
      <div class="page-head">
        <div>
          <h1>ツール一覧</h1>
          <div class="meta">ホームに出す、ほかの Phos シリーズへのリンクです。並び順の小さいものから出します。</div>
        </div>
      </div>
      {tools.length === 0 ? (
        <div class="card">
          <Empty text="ツールはまだありません。" />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>名前</th>
                <th>URL</th>
                <th>説明</th>
                <th>並び順</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tools.map((t) => {
                const fid = `tool-${t.id}`;
                return (
                  <tr>
                    <td>
                      <form id={fid} method="post" action={`/admin/tools/${t.id}`}>
                        <Csrf token={csrf} />
                      </form>
                      <input form={fid} type="text" name="name" value={t.name} required maxlength={40} aria-label="名前" />
                    </td>
                    <td>
                      <input form={fid} type="url" name="url" value={t.url} required maxlength={500} aria-label="URL" />
                    </td>
                    <td>
                      <input form={fid} type="text" name="description" value={t.description} maxlength={200} aria-label="説明" />
                    </td>
                    <td style="width:96px">
                      <input form={fid} type="number" name="sort_order" value={String(t.sort_order)} min="0" aria-label="並び順" />
                    </td>
                    <td>
                      <div class="actions">
                        <button form={fid} type="submit" class="btn btn-sm">
                          保存する
                        </button>
                        <PostButton action={`/admin/tools/${t.id}/delete`} csrf={csrf} label="削除する" kind="btn-danger" confirm={`「${t.name}」を削除します。よろしいですか。`} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <section class="section">
        <h2>ツールを追加する</h2>
        <form method="post" action="/admin/tools" class="form card card-body">
          <Csrf token={csrf} />
          <div class="row">
            <label class="field">
              <span>
                名前<span class="req">必須</span>
              </span>
              <input type="text" name="name" required maxlength={40} />
            </label>
            <label class="field">
              <span>
                URL<span class="req">必須</span>
              </span>
              <input type="url" name="url" required maxlength={500} placeholder="https://" />
            </label>
          </div>
          <div class="row">
            <label class="field">
              <span>説明</span>
              <input type="text" name="description" maxlength={200} />
            </label>
            <label class="field" style="max-width:120px">
              <span>並び順</span>
              <input type="number" name="sort_order" min="0" value={String(next)} />
            </label>
          </div>
          <div>
            <button type="submit" class="btn btn-primary">
              追加する
            </button>
          </div>
        </form>
      </section>
    </>,
  );
});

app.post("/admin/tools", async (c) => {
  const t = readTool(await readForm(c));
  if (typeof t === "string") return back(c, "/admin/tools", "error", t);
  await createTool(c.env.DB, c.get("user").id, t);
  return back(c, "/admin/tools", "ok", `「${t.name}」を追加しました。`);
});

app.post("/admin/tools/:id", async (c) => {
  const id = idParam(c);
  const before = id === null ? null : await getTool(c.env.DB, id);
  if (!before) return notFound(c);
  const t = readTool(await readForm(c));
  if (typeof t === "string") return back(c, "/admin/tools", "error", t);
  await updateTool(c.env.DB, c.get("user").id, before, t);
  return back(c, "/admin/tools", "ok", "保存しました。");
});

app.post("/admin/tools/:id/delete", async (c) => {
  const id = idParam(c);
  const tool = id === null ? null : await getTool(c.env.DB, id);
  if (!tool) return notFound(c);
  await deleteTool(c.env.DB, c.get("user").id, tool);
  return back(c, "/admin/tools", "ok", `「${tool.name}」を削除しました。`);
});

/* ---------- 操作ログ ---------- */

const ENTITY_LABEL: Record<string, string> = { release: "作品", step: "工程", song: "楽曲", task: "タスク", tool: "ツール", member: "メンバー", vendor: "取引先", commission: "外注依頼", meeting: "会議", decision: "決定事項", action_item: "アクションアイテム" };
const ACTION_LABEL: Record<string, string> = { create: "作成", update: "変更", delete: "削除", restore: "復元", status: "ステータス" };

app.get("/admin/audit", async (c) => {
  const q = c.req.query();
  const entityType = q.type && q.type in ENTITY_LABEL ? q.type : null;
  const userId = intOrNull(q.user);
  const from = isDate(q.from) ? q.from : null;
  const to = isDate(q.to) ? q.to : null;
  const db = c.env.DB;
  const [rows, users] = await Promise.all([listAudit(db, { entityType, userId, from, to, limit: 300 }), listUsers(db)]);
  return render(
    c,
    "操作ログ",
    <>
      <div class="page-head">
        <h1>操作ログ</h1>
      </div>
      <form method="get" action="/admin/audit" class="filters">
        <label class="field">
          <span>対象</span>
          <select name="type">
            <option value="">すべて</option>
            {Object.entries(ENTITY_LABEL).map(([k, v]) => (
              <option value={k} selected={k === entityType}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>操作した人</span>
          <select name="user">
            <option value="">全員</option>
            {users.map((u: User) => (
              <option value={String(u.id)} selected={u.id === userId}>
                {nameOf(u)}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>開始日</span>
          <input type="date" name="from" value={from ?? ""} />
        </label>
        <label class="field">
          <span>終了日</span>
          <input type="date" name="to" value={to ?? ""} />
        </label>
        <button type="submit" class="btn">
          絞り込む
        </button>
      </form>
      {rows.length === 0 ? (
        <div class="card">
          <Empty text="条件に合う操作はありません。" />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>日時</th>
                <th>操作した人</th>
                <th>対象</th>
                <th>内容</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  <td class="mono small">{formatAt(r.at)}</td>
                  <td>{r.user_name ?? "自動"}</td>
                  <td>
                    {ENTITY_LABEL[r.entity_type] ?? r.entity_type} <span class="small muted">{ACTION_LABEL[r.action] ?? r.action}</span>
                  </td>
                  <td>
                    {r.summary}
                    {r.changes ? <div class="small muted mono changes">{r.changes}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length >= 300 ? <p class="small muted">新しい300件だけを表示しています。条件で絞り込んでください。</p> : null}
    </>,
  );
});

/* ---------- 削除したデータ ---------- */

function isTrashType(s: string | undefined): s is TrashType {
  return (TRASH_TYPES as readonly string[]).includes(s ?? "");
}

app.get("/admin/trash", async (c) => {
  const t = c.req.query("type");
  const type = isTrashType(t) ? t : null;
  const rows = await listTrash(c.env.DB, type);
  const csrf = c.get("csrf");
  return render(
    c,
    "削除したデータ",
    <>
      <div class="page-head">
        <div>
          <h1>削除したデータ</h1>
          <div class="meta">作品を戻すと、作品と一緒に削除した楽曲、工程、タスクも戻ります。</div>
        </div>
      </div>
      <form method="get" action="/admin/trash" class="filters" data-autosubmit>
        <label class="field">
          <span>種類</span>
          <select name="type">
            <option value="">すべて</option>
            {TRASH_TYPES.map((k) => (
              <option value={k} selected={k === type}>
                {TRASH_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <noscript>
          <button type="submit" class="btn">
            絞り込む
          </button>
        </noscript>
      </form>
      {rows.length === 0 ? (
        <div class="card">
          <Empty text="削除したデータはありません。" />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>種類</th>
                <th>名前</th>
                <th>削除した日時</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr>
                  <td>
                    <span class="tag">{TRASH_LABEL[r.type]}</span>
                  </td>
                  <td>
                    {r.name}
                    {r.parent ? <div class="small muted">{r.parent}</div> : null}
                  </td>
                  <td class="small">
                    <span class="mono">{formatAt(r.deleted_at)}</span> {r.deleted_by_name ?? ""}
                  </td>
                  <td>
                    <PostButton action={`/admin/trash/${r.type}/${r.id}/restore`} csrf={csrf} label="元に戻す" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>,
  );
});

app.post("/admin/trash/:type/:id/restore", async (c) => {
  const type = c.req.param("type");
  const id = idParam(c);
  if (!isTrashType(type) || id === null) return notFound(c);
  const row = await getTrash(c.env.DB, type, id);
  if (!row) return back(c, "/admin/trash", "error", "元に戻せるデータが見つかりません。親のデータが削除されているときは、先に親を戻してください。");
  const failed = await restore(c.env.DB, c.get("user").id, row);
  if (failed) return back(c, "/admin/trash", "error", failed);
  const hint = type === "song" || type === "step" ? "締切が空のタスクがあれば、作品の「締切を見直す」から入れてください。" : "";
  return back(c, "/admin/trash", "ok", `${TRASH_LABEL[type]}「${row.name}」を元に戻しました。${hint}`);
});

export default app;
