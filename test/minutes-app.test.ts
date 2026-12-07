// 会議・決定事項・アクションアイテムの結合テスト(DESIGN.md 3.4)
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
const all = (sql: string, ...args: (string | number)[]) => raw.prepare(sql).all(...args);
const idFrom = (res: Response) => Number(/\/(\d+)$/.exec(res.headers.get("location") ?? "")?.[1]);
const count = (sql: string, ...args: (string | number)[]) => one<{ n: number }>(`SELECT COUNT(*) AS n FROM (${sql})`, ...args).n;

async function decide(a: Agent, content: string, extra: Record<string, string | string[]> = {}) {
  return idFrom(await post(a, "/decisions/new", { content, decided_on: "2026-12-01", detail_md: "", tags: "", ...extra }));
}

describe("会議", () => {
  it("メンバーが会議を作り、参加者と議事録が残る", async () => {
    await login("1001");
    const member = await login("2002");
    const memberId = one<{ id: number }>("SELECT id FROM users WHERE discord_id = '2002'").id;
    const res = await post(member, "/meetings/new", { title: "架空の定例", held_on: "2026-12-01", attendee: [String(memberId), "9999"], agenda: "", guests: "", body_md: "## 決まったこと\n\n- 3曲にする" });
    const id = idFrom(res);
    expect(id).toBeGreaterThan(0);
    expect(all("SELECT user_id FROM meeting_attendees WHERE meeting_id = ?", id)).toEqual([{ user_id: memberId }]);
    const html = await (await get(member, `/meetings/${id}`)).text();
    expect(html).toContain("<h2>決まったこと</h2>");
    expect(count("SELECT * FROM audit_logs WHERE entity_type = 'meeting'")).toBe(1);
  });

  it("会議を消しても、決定事項とアクションアイテムは残る", async () => {
    const a = await login("1001");
    const mid = idFrom(await post(a, "/meetings/new", { title: "架空の会議", held_on: "2026-12-01" }));
    const did = await decide(a, "架空の決定", { meeting_id: String(mid) });
    await post(a, "/action-items", { content: "やること", meeting_id: String(mid), back: `/meetings/${mid}` });
    await post(a, `/meetings/${mid}/delete`, {});
    expect(one<{ deleted_at: string | null }>("SELECT deleted_at FROM decisions WHERE id = ?", did).deleted_at).toBeNull();
    expect(count("SELECT * FROM action_items WHERE deleted_at IS NULL")).toBe(1);
    expect((await get(a, `/decisions/${did}`)).status).toBe(200);
  });
});

describe("決定事項の変更と撤回", () => {
  it("置き換えは1回だけ。置き換えたものは変更済みになる", async () => {
    const a = await login("1001");
    const first = await decide(a, "500円にする");
    const second = idFrom(await post(a, `/decisions/${first}/supersede`, { kind: "change", content: "700円にする", decided_on: "2026-12-04" }));
    expect(second).not.toBe(first);
    expect(one("SELECT kind, supersedes_id FROM decisions WHERE id = ?", second)).toEqual({ kind: "change", supersedes_id: first });
    // 古いほうをもう一度置き換えることはできない
    const again = await post(a, `/decisions/${first}/supersede`, { kind: "revoke", content: "やめる", decided_on: "2026-12-05" });
    expect(again.headers.get("location")).toBe(`/decisions/${first}`);
    expect(count("SELECT * FROM decisions")).toBe(2);
    const html = await (await get(a, `/decisions/${first}`)).text();
    expect(html).toContain("変更済み");
  });

  it("撤回したものは、さらに置き換えられない", async () => {
    const a = await login("1001");
    const first = await decide(a, "特典を付ける");
    const rev = idFrom(await post(a, `/decisions/${first}/supersede`, { kind: "revoke", content: "特典をやめる", decided_on: "2026-12-04" }));
    await post(a, `/decisions/${rev}/supersede`, { kind: "change", content: "特典を戻す", decided_on: "2026-12-05" });
    expect(count("SELECT * FROM decisions")).toBe(2);
  });

  it("置き換えた側を消すと、前の決定事項がふたたび有効になる。置き換えられた側は消せない", async () => {
    const a = await login("1001");
    const first = await decide(a, "500円にする");
    const second = idFrom(await post(a, `/decisions/${first}/supersede`, { kind: "change", content: "700円にする", decided_on: "2026-12-04" }));
    await post(a, `/decisions/${first}/delete`, {});
    expect(one<{ deleted_at: string | null }>("SELECT deleted_at FROM decisions WHERE id = ?", first).deleted_at).toBeNull();
    const res = await post(a, `/decisions/${second}/delete`, {});
    expect(res.headers.get("location")).toBe(`/decisions/${first}`);
    const html = await (await get(a, "/decisions")).text();
    expect(html).toContain("500円にする");
    expect(html).not.toContain("700円にする");
  });

  it("削除した置き換えは、別の置き換えがあると復元できない", async () => {
    const a = await login("1001");
    const first = await decide(a, "500円にする");
    const second = idFrom(await post(a, `/decisions/${first}/supersede`, { kind: "change", content: "700円にする", decided_on: "2026-12-04" }));
    await post(a, `/decisions/${second}/delete`, {});
    await post(a, `/decisions/${first}/supersede`, { kind: "change", content: "600円にする", decided_on: "2026-12-05" });
    const trash = await get(a, "/admin/trash");
    expect(trash.status).toBe(200);
    expect(await trash.text()).toContain("700円にする");
    await post(a, `/admin/trash/decision/${second}/restore`, {});
    expect(one<{ deleted_at: string | null }>("SELECT deleted_at FROM decisions WHERE id = ?", second).deleted_at).not.toBeNull();
  });
});

describe("決定事項の検索", () => {
  it("キーワード、タグ、作品、期間、変更前を含めるかで絞り込める", async () => {
    const a = await login("1001");
    const releaseId = idFrom(await post(a, "/releases/new", { title: "架空アルバム", step_name: ["編曲"], step_days: [""] }));
    await decide(a, "ジャケットは横長にする", { tags: "ジャケット", release_id: String(releaseId), decided_on: "2026-11-01" });
    const old = await decide(a, "価格は500円", { tags: "価格", decided_on: "2026-12-01" });
    await post(a, `/decisions/${old}/supersede`, { kind: "change", content: "価格は700円", decided_on: "2026-12-10", tags: "価格" });

    const list = async (q: string) => (await (await get(a, `/decisions?${q}`)).text()).match(/class="title" href="\/decisions\/\d+">[^<]+/g)?.map((s) => s.replace(/.*>/, "")) ?? [];
    expect(await list("q=%E6%A8%AA%E9%95%B7")).toEqual(["ジャケットは横長にする"]);
    expect(await list(`tag=${encodeURIComponent("価格")}`)).toEqual(["価格は700円"]);
    expect(await list(`tag=${encodeURIComponent("価格")}&history=1`)).toEqual(["価格は700円", "価格は500円"]);
    expect(await list(`release=${releaseId}`)).toEqual(["ジャケットは横長にする"]);
    expect(await list("from=2026-12-05&to=2026-12-31")).toEqual(["価格は700円"]);
    // LIKE のワイルドカードは文字として扱う
    expect(await list("q=%25")).toEqual([]);
    // 作品の画面にも、有効なものが出る
    expect(await (await get(a, `/releases/${releaseId}`)).text()).toContain("ジャケットは横長にする");
  });
});

describe("アクションアイテム", () => {
  async function setup() {
    const a = await login("1001");
    const member = await login("2002");
    const memberId = one<{ id: number }>("SELECT id FROM users WHERE discord_id = '2002'").id;
    const releaseId = idFrom(await post(a, "/releases/new", { title: "架空アルバム", step_name: ["編曲"], step_days: [""] }));
    await post(member, "/action-items", { content: "告知文を書く", assignee_id: String(memberId), due_date: "2026-12-20", back: "/action-items" });
    const id = one<{ id: number }>("SELECT id FROM action_items").id;
    return { a, member, memberId, releaseId, id };
  }

  it("担当者は利用中のメンバーだけ。戻り先は画面内のパスだけ", async () => {
    const { member } = await setup();
    const res = await post(member, "/action-items", { content: "x", assignee_id: "9999", back: "https://evil.example/" });
    expect(res.headers.get("location")).toBe("/action-items");
    expect(count("SELECT * FROM action_items")).toBe(1);
  });

  it("完了と取り消しをメンバーが切り替えられ、操作ログに残る", async () => {
    const { member, id } = await setup();
    await post(member, `/action-items/${id}/status`, { status: "done" });
    expect(one<{ status: string }>("SELECT status FROM action_items WHERE id = ?", id).status).toBe("done");
    await post(member, `/action-items/${id}/status`, { status: "cancelled" });
    expect(one<{ status: string }>("SELECT status FROM action_items WHERE id = ?", id).status).toBe("done");
    expect(count("SELECT * FROM audit_logs WHERE entity_type = 'action_item' AND action = 'status'")).toBe(1);
  });

  it("タスクにすると、期限を手で決めた締切として作品タスクを作り、状態はタスクに従う", async () => {
    const { member, memberId, releaseId, id } = await setup();
    const res = await post(member, `/action-items/${id}/to-task`, { target: `r:${releaseId}` });
    const taskId = idFrom(res);
    expect(res.headers.get("location")).toBe(`/tasks/${taskId}`);
    expect(one("SELECT release_id, song_id, title, assignee_id, due_date, due_date_manual FROM tasks WHERE id = ?", taskId)).toEqual({
      release_id: releaseId,
      song_id: null,
      title: "告知文を書く",
      assignee_id: memberId,
      due_date: "2026-12-20",
      due_date_manual: 1,
    });
    expect(one<{ task_id: number }>("SELECT task_id FROM action_items WHERE id = ?", id).task_id).toBe(taskId);
    // 2回目は作らない。状態はここでは変えられない
    await post(member, `/action-items/${id}/to-task`, { target: `r:${releaseId}` });
    expect(count("SELECT * FROM tasks WHERE song_id IS NULL")).toBe(1);
    await post(member, `/action-items/${id}/status`, { status: "done" });
    expect(one<{ status: string }>("SELECT status FROM action_items WHERE id = ?", id).status).toBe("open");
    // タスクを完了にすると、未完了の一覧から消える
    raw.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(taskId);
    expect(await (await get(member, "/action-items?who=all&status=open")).text()).not.toContain("告知文を書く");
    expect(await (await get(member, "/action-items?who=all&status=done")).text()).toContain("告知文を書く");
  });

  it("楽曲を選ぶと、その楽曲の楽曲タスクになる", async () => {
    const { member, releaseId, id } = await setup();
    await post(member, `/releases/${releaseId}/songs`, { title: "曲1" });
    const song = one<{ id: number }>("SELECT id FROM songs");
    const taskId = idFrom(await post(member, `/action-items/${id}/to-task`, { target: `s:${song.id}` }));
    expect(one("SELECT release_id, song_id, step_id FROM tasks WHERE id = ?", taskId)).toEqual({ release_id: releaseId, song_id: song.id, step_id: null });
  });
});

