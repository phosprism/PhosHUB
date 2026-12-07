// 通知の作成、毎朝の cron、お知らせの画面、ホーム(DESIGN.md 3.1、3.5)
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";
import type { Env } from "../src/env";
import { runDueNotifications } from "../src/services/notify";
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
const all = (sql: string, ...args: (string | number)[]) => raw.prepare(sql).all(...args);
const idFrom = (res: Response) => Number(/\/(\d+)$/.exec(res.headers.get("location") ?? "")?.[1]);
const uid = (sub: string) => one<{ id: number }>("SELECT id FROM users WHERE discord_id = ?", sub).id;

async function setup() {
  const admin = await login("1001");
  const member = await login("2002");
  const releaseId = idFrom(await post(admin, "/releases/new", { title: "架空アルバム", submission_deadline: "2027-03-01", step_name: ["編曲"], step_days: [""] }));
  return { admin, member, adminId: uid("1001"), memberId: uid("2002"), releaseId };
}

describe("担当になったときの通知", () => {
  it("ほかの人を担当にすると、その人に届く。自分を選んだときは届かない", async () => {
    const { admin, memberId, adminId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "ジャケット", assignee_id: String(memberId) });
    await post(admin, `/releases/${releaseId}/tasks`, { title: "告知", assignee_id: String(adminId) });
    const taskId = one<{ id: number }>("SELECT id FROM tasks WHERE title = 'ジャケット'").id;
    expect(all("SELECT user_id, kind, title, link FROM notifications")).toEqual([
      { user_id: memberId, kind: "assigned", title: "タスク「ジャケット」の担当になりました", link: `/tasks/${taskId}` },
    ]);
  });

  it("担当を変えたときと、アクションアイテムでも届く", async () => {
    const { admin, member, memberId, adminId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "告知" });
    const taskId = one<{ id: number }>("SELECT id FROM tasks WHERE title = '告知'").id;
    await post(admin, `/tasks/${taskId}`, { title: "告知", assignee_id: String(memberId), due_date: "", days_before_deadline: "", memo: "", ref_url: "" });
    // 担当が変わらない保存では、もう一度は届かない
    await post(admin, `/tasks/${taskId}`, { title: "告知", assignee_id: String(memberId), due_date: "", days_before_deadline: "", memo: "メモ", ref_url: "" });
    await post(member, "/action-items", { content: "日程を決める", assignee_id: String(adminId), back: "/action-items" });
    const aid = one<{ id: number }>("SELECT id FROM action_items").id;
    expect(all("SELECT user_id, link FROM notifications ORDER BY id")).toEqual([
      { user_id: memberId, link: `/tasks/${taskId}` },
      { user_id: adminId, link: `/action-items/${aid}` },
    ]);
  });

  it("外注依頼の窓口になったときと、納品されたときに窓口へ届く", async () => {
    const { admin, memberId } = await setup();
    const vendorId = idFrom(await post(admin, "/vendors/new", { name: "架空イラストレーター", contact: "", memo: "" }));
    const id = idFrom(await post(admin, "/commissions/new", { title: "ジャケット", vendor_id: String(vendorId), owner_id: String(memberId), due_date: "2026-12-20", secondary_use: "ask" }));
    await post(admin, `/commissions/${id}/status`, { status: "agreed" });
    await post(admin, `/commissions/${id}/status`, { status: "in_progress" });
    await post(admin, `/commissions/${id}/status`, { status: "delivered", date: "2026-12-05" });
    expect(all("SELECT user_id, kind, link FROM notifications ORDER BY id")).toEqual([
      { user_id: memberId, kind: "assigned", link: `/commissions/${id}` },
      { user_id: memberId, kind: "delivered", link: `/commissions/${id}` },
    ]);
  });
});

describe("毎朝の締切の通知", () => {
  it("3日以内と期限切れを作り、2回動かしても二重に作らない", async () => {
    const { admin, member, memberId, releaseId } = await setup();
    raw.prepare("UPDATE releases SET status = 'production' WHERE id = ?").run(releaseId);
    await post(admin, `/releases/${releaseId}/tasks`, { title: "近い", assignee_id: String(memberId), due_date: "2026-12-10" });
    await post(admin, `/releases/${releaseId}/tasks`, { title: "過ぎた", assignee_id: String(memberId), due_date: "2026-12-01" });
    await post(admin, `/releases/${releaseId}/tasks`, { title: "まだ先", assignee_id: String(memberId), due_date: "2026-12-20" });
    await post(admin, `/releases/${releaseId}/tasks`, { title: "担当なし", due_date: "2026-12-08" });
    await post(member, "/action-items", { content: "見積もり", assignee_id: String(memberId), due_date: "2026-12-09", back: "/action-items" });
    raw.prepare("DELETE FROM notifications").run();

    const now = new Date("2026-12-07T00:07:00Z"); // 日本時間 9:07
    expect(await runDueNotifications(env.DB, now)).toBe(3);
    expect(await runDueNotifications(env.DB, now)).toBe(0);
    expect(all("SELECT kind, title FROM notifications ORDER BY dedupe_key")).toEqual([
      { kind: "due_soon", title: "「見積もり」の締切は 12/9(水) です" },
      { kind: "due_soon", title: "「近い」の締切は 12/10(木) です" },
      { kind: "overdue", title: "「過ぎた」の締切(12/1(火))を過ぎています" },
    ]);
    // 期限を過ぎたら、締切が近いとは別に期限切れを1回だけ出す(「近い」と「見積もり」。「過ぎた」は出し済み)
    expect(await runDueNotifications(env.DB, new Date("2026-12-11T00:07:00Z"))).toBe(2);
    expect(await runDueNotifications(env.DB, new Date("2026-12-12T00:07:00Z"))).toBe(0);
  });

  it("完了したもの、利用を止めた人、企画中・制作中でない作品のタスクには出さない", async () => {
    const { admin, memberId, releaseId } = await setup();
    raw.prepare("UPDATE releases SET status = 'production' WHERE id = ?").run(releaseId);
    await post(admin, `/releases/${releaseId}/tasks`, { title: "済み", assignee_id: String(memberId), due_date: "2026-12-08" });
    raw.prepare("UPDATE tasks SET status = 'done' WHERE title = '済み'").run();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "止めた人", assignee_id: String(memberId), due_date: "2026-12-08" });
    raw.prepare("UPDATE users SET disabled_at = '2026-12-01T00:00:00Z' WHERE id = ?").run(memberId);
    const adminId = uid("1001");
    const other = idFrom(await post(admin, "/releases/new", { title: "頒布済み", step_name: [""], step_days: [""] }));
    raw.prepare("UPDATE releases SET status = 'released' WHERE id = ?").run(other);
    await post(admin, `/releases/${other}/tasks`, { title: "古い", assignee_id: String(adminId), due_date: "2026-12-08" });
    raw.prepare("DELETE FROM notifications").run();
    expect(await runDueNotifications(env.DB, new Date("2026-12-07T00:07:00Z"))).toBe(0);
  });
});

describe("お知らせの画面", () => {
  it("開くと既読にしてリンク先へ移る。ほかの人の通知は開けない", async () => {
    const { admin, member, memberId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "ジャケット", assignee_id: String(memberId) });
    const n = one<{ id: number; link: string }>("SELECT id, link FROM notifications");
    expect(await (await get(member, "/")).text()).toContain('class="bell-count">1<');
    const denied = await post(admin, `/notifications/${n.id}/read`, {});
    expect(denied.status).toBe(404);
    const res = await post(member, `/notifications/${n.id}/read`, {});
    expect(res.headers.get("location")).toBe(n.link);
    expect(one<{ read_at: string | null }>("SELECT read_at FROM notifications").read_at).not.toBeNull();
    expect(await (await get(member, "/")).text()).not.toContain("bell-count");
  });

  it("すべて既読にできる", async () => {
    const { admin, member, memberId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "a", assignee_id: String(memberId) });
    await post(admin, `/releases/${releaseId}/tasks`, { title: "b", assignee_id: String(memberId) });
    await post(member, "/notifications/read-all", {});
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL").n).toBe(0);
  });

  it("どの画面にもベルから開くモーダルがあり、自分の通知だけを出す", async () => {
    const { admin, member, memberId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "ジャケット", assignee_id: String(memberId) });
    const page = await (await get(member, "/releases")).text();
    expect(page).toContain('data-dialog="notes-dialog"');
    expect(page).toContain('<dialog id="notes-dialog"');
    expect(page).toContain("タスク「ジャケット」の担当になりました");
    expect(await (await get(admin, "/releases")).text()).not.toContain("タスク「ジャケット」の担当になりました");
  });

  it("モーダルからすべて既読にしたら、開いていた画面に戻る。外のURLには戻さない", async () => {
    const { admin, member, memberId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "a", assignee_id: String(memberId) });
    const res = await post(member, "/notifications/read-all", { next: "/releases" });
    expect(res.headers.get("location")).toBe("/releases");
    const evil = await post(member, "/notifications/read-all", { next: "//evil.example" });
    expect(evil.headers.get("location")).toBe("/notifications");
  });
});

describe("ホーム", () => {
  it("自分のタスクとアクションアイテム、進行中の作品、対応待ちの外注、最近の決定事項、お知らせを出す", async () => {
    const { admin, member, memberId, releaseId } = await setup();
    await post(admin, `/releases/${releaseId}/tasks`, { title: "ジャケット", assignee_id: String(memberId), due_date: "2099-01-10" });
    await post(admin, "/action-items", { content: "見積もりを取る", assignee_id: String(memberId), back: "/action-items" });
    const vendorId = idFrom(await post(admin, "/vendors/new", { name: "架空マスタリング", contact: "", memo: "" }));
    const cid = idFrom(await post(admin, "/commissions/new", { title: "マスタリング", vendor_id: String(vendorId), due_date: "2026-01-01", secondary_use: "ask" }));
    await post(admin, `/commissions/${cid}/status`, { status: "agreed" });
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    await post(admin, "/decisions/new", { content: "価格は700円", decided_on: today });
    const html = await (await get(member, "/")).text();
    for (const s of ["ジャケット", "見積もりを取る", "架空アルバム", "納品待ち", "マスタリング", "価格は700円", "の担当になりました"]) expect(html).toContain(s);
  });
});
