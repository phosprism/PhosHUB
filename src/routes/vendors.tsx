// 取引先台帳(一覧・作成・詳細・編集・削除)
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { todayJst } from "../domain/dates";
import { COMMISSION_STATUS_LABEL, VENDOR_ROLES, VENDOR_ROLE_LABEL, isVendorRole, type VendorRole } from "../domain/status";
import { createVendor, deleteVendor, getVendor, getVendorLinks, getVendorRoles, listVendors, updateVendor, vendorCredits, type LinkInput, type VendorInput } from "../db/vendors";
import { listCommissionsFor } from "../db/commissions";
import type { Vendor, VendorLink } from "../db/types";
import { back, clip, idParam, notFound, readForm, render, urlOrEmpty, type Ctx, type Form } from "./helpers";
import { Csrf, Due, Empty, Icon, PostButton, Yen } from "../views/ui";

const app = new Hono<AppEnv>();

async function loadVendor(c: Ctx): Promise<Vendor | null> {
  const id = idParam(c);
  return id === null ? null : getVendor(c.env.DB, id);
}

function readVendor(f: Form): { ok: true; v: VendorInput; roles: VendorRole[]; links: LinkInput[] } | { ok: false; error: string } {
  const name = clip(f.get("name"), 60);
  if (!name) return { ok: false, error: "名前を入れてください。" };
  const roles = [...new Set(f.all("role").filter(isVendorRole))];
  const labels = f.all("link_label");
  const urls = f.all("link_url");
  const links: LinkInput[] = [];
  for (let i = 0; i < Math.max(labels.length, urls.length); i++) {
    const label = clip(labels[i] ?? "", 40);
    const raw = urls[i] ?? "";
    if (!label && !raw) continue;
    const url = urlOrEmpty(clip(raw, 500));
    if (!url) return { ok: false, error: "リンクは http か https で始まる URL を入れてください。" };
    links.push({ label, url });
  }
  return { ok: true, v: { name, contact: clip(f.get("contact"), 200), memo: clip(f.get("memo"), 2000) }, roles, links };
}

function RoleTags({ roles }: { roles: string[] }) {
  if (roles.length === 0) return <span class="muted small">役割未設定</span>;
  return (
    <span class="tags">
      {roles.filter(isVendorRole).map((r) => (
        <span class="tag">{VENDOR_ROLE_LABEL[r]}</span>
      ))}
    </span>
  );
}

function VendorForm({ action, csrf, v, roles, links, submit }: { action: string; csrf: string; v: Partial<Vendor>; roles: VendorRole[]; links: VendorLink[] | LinkInput[]; submit: string }) {
  const rows: LinkInput[] = [...links.map((l) => ({ label: l.label, url: l.url })), { label: "", url: "" }];
  return (
    <form method="post" action={action} class="form card card-body">
      <Csrf token={csrf} />
      <label class="field">
        <span>
          名前<span class="req">必須</span>
        </span>
        <input type="text" name="name" value={v.name ?? ""} required maxlength={60} />
        <span class="hint">活動名で入れます。</span>
      </label>
      <fieldset class="field">
        <legend>役割</legend>
        <div class="checks">
          {VENDOR_ROLES.map((r) => (
            <label class="check">
              <input type="checkbox" name="role" value={r} checked={roles.includes(r)} />
              {VENDOR_ROLE_LABEL[r]}
            </label>
          ))}
        </div>
      </fieldset>
      <label class="field">
        <span>連絡手段</span>
        <input type="text" name="contact" value={v.contact ?? ""} maxlength={200} placeholder="例: X の DM、メール" />
      </label>
      <div class="field">
        <span>リンク</span>
        <span class="hint">SNS やポートフォリオの URL です。</span>
        <div class="repeat" id="link-rows">
          {rows.map((l) => (
            <div class="repeat-row">
              <input type="text" name="link_label" value={l.label} placeholder="名前(例: X)" aria-label="リンクの名前" maxlength={40} />
              <input type="url" name="link_url" value={l.url} placeholder="https://" aria-label="URL" maxlength={500} />
            </div>
          ))}
          <div class="repeat-row" data-template hidden>
            <input type="text" name="link_label" placeholder="名前(例: X)" aria-label="リンクの名前" maxlength={40} disabled />
            <input type="url" name="link_url" placeholder="https://" aria-label="URL" maxlength={500} disabled />
          </div>
        </div>
        <div>
          <button type="button" class="btn btn-sm btn-ghost" data-add-row="link-rows">
            <Icon name="plus" />
            リンクの行を追加する
          </button>
        </div>
      </div>
      <label class="field">
        <span>メモ</span>
        <textarea name="memo">{v.memo ?? ""}</textarea>
        <span class="hint">振込先の情報は書かないでください。PhosHUB では保存しません。</span>
      </label>
      <div>
        <button type="submit" class="btn btn-primary">
          {submit}
        </button>
      </div>
    </form>
  );
}

app.get("/vendors", async (c) => {
  const r = c.req.query("role");
  const role = r && isVendorRole(r) ? r : null;
  const q = clip(c.req.query("q") ?? "", 60).trim();
  const list = await listVendors(c.env.DB, { role, q });
  return render(
    c,
    "取引先",
    <>
      <div class="page-head">
        <div>
          <h1>取引先</h1>
          <div class="meta">外注先やゲストの台帳です。取引先は PhosHUB にログインしません。</div>
        </div>
        <a class="btn btn-primary" href="/vendors/new">
          <Icon name="plus" />
          取引先を追加する
        </a>
      </div>
      <form method="get" action="/vendors" class="filters">
        <label class="field">
          <span>名前</span>
          <input type="search" name="q" value={q} maxlength={60} />
        </label>
        <label class="field">
          <span>役割</span>
          <select name="role">
            <option value="">すべて</option>
            {VENDOR_ROLES.map((x) => (
              <option value={x} selected={x === role}>
                {VENDOR_ROLE_LABEL[x]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" class="btn">
          絞り込む
        </button>
      </form>
      {list.length === 0 ? (
        <div class="card">
          <Empty text={q || role ? "条件に合う取引先はありません。" : "まだ取引先がありません。"} />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>名前</th>
                <th>役割</th>
                <th>連絡手段</th>
                <th>依頼</th>
              </tr>
            </thead>
            <tbody>
              {list.map((v) => (
                <tr>
                  <td>
                    <a href={`/vendors/${v.id}`}>{v.name}</a>
                  </td>
                  <td>
                    <RoleTags roles={v.roles ? v.roles.split(",") : []} />
                  </td>
                  <td class="sub">{v.contact}</td>
                  <td class="mono small">{v.commission_count}件</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>,
  );
});

app.get("/vendors/new", (c) =>
  render(
    c,
    "取引先を追加する",
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/vendors">取引先</a>
          </div>
          <h1>取引先を追加する</h1>
        </div>
      </div>
      <VendorForm action="/vendors/new" csrf={c.get("csrf")} v={{}} roles={[]} links={[]} submit="追加する" />
    </>,
  ),
);

app.post("/vendors/new", async (c) => {
  const r = readVendor(await readForm(c));
  if (!r.ok) return back(c, "/vendors/new", "error", r.error);
  const id = await createVendor(c.env.DB, c.get("user").id, r.v, r.roles, r.links);
  return back(c, `/vendors/${id}`, "ok", `取引先「${r.v.name}」を追加しました。`);
});

app.get("/vendors/:id", async (c) => {
  const v = await loadVendor(c);
  if (!v) return notFound(c);
  const db = c.env.DB;
  const [roles, links, commissions, credits] = await Promise.all([getVendorRoles(db, v.id), getVendorLinks(db, v.id), listCommissionsFor(db, { vendorId: v.id }), vendorCredits(db, v.id)]);
  const today = todayJst();
  return render(
    c,
    v.name,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/vendors">取引先</a>
          </div>
          <h1>{v.name}</h1>
          <div class="meta">
            <RoleTags roles={roles} />
          </div>
        </div>
        <div class="actions">
          <a class="btn" href={`/commissions/new?vendor=${v.id}`}>
            <Icon name="plus" />
            依頼を追加する
          </a>
          <a class="btn" href={`/vendors/${v.id}/edit`}>
            取引先を編集する
          </a>
        </div>
      </div>
      <div class="card card-body">
        <dl class="props">
          <dt>連絡手段</dt>
          <dd>{v.contact || <span class="muted">未登録</span>}</dd>
          <dt>リンク</dt>
          <dd>
            {links.length === 0 ? (
              <span class="muted">未登録</span>
            ) : (
              <ul class="plain">
                {links.map((l) => (
                  <li>
                    <a href={l.url} rel="noopener noreferrer" target="_blank">
                      {l.label || l.url}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </dd>
          {v.memo ? (
            <>
              <dt>メモ</dt>
              <dd style="white-space:pre-wrap">{v.memo}</dd>
            </>
          ) : null}
        </dl>
      </div>
      <section class="section">
        <h2>依頼の履歴</h2>
        <div class="card">
          {commissions.length === 0 ? (
            <Empty text="この取引先への依頼はまだありません。" />
          ) : (
            <div class="list">
              {commissions.map((cm) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/commissions/${cm.id}`}>
                      {cm.title}
                    </a>
                    <div class="meta">{cm.release_title ?? "作品なし"}</div>
                  </div>
                  <Yen amount={cm.amount} />
                  <Due due={cm.due_date} today={today} done={cm.status !== "agreed" && cm.status !== "in_progress"} rest={false} />
                  <span class="tag">{COMMISSION_STATUS_LABEL[cm.status]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      <section class="section">
        <h2>担当した楽曲</h2>
        <div class="card">
          {credits.length === 0 ? (
            <Empty text="楽曲の担当者として登録された曲はありません。" />
          ) : (
            <div class="list">
              {credits.map((cr) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/songs/${cr.song_id}`}>
                      {cr.song_title}
                    </a>
                    <div class="meta">{cr.release_title}</div>
                  </div>
                  <span class="sub">{cr.role}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </>,
  );
});

app.get("/vendors/:id/edit", async (c) => {
  const v = await loadVendor(c);
  if (!v) return notFound(c);
  const [roles, links] = await Promise.all([getVendorRoles(c.env.DB, v.id), getVendorLinks(c.env.DB, v.id)]);
  const csrf = c.get("csrf");
  return render(
    c,
    `${v.name}の編集`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/vendors">取引先</a> / <a href={`/vendors/${v.id}`}>{v.name}</a>
          </div>
          <h1>取引先を編集する</h1>
        </div>
      </div>
      <VendorForm action={`/vendors/${v.id}/edit`} csrf={csrf} v={v} roles={roles} links={links} submit="保存する" />
      <section class="section">
        <h2>取引先の削除</h2>
        <p class="sub">依頼と、楽曲の担当者の記録は残ります。削除したデータは管理者が元に戻せます。</p>
        <PostButton action={`/vendors/${v.id}/delete`} csrf={csrf} label="取引先を削除する" kind="btn-danger" confirm={`「${v.name}」を削除します。よろしいですか。`} />
      </section>
    </>,
  );
});

app.post("/vendors/:id/edit", async (c) => {
  const v = await loadVendor(c);
  if (!v) return notFound(c);
  const r = readVendor(await readForm(c));
  if (!r.ok) return back(c, `/vendors/${v.id}/edit`, "error", r.error);
  await updateVendor(c.env.DB, c.get("user").id, v, r.v, r.roles, r.links);
  return back(c, `/vendors/${v.id}`, "ok", "保存しました。");
});

app.post("/vendors/:id/delete", async (c) => {
  const v = await loadVendor(c);
  if (!v) return notFound(c);
  await deleteVendor(c.env.DB, c.get("user").id, v);
  return back(c, "/vendors", "ok", `取引先「${v.name}」を削除しました。`);
});

export default app;
