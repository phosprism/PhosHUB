// 外注依頼(一覧・作成・詳細・編集・ステータス・支払い・削除)
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { formatLong, todayJst } from "../domain/dates";
import {
  COMMISSION_ACTION_LABEL,
  COMMISSION_STATUSES,
  COMMISSION_STATUS_LABEL,
  SECONDARY_USE_LABEL,
  checkCommissionMove,
  commissionNext,
  commissionPrev,
  isCommissionStatus,
  isSecondaryUse,
  type SecondaryUse,
} from "../domain/status";
import {
  createCommission,
  deleteCommission,
  getCommission,
  listCommissions,
  setCommissionStatus,
  setPayment,
  updateCommission,
  type CommissionFilter,
  type CommissionInput,
} from "../db/commissions";
import { listAuditFor } from "../db/audit";
import { listReleases } from "../db/production";
import { getVendor, listVendorOptions } from "../db/vendors";
import type { CommissionView } from "../db/types";
import { listActiveUsers } from "../db/users";
import { back, clip, dateOrNull, idParam, intOrNull, notFound, readForm, render, urlOrEmpty, type Ctx, type Form } from "./helpers";
import { Csrf, Due, Empty, Icon, PostButton, Yen } from "../views/ui";

const app = new Hono<AppEnv>();

async function loadCommission(c: Ctx): Promise<CommissionView | null> {
  const id = idParam(c);
  return id === null ? null : getCommission(c.env.DB, id);
}

/** 依頼に紐づけられる楽曲(削除していない作品の楽曲) */
async function songOptions(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.title, s.track_no, s.release_id, r.title AS release_title FROM songs s
       JOIN releases r ON r.id = s.release_id AND r.deleted_at IS NULL
       WHERE s.deleted_at IS NULL ORDER BY r.id DESC, s.track_no IS NULL, s.track_no, s.id`,
    )
    .all<{ id: number; title: string; track_no: number | null; release_id: number; release_title: string }>();
  return results;
}

function formatAt(iso: string) {
  return new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

const ACTION_LABEL: Record<string, string> = { create: "作成", update: "変更", delete: "削除", restore: "復元", status: "ステータス" };

/** 納期の色は、合意から納品までのあいだだけ付ける */
const dueDone = (cm: Pick<CommissionView, "status">) => cm.status !== "agreed" && cm.status !== "in_progress";

/* ---------- 一覧 ---------- */

app.get("/commissions", async (c) => {
  const q = c.req.query();
  const s = q.status ?? "open";
  const status: CommissionFilter["status"] = s === "open" || s === "all" || isCommissionStatus(s) ? s : "open";
  const releaseId = intOrNull(q.release);
  const vendorId = intOrNull(q.vendor);
  const db = c.env.DB;
  const today = todayJst();
  const [list, releases, vendors] = await Promise.all([listCommissions(db, { status, releaseId, vendorId }), listReleases(db, today), listVendorOptions(db)]);
  return render(
    c,
    "外注依頼",
    <>
      <div class="page-head">
        <h1>外注依頼</h1>
        <a class="btn btn-primary" href="/commissions/new">
          <Icon name="plus" />
          依頼を追加する
        </a>
      </div>
      <form method="get" action="/commissions" class="filters" data-autosubmit>
        <label class="field">
          <span>ステータス</span>
          <select name="status">
            <option value="open" selected={status === "open"}>
              支払いまで済んでいないもの
            </option>
            {COMMISSION_STATUSES.map((x) => (
              <option value={x} selected={status === x}>
                {COMMISSION_STATUS_LABEL[x]}
              </option>
            ))}
            <option value="all" selected={status === "all"}>
              すべて
            </option>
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
          <span>取引先</span>
          <select name="vendor">
            <option value="">すべて</option>
            {vendors.map((v) => (
              <option value={String(v.id)} selected={v.id === vendorId}>
                {v.name}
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
      {list.length === 0 ? (
        <div class="card">
          <Empty text="条件に合う依頼はありません。" />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>依頼</th>
                <th>ステータス</th>
                <th>納期</th>
                <th>金額</th>
                <th>支払予定日</th>
              </tr>
            </thead>
            <tbody>
              {list.map((cm) => (
                <tr>
                  <td>
                    <a href={`/commissions/${cm.id}`}>{cm.title}</a>
                    <div class="small muted">
                      {cm.vendor_name}
                      {cm.release_title ? ` / ${cm.release_title}` : ""}
                    </div>
                  </td>
                  <td>
                    <span class="tag">{COMMISSION_STATUS_LABEL[cm.status]}</span>
                  </td>
                  <td>
                    <Due due={cm.due_date} today={today} done={dueDone(cm)} />
                  </td>
                  <td>
                    <Yen amount={cm.amount} />
                  </td>
                  <td>{cm.paid_on ? <span class="small muted">支払済 {cm.paid_on}</span> : <Due due={cm.payment_due_date} today={today} done={false} rest={false} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>,
  );
});

/* ---------- 作成・編集のフォーム ---------- */

type Options = Awaited<ReturnType<typeof loadOptions>>;

async function loadOptions(db: D1Database) {
  const [vendors, releases, songs, users] = await Promise.all([listVendorOptions(db), listReleases(db, todayJst()), songOptions(db), listActiveUsers(db)]);
  return { vendors, releases, songs, users };
}

function CommissionForm({ action, csrf, cm, opts, submit }: { action: string; csrf: string; cm: Partial<CommissionInput>; opts: Options; submit: string }) {
  const byRelease = opts.releases.map((r) => ({ r, songs: opts.songs.filter((s) => s.release_id === r.id) })).filter((x) => x.songs.length > 0);
  return (
    <form method="post" action={action} class="form card card-body">
      <Csrf token={csrf} />
      <label class="field">
        <span>
          件名<span class="req">必須</span>
        </span>
        <input type="text" name="title" value={cm.title ?? ""} required maxlength={100} placeholder="例: ジャケットイラスト" />
      </label>
      <div class="row">
        <label class="field">
          <span>
            取引先<span class="req">必須</span>
          </span>
          <select name="vendor_id" required>
            <option value="">選ぶ</option>
            {opts.vendors.map((v) => (
              <option value={String(v.id)} selected={v.id === cm.vendor_id}>
                {v.name}
              </option>
            ))}
          </select>
          <span class="hint">
            台帳にない相手は、先に<a href="/vendors/new">取引先を追加</a>してください。
          </span>
        </label>
        <label class="field">
          <span>窓口のメンバー</span>
          <select name="owner_id">
            <option value="">未定</option>
            {opts.users.map((u) => (
              <option value={String(u.id)} selected={u.id === cm.owner_id}>
                {u.circle_name || u.display_name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="row">
        <label class="field">
          <span>作品</span>
          <select name="release_id">
            <option value="">紐づけない</option>
            {opts.releases.map((r) => (
              <option value={String(r.id)} selected={r.id === cm.release_id}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>楽曲</span>
          <select name="song_id">
            <option value="">紐づけない</option>
            {byRelease.map(({ r, songs }) => (
              <optgroup label={r.title}>
                {songs.map((s) => (
                  <option value={String(s.id)} selected={s.id === cm.song_id}>
                    {s.track_no !== null ? `${String(s.track_no).padStart(2, "0")} ` : ""}
                    {s.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <span class="hint">楽曲を選ぶと、作品はその楽曲の作品になります。</span>
        </label>
        <label class="field">
          <span>納期</span>
          <input type="date" name="due_date" value={cm.due_date ?? ""} />
        </label>
      </div>
      <label class="field">
        <span>依頼内容</span>
        <textarea name="description">{cm.description ?? ""}</textarea>
      </label>
      <div class="row">
        <label class="field">
          <span>クレジット表記</span>
          <input type="text" name="credit_text" value={cm.credit_text ?? ""} maxlength={200} />
        </label>
        <label class="field">
          <span>二次利用</span>
          <select name="secondary_use">
            {(Object.keys(SECONDARY_USE_LABEL) as SecondaryUse[]).map((k) => (
              <option value={k} selected={k === (cm.secondary_use ?? "unknown")}>
                {SECONDARY_USE_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label class="field">
        <span>その他の権利条件</span>
        <textarea name="rights_memo">{cm.rights_memo ?? ""}</textarea>
      </label>
      <label class="field">
        <span>納品物の URL</span>
        <input type="url" name="deliverable_url" value={cm.deliverable_url ?? ""} maxlength={500} placeholder="https://" />
      </label>
      <p class="small muted">金額と支払いの日付は、作成したあとに依頼の画面で管理者が入れます。</p>
      <div>
        <button type="submit" class="btn btn-primary">
          {submit}
        </button>
      </div>
    </form>
  );
}

async function readCommission(db: D1Database, f: Form): Promise<{ ok: true; value: CommissionInput; vendorName: string } | { ok: false; error: string }> {
  const title = clip(f.get("title"), 100);
  if (!title) return { ok: false, error: "件名を入れてください。" };
  const vendorId = intOrNull(f.get("vendor_id"));
  const vendor = vendorId === null ? null : await getVendor(db, vendorId);
  if (!vendor) return { ok: false, error: "取引先を選んでください。" };
  const opts = await loadOptions(db);
  let release_id = intOrNull(f.get("release_id"));
  if (release_id !== null && !opts.releases.some((r) => r.id === release_id)) return { ok: false, error: "選んだ作品が見つかりません。" };
  const song_id = intOrNull(f.get("song_id"));
  if (song_id !== null) {
    const song = opts.songs.find((s) => s.id === song_id);
    if (!song) return { ok: false, error: "選んだ楽曲が見つかりません。" };
    if (release_id !== null && release_id !== song.release_id) return { ok: false, error: "楽曲は、選んだ作品の楽曲から選んでください。" };
    release_id = song.release_id;
  }
  const owner = intOrNull(f.get("owner_id"));
  const owner_id = owner !== null && opts.users.some((u) => u.id === owner) ? owner : null;
  const rawDue = f.get("due_date");
  const due_date = dateOrNull(rawDue);
  if (rawDue && !due_date) return { ok: false, error: "納期の日付の形式が正しくありません。" };
  const su = f.get("secondary_use");
  const rawUrl = f.get("deliverable_url");
  const deliverable_url = urlOrEmpty(clip(rawUrl, 500));
  if (rawUrl && !deliverable_url) return { ok: false, error: "納品物の URL は http か https で始まる URL を入れてください。" };
  return {
    ok: true,
    vendorName: vendor.name,
    value: {
      vendor_id: vendor.id,
      release_id,
      song_id,
      title,
      description: clip(f.get("description"), 4000),
      owner_id,
      due_date,
      credit_text: clip(f.get("credit_text"), 200),
      secondary_use: isSecondaryUse(su) ? su : "unknown",
      rights_memo: clip(f.get("rights_memo"), 2000),
      deliverable_url,
    },
  };
}

app.get("/commissions/new", async (c) => {
  const opts = await loadOptions(c.env.DB);
  const q = c.req.query();
  const songId = intOrNull(q.song);
  const song = songId !== null ? opts.songs.find((s) => s.id === songId) : undefined;
  const init: Partial<CommissionInput> = {
    vendor_id: intOrNull(q.vendor) ?? undefined,
    release_id: song?.release_id ?? intOrNull(q.release) ?? undefined,
    song_id: song?.id,
    owner_id: c.get("user").id,
  };
  return render(
    c,
    "依頼を追加する",
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/commissions">外注依頼</a>
          </div>
          <h1>依頼を追加する</h1>
        </div>
      </div>
      {opts.vendors.length === 0 ? (
        <div class="card">
          <Empty text="取引先がまだありません。先に取引先を追加してください。" action={<a class="btn" href="/vendors/new">取引先を追加する</a>} />
        </div>
      ) : (
        <CommissionForm action="/commissions/new" csrf={c.get("csrf")} cm={init} opts={opts} submit="追加する" />
      )}
    </>,
  );
});

app.post("/commissions/new", async (c) => {
  const r = await readCommission(c.env.DB, await readForm(c));
  if (!r.ok) return back(c, "/commissions/new", "error", r.error);
  const id = await createCommission(c.env.DB, c.get("user").id, r.value, r.vendorName);
  return back(c, `/commissions/${id}`, "ok", `依頼「${r.value.title}」を追加しました。`);
});

/* ---------- 詳細 ---------- */

function StatusActions({ cm, admin, csrf, today }: { cm: CommissionView; admin: boolean; csrf: string; today: string }) {
  const action = `/commissions/${cm.id}/status`;
  const next = commissionNext(cm.status, admin);
  const prev = admin ? commissionPrev(cm.status, cm.cancelled_from) : null;
  const forward = next.filter((to) => to !== "cancelled");
  return (
    <div class="status-actions">
      {forward.length > 0 ? (
        <div class="actions">
          {forward.map((to) => {
            const label = COMMISSION_ACTION_LABEL[`${cm.status}>${to}`] ?? COMMISSION_STATUS_LABEL[to];
            if (to === "delivered" || to === "accepted") {
              return (
                <form method="post" action={action} class="inline-form">
                  <Csrf token={csrf} />
                  <input type="hidden" name="status" value={to} />
                  <label class="field">
                    <span>{to === "delivered" ? "納品日" : "検収日"}</span>
                    <input type="date" name="date" value={today} required />
                  </label>
                  <button type="submit" class="btn btn-sm btn-primary">
                    {label}
                  </button>
                </form>
              );
            }
            if (to === "paid" && (cm.amount === null || !cm.paid_on)) {
              return <span class="small muted">金額と支払日を入れると、支払済にできます。</span>;
            }
            return <PostButton action={action} csrf={csrf} label={label} kind={to === "paid" ? "btn-primary" : ""} fields={{ status: to }} />;
          })}
        </div>
      ) : null}
      {next.includes("cancelled") ? (
        <details class="disclose">
          <summary>キャンセルする</summary>
          <form method="post" action={action} class="inline-form" data-confirm={`「${cm.title}」をキャンセルします。よろしいですか。`}>
            <Csrf token={csrf} />
            <input type="hidden" name="status" value="cancelled" />
            <label class="field" style="flex:1;min-width:200px">
              <span>理由</span>
              <input type="text" name="reason" required maxlength={200} />
            </label>
            <button type="submit" class="btn btn-sm btn-danger">
              キャンセルする
            </button>
          </form>
        </details>
      ) : null}
      {prev ? (
        <p class="small muted">
          管理者は誤操作を直すために、1つ前に戻せます。
          <PostButton
            action={action}
            csrf={csrf}
            label={`「${COMMISSION_STATUS_LABEL[prev]}」に戻す`}
            kind="btn-ghost"
            fields={{ status: prev }}
            confirm={`ステータスを「${COMMISSION_STATUS_LABEL[prev]}」に戻します。よろしいですか。`}
          />
        </p>
      ) : null}
    </div>
  );
}

app.get("/commissions/:id", async (c) => {
  const cm = await loadCommission(c);
  if (!cm) return notFound(c);
  const history = await listAuditFor(c.env.DB, "commission", cm.id);
  const today = todayJst();
  const csrf = c.get("csrf");
  const admin = c.get("admin");
  return render(
    c,
    cm.title,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/commissions">外注依頼</a>
          </div>
          <h1>{cm.title}</h1>
          <div class="meta">
            <span class="tag">{COMMISSION_STATUS_LABEL[cm.status]}</span> <a href={`/vendors/${cm.vendor_id}`}>{cm.vendor_name}</a>
          </div>
        </div>
        <div class="actions">
          <a class="btn" href={`/commissions/${cm.id}/edit`}>
            依頼を編集する
          </a>
        </div>
      </div>

      <section class="section" style="margin-top:0">
        <h2>ステータスを変える</h2>
        {cm.status === "paid" ? <p class="sub">支払いまで済んでいます。</p> : null}
        {cm.status === "cancelled" ? <p class="sub">キャンセルしました。理由: {cm.cancel_reason}</p> : null}
        {cm.status === "accepted" && !admin ? <p class="sub">支払いが済んだら、管理者が支払済にします。</p> : null}
        <StatusActions cm={cm} admin={admin} csrf={csrf} today={today} />
      </section>

      <div class="grid-2 section">
        <div class="card card-body">
          <h2>依頼</h2>
          <dl class="props">
            <dt>納期</dt>
            <dd>{cm.due_date ? <Due due={cm.due_date} today={today} done={dueDone(cm)} /> : <span class="muted">未定</span>}</dd>
            <dt>窓口</dt>
            <dd>{cm.owner_name ?? <span class="muted">未定</span>}</dd>
            <dt>作品</dt>
            <dd>{cm.release_id && cm.release_title ? <a href={`/releases/${cm.release_id}`}>{cm.release_title}</a> : <span class="muted">なし</span>}</dd>
            <dt>楽曲</dt>
            <dd>{cm.song_id && cm.song_title ? <a href={`/songs/${cm.song_id}`}>{cm.song_title}</a> : <span class="muted">なし</span>}</dd>
            <dt>納品物</dt>
            <dd>
              {cm.deliverable_url ? (
                <a href={cm.deliverable_url} rel="noopener noreferrer" target="_blank">
                  開く
                </a>
              ) : (
                <span class="muted">未登録</span>
              )}
            </dd>
            <dt>納品日</dt>
            <dd class="mono">{cm.delivered_on ? formatLong(cm.delivered_on) : <span class="muted">なし</span>}</dd>
            <dt>検収日</dt>
            <dd class="mono">{cm.accepted_on ? formatLong(cm.accepted_on) : <span class="muted">なし</span>}</dd>
          </dl>
        </div>
        <div class="card card-body">
          <h2>権利条件</h2>
          <dl class="props">
            <dt>クレジット表記</dt>
            <dd>{cm.credit_text || <span class="muted">未登録</span>}</dd>
            <dt>二次利用</dt>
            <dd>{SECONDARY_USE_LABEL[cm.secondary_use]}</dd>
            <dt>その他</dt>
            <dd style="white-space:pre-wrap">{cm.rights_memo || <span class="muted">なし</span>}</dd>
          </dl>
        </div>
      </div>

      {cm.description ? (
        <section class="section">
          <h2>依頼内容</h2>
          <p style="white-space:pre-wrap">{cm.description}</p>
        </section>
      ) : null}

      <section class="section">
        <h2>支払い</h2>
        {admin ? (
          <form method="post" action={`/commissions/${cm.id}/payment`} class="form card card-body">
            <Csrf token={csrf} />
            <div class="row">
              <label class="field">
                <span>金額(円、税込の総額)</span>
                <input type="number" name="amount" min="0" max="100000000" step="1" value={cm.amount !== null ? String(cm.amount) : ""} />
              </label>
              <label class="field">
                <span>支払予定日</span>
                <input type="date" name="payment_due_date" value={cm.payment_due_date ?? ""} />
              </label>
              <label class="field">
                <span>支払日</span>
                <input type="date" name="paid_on" value={cm.paid_on ?? ""} />
              </label>
            </div>
            <label class="field">
              <span>支払いのメモ</span>
              <textarea name="memo">{cm.payment_memo}</textarea>
              <span class="hint">振込先の情報は書かないでください。</span>
            </label>
            <div>
              <button type="submit" class="btn btn-primary">
                支払いを保存する
              </button>
            </div>
          </form>
        ) : (
          <div class="card card-body">
            <dl class="props">
              <dt>金額</dt>
              <dd>
                <Yen amount={cm.amount} />
              </dd>
              <dt>支払予定日</dt>
              <dd class="mono">{cm.payment_due_date ? formatLong(cm.payment_due_date) : <span class="muted">未定</span>}</dd>
              <dt>支払日</dt>
              <dd class="mono">{cm.paid_on ? formatLong(cm.paid_on) : <span class="muted">なし</span>}</dd>
              {cm.payment_memo ? (
                <>
                  <dt>メモ</dt>
                  <dd style="white-space:pre-wrap">{cm.payment_memo}</dd>
                </>
              ) : null}
            </dl>
            <p class="small muted">支払いの項目は、管理者だけが変更できます。</p>
          </div>
        )}
      </section>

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
    </>,
  );
});

/* ---------- 編集・ステータス・支払い・削除 ---------- */

app.get("/commissions/:id/edit", async (c) => {
  const cm = await loadCommission(c);
  if (!cm) return notFound(c);
  const opts = await loadOptions(c.env.DB);
  const csrf = c.get("csrf");
  return render(
    c,
    `${cm.title}の編集`,
    <>
      <div class="page-head">
        <div>
          <div class="crumb">
            <a href="/commissions">外注依頼</a> / <a href={`/commissions/${cm.id}`}>{cm.title}</a>
          </div>
          <h1>依頼を編集する</h1>
        </div>
      </div>
      <CommissionForm action={`/commissions/${cm.id}/edit`} csrf={csrf} cm={cm} opts={opts} submit="保存する" />
      <section class="section">
        <h2>依頼の削除</h2>
        <p class="sub">間違えて登録したときに使います。取りやめた依頼は、削除せずにキャンセルにしてください。削除したデータは管理者が元に戻せます。</p>
        <PostButton action={`/commissions/${cm.id}/delete`} csrf={csrf} label="依頼を削除する" kind="btn-danger" confirm={`「${cm.title}」を削除します。よろしいですか。`} />
      </section>
    </>,
  );
});

app.post("/commissions/:id/edit", async (c) => {
  const cm = await loadCommission(c);
  if (!cm) return notFound(c);
  const r = await readCommission(c.env.DB, await readForm(c));
  if (!r.ok) return back(c, `/commissions/${cm.id}/edit`, "error", r.error);
  await updateCommission(c.env.DB, c.get("user").id, cm, r.value);
  return back(c, `/commissions/${cm.id}`, "ok", "保存しました。");
});

app.post("/commissions/:id/status", async (c) => {
  const cm = await loadCommission(c);
  if (!cm) return notFound(c);
  const f = await readForm(c);
  const to = f.get("status");
  const to_ = `/commissions/${cm.id}`;
  if (!isCommissionStatus(to)) return back(c, to_, "error", "そのステータスには変更できません。");
  const rawDate = f.get("date");
  const date = dateOrNull(rawDate);
  if (rawDate && !date) return back(c, to_, "error", "日付の形式が正しくありません。");
  const reason = clip(f.get("reason"), 200);
  const check = checkCommissionMove({ from: cm.status, to, admin: c.get("admin"), cancelledFrom: cm.cancelled_from, date, reason, amount: cm.amount, paidOn: cm.paid_on });
  if (!check.ok) return back(c, to_, "error", check.reason);
  await setCommissionStatus(c.env.DB, c.get("user").id, cm, to, { back: check.back, date, reason });
  return back(c, to_, "ok", `ステータスを「${COMMISSION_STATUS_LABEL[to]}」にしました。`);
});

app.post("/commissions/:id/payment", async (c) => {
  // 支払いの項目は管理者だけ(DESIGN.md 2 章)。画面で隠すだけでなく、ここで断る
  if (!c.get("admin")) return c.html(<p>支払いの項目は管理者だけが変更できます。</p>, 403);
  const cm = await loadCommission(c);
  if (!cm) return notFound(c);
  const f = await readForm(c);
  const to = `/commissions/${cm.id}`;
  const rawAmount = f.get("amount");
  const amount = rawAmount === "" ? null : intOrNull(rawAmount);
  if (rawAmount !== "" && (amount === null || amount > 100_000_000)) return back(c, to, "error", "金額は 0 以上の整数(円)で入れてください。");
  const rawDue = f.get("payment_due_date");
  const rawPaid = f.get("paid_on");
  const payment_due_date = dateOrNull(rawDue);
  const paid_on = dateOrNull(rawPaid);
  if ((rawDue && !payment_due_date) || (rawPaid && !paid_on)) return back(c, to, "error", "日付の形式が正しくありません。");
  if (cm.status === "paid" && (amount === null || !paid_on)) return back(c, to, "error", "支払済の依頼は、金額と支払日を空にできません。");
  await setPayment(c.env.DB, c.get("user").id, cm, { amount, payment_due_date, paid_on, memo: clip(f.get("memo"), 1000) });
  return back(c, to, "ok", "支払いを保存しました。");
});

app.post("/commissions/:id/delete", async (c) => {
  const cm = await loadCommission(c);
  if (!cm) return notFound(c);
  await deleteCommission(c.env.DB, c.get("user").id, cm);
  return back(c, "/commissions", "ok", `依頼「${cm.title}」を削除しました。`);
});

export default app;
