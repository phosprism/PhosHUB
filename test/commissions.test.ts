// 取引先と外注依頼の結合テスト(DESIGN.md 3.3、7.2)
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";
import type { Env } from "../src/env";
import { createFakeD1 } from "./helpers/fake-d1";

const ORIGIN = "http://localhost";
let env: Env;
let raw: ReturnType<typeof createFakeD1>["raw"];

beforeEach(() => {
  const fake = createFakeD1();
  raw = fake.raw;
  // テスト用の架空の値
  env = { DB: fake.d1, SESSION_SECRET: "test-session-secret-0123456789abcdef", AUTH_MODE: "dev", PHOSSSO_REDIRECT_URI: `${ORIGIN}/auth/callback`, ADMIN_DISCORD_IDS: "1001" };
});

type Agent = { cookie: string; csrf: string };

async function login(sub: string): Promise<Agent> {
  const res = await app.request(`${ORIGIN}/dev/login?sub=${sub}&name=user${sub}`, {}, env);
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  const html = await (await app.request(`${ORIGIN}/me`, { headers: { Cookie: cookie } }, env)).text();
  return { cookie, csrf: /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? "" };
}

const get = (a: Agent, path: string) => app.request(`${ORIGIN}${path}`, { headers: { Cookie: a.cookie } }, env);

function post(a: Agent, path: string, fields: Record<string, string | string[]>) {
  const body = new URLSearchParams({ _csrf: a.csrf });
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  return app.request(`${ORIGIN}${path}`, { method: "POST", body, headers: { Cookie: a.cookie, Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" } }, env);
}

const one = <T>(sql: string, ...args: (string | number)[]) => raw.prepare(sql).get(...args) as T;
const idFrom = (res: Response) => Number(/\/(\d+)$/.exec(res.headers.get("location") ?? "")?.[1]);

async function setup() {
  const admin = await login("1001");
  const member = await login("2002");
  const vendorRes = await post(member, "/vendors/new", {
    name: "架空イラストレーター",
    role: ["illustration", "design", "bogus"],
    contact: "メール",
    link_label: ["サイト", "", ""],
    link_url: ["https://example.test/a", "", ""],
    memo: "",
  });
  const vendorId = idFrom(vendorRes);
  const memberId = one<{ id: number }>("SELECT id FROM users WHERE discord_id = '2002'").id;
  const res = await post(member, "/commissions/new", {
    title: "ジャケット",
    vendor_id: String(vendorId),
    owner_id: String(memberId),
    due_date: "2026-12-10",
    secondary_use: "ask",
    description: "",
    credit_text: "",
    rights_memo: "",
    deliverable_url: "",
    release_id: "",
    song_id: "",
  });
  return { admin, member, vendorId, memberId, commissionId: idFrom(res) };
}

const status = (id: number) => one<{ status: string }>("SELECT status FROM commissions WHERE id = ?", id).status;

describe("取引先", () => {
  it("役割とリンクを保存し、知らない役割は捨てる", async () => {
    const { vendorId } = await setup();
    expect(raw.prepare("SELECT role FROM vendor_roles WHERE vendor_id = ? ORDER BY role").all(vendorId)).toEqual([{ role: "design" }, { role: "illustration" }]);
    expect(raw.prepare("SELECT label, url FROM vendor_links").all()).toEqual([{ label: "サイト", url: "https://example.test/a" }]);
  });

  it("javascript: のリンクは保存しない", async () => {
    const m = await login("2002");
    await post(m, "/vendors/new", { name: "悪い", link_label: ["x"], link_url: ["javascript:alert(1)"] });
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM vendors").n).toBe(0);
  });

  it("楽曲の担当者に取引先を選べる", async () => {
    const { admin, vendorId } = await setup();
    const r = await post(admin, "/releases/new", { title: "架空アルバム", step_name: ["編曲"], step_days: [""] });
    const releaseId = idFrom(r);
    await post(admin, `/releases/${releaseId}/songs`, { title: "曲1" });
    const song = one<{ id: number }>("SELECT id FROM songs");
    await post(admin, `/songs/${song.id}/edit`, { title: "曲1", credit_role: ["イラスト"], credit_person: [`v:${vendorId}`] });
    expect(raw.prepare("SELECT role, vendor_id, user_id FROM song_credits").all()).toEqual([{ role: "イラスト", vendor_id: vendorId, user_id: null }]);
    const html = await (await get(admin, `/vendors/${vendorId}`)).text();
    expect(html).toContain("曲1");
  });
});

describe("外注依頼のステータス", () => {
  it("進めるたびに操作ログに残り、納品日と検収日が入る", async () => {
    const { member, commissionId: id } = await setup();
    await post(member, `/commissions/${id}/status`, { status: "agreed" });
    await post(member, `/commissions/${id}/status`, { status: "in_progress" });
    await post(member, `/commissions/${id}/status`, { status: "delivered", date: "2026-12-05" });
    await post(member, `/commissions/${id}/status`, { status: "accepted", date: "2026-12-06" });
    expect(one("SELECT status, delivered_on, accepted_on FROM commissions WHERE id = ?", id)).toEqual({ status: "accepted", delivered_on: "2026-12-05", accepted_on: "2026-12-06" });
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'commission' AND action = 'status' AND entity_id = ?", id).n).toBe(4);
    const html = await (await get(member, `/commissions/${id}`)).text();
    expect(html).toContain("納品済から検収済に変更"); // 履歴は詳細画面に出る
  });

  it("日付のない納品と、理由のないキャンセルは断る", async () => {
    const { member, commissionId: id } = await setup();
    await post(member, `/commissions/${id}/status`, { status: "agreed" });
    await post(member, `/commissions/${id}/status`, { status: "in_progress" });
    await post(member, `/commissions/${id}/status`, { status: "delivered" });
    expect(status(id)).toBe("in_progress");
    await post(member, `/commissions/${id}/status`, { status: "cancelled", reason: "" });
    expect(status(id)).toBe("in_progress");
    await post(member, `/commissions/${id}/status`, { status: "cancelled", reason: "予定が合わなくなった" });
    expect(one("SELECT status, cancelled_from, cancel_reason FROM commissions WHERE id = ?", id)).toEqual({
      status: "cancelled",
      cancelled_from: "in_progress",
      cancel_reason: "予定が合わなくなった",
    });
  });

  it("キャンセルを戻せるのは管理者だけで、キャンセルする前のステータスに戻る", async () => {
    const { admin, member, commissionId: id } = await setup();
    await post(member, `/commissions/${id}/status`, { status: "agreed" });
    await post(member, `/commissions/${id}/status`, { status: "cancelled", reason: "x" });
    await post(member, `/commissions/${id}/status`, { status: "agreed" });
    expect(status(id)).toBe("cancelled");
    await post(admin, `/commissions/${id}/status`, { status: "agreed" });
    expect(one("SELECT status, cancelled_from FROM commissions WHERE id = ?", id)).toEqual({ status: "agreed", cancelled_from: null });
  });
});

describe("支払い", () => {
  async function accepted() {
    const s = await setup();
    const id = s.commissionId;
    await post(s.member, `/commissions/${id}/status`, { status: "agreed" });
    await post(s.member, `/commissions/${id}/status`, { status: "in_progress" });
    await post(s.member, `/commissions/${id}/status`, { status: "delivered", date: "2026-12-05" });
    await post(s.member, `/commissions/${id}/status`, { status: "accepted", date: "2026-12-06" });
    return s;
  }

  it("メンバーも支払いの項目を入れられ、操作ログに残る", async () => {
    const { member, commissionId: id } = await setup();
    const html = await (await get(member, `/commissions/${id}`)).text();
    expect(html).toContain(`/commissions/${id}/payment`);
    await post(member, `/commissions/${id}/payment`, { amount: "50000", payment_due_date: "2026-12-31", paid_on: "", memo: "" });
    expect(one("SELECT amount, payment_due_date FROM commission_payments WHERE commission_id = ?", id)).toEqual({ amount: 50000, payment_due_date: "2026-12-31" });
    expect(one("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'commission' AND entity_id = ? AND summary LIKE '%支払い%'", id)).toEqual({ n: 1 });
  });

  it("メンバーも、金額と支払日が入っていれば支払済にできる", async () => {
    const { member, commissionId: id } = await accepted();
    await post(member, `/commissions/${id}/status`, { status: "paid" });
    expect(status(id)).toBe("accepted");
    await post(member, `/commissions/${id}/payment`, { amount: "50000", payment_due_date: "", paid_on: "2026-12-20", memo: "" });
    await post(member, `/commissions/${id}/status`, { status: "paid" });
    expect(status(id)).toBe("paid");
  });

  it("管理者は、金額と支払日が入っていれば支払済にできる", async () => {
    const { admin, commissionId: id } = await accepted();
    await post(admin, `/commissions/${id}/status`, { status: "paid" });
    expect(status(id)).toBe("accepted");
    await post(admin, `/commissions/${id}/payment`, { amount: "50000", payment_due_date: "2026-12-31", paid_on: "2026-12-20", memo: "" });
    expect(one("SELECT amount, payment_due_date, paid_on FROM commission_payments WHERE commission_id = ?", id)).toEqual({
      amount: 50000,
      payment_due_date: "2026-12-31",
      paid_on: "2026-12-20",
    });
    await post(admin, `/commissions/${id}/status`, { status: "paid" });
    expect(status(id)).toBe("paid");
  });

  it("メンバーも金額を見られる", async () => {
    const { admin, member, commissionId: id } = await setup();
    await post(admin, `/commissions/${id}/payment`, { amount: "12345", payment_due_date: "", paid_on: "", memo: "" });
    expect(await (await get(member, `/commissions/${id}`)).text()).toContain('value="12345"');
    expect(await (await get(member, "/commissions")).text()).toContain("12,345円");
  });

  it("小数や負の金額は断る", async () => {
    const { admin, commissionId: id } = await setup();
    await post(admin, `/commissions/${id}/payment`, { amount: "100.5", payment_due_date: "", paid_on: "", memo: "" });
    await post(admin, `/commissions/${id}/payment`, { amount: "-1", payment_due_date: "", paid_on: "", memo: "" });
    expect(one("SELECT amount FROM commission_payments WHERE commission_id = ?", id)).toEqual({ amount: null });
  });
});

describe("タスク一覧への納期の表示", () => {
  it("合意から納品までのあいだだけ、窓口のタスク一覧に出す", async () => {
    const { member, commissionId: id } = await setup();
    const has = async () => (await (await get(member, "/tasks")).text()).includes(`/commissions/${id}"`);
    expect(await has()).toBe(false); // 打診中
    await post(member, `/commissions/${id}/status`, { status: "agreed" });
    expect(await has()).toBe(true);
    await post(member, `/commissions/${id}/status`, { status: "in_progress" });
    expect(await has()).toBe(true);
    await post(member, `/commissions/${id}/status`, { status: "delivered", date: "2026-12-05" });
    expect(await has()).toBe(false);
  });

  it("楽曲に紐づけた依頼は、作品の楽曲の欄に納期が出る", async () => {
    const { admin, vendorId } = await setup();
    const releaseId = idFrom(await post(admin, "/releases/new", { title: "架空アルバム", step_name: ["編曲"], step_days: [""] }));
    await post(admin, `/releases/${releaseId}/songs`, { title: "曲1" });
    const song = one<{ id: number }>("SELECT id FROM songs");
    const id = idFrom(await post(admin, "/commissions/new", { title: "ゲスト歌唱", vendor_id: String(vendorId), song_id: String(song.id), release_id: "", due_date: "2027-01-10" }));
    expect(one("SELECT release_id, song_id FROM commissions WHERE id = ?", id)).toEqual({ release_id: releaseId, song_id: song.id });
    await post(admin, `/commissions/${id}/status`, { status: "agreed" });
    const html = await (await get(admin, `/releases/${releaseId}`)).text();
    expect(html).toContain('class="ext"');
    expect(html).toContain("ゲスト歌唱");
  });
});

describe("削除と復元", () => {
  it("依頼を消すと一覧から消え、管理者が戻せる", async () => {
    const { admin, member, commissionId: id } = await setup();
    await post(member, `/commissions/${id}/delete`, {});
    expect((await get(member, `/commissions/${id}`)).status).toBe(404);
    await post(admin, `/admin/trash/commission/${id}/restore`, {});
    expect((await get(member, `/commissions/${id}`)).status).toBe(200);
  });
});
