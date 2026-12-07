// 楽曲タスク(工程のない、楽曲に付くタスク)の結合テスト(DESIGN.md 3.2)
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
const count = (sql: string, ...args: (string | number)[]) => one<{ n: number }>(`SELECT COUNT(*) AS n FROM (${sql})`, ...args).n;

async function setup() {
  const admin = await login("1001");
  const member = await login("2002");
  const memberId = one<{ id: number }>("SELECT id FROM users WHERE discord_id = '2002'").id;
  const releaseId = idFrom(await post(admin, "/releases/new", { title: "架空アルバム", submission_deadline: "2027-03-01", step_name: ["編曲"], step_days: ["10"] }));
  await post(admin, `/releases/${releaseId}/songs`, { title: "曲1" });
  const songId = one<{ id: number }>("SELECT id FROM songs").id;
  return { admin, member, memberId, releaseId, songId };
}

describe("楽曲タスク", () => {
  it("楽曲の画面から、担当者と日数を付けて追加できる。締切は入稿締切から逆算する", async () => {
    const { member, memberId, songId } = await setup();
    const res = await post(member, `/songs/${songId}/tasks`, { title: "歌詞カードの原稿", days_before_deadline: "7", assignee_id: String(memberId) });
    expect(res.headers.get("location")).toBe(`/songs/${songId}`);
    const t = one<Record<string, unknown>>("SELECT song_id, step_id, title, assignee_id, due_date, due_date_manual FROM tasks WHERE title = '歌詞カードの原稿'");
    expect(t).toEqual({ song_id: songId, step_id: null, title: "歌詞カードの原稿", assignee_id: memberId, due_date: "2027-02-22", due_date_manual: 0 });
    expect(await (await get(member, `/songs/${songId}`)).text()).toContain("歌詞カードの原稿");
    expect(count("SELECT * FROM audit_logs WHERE entity_type = 'task' AND action = 'create' AND summary LIKE '%歌詞カード%'")).toBe(1);
  });

  it("作品の画面でも楽曲を選んで追加できる。別の作品の楽曲は選べない", async () => {
    const { member, releaseId, songId, admin } = await setup();
    await post(member, `/releases/${releaseId}/tasks`, { title: "MV 用の素材", song_id: String(songId), due_date: "2027-02-01" });
    expect(one("SELECT song_id, due_date_manual FROM tasks WHERE title = 'MV 用の素材'")).toEqual({ song_id: songId, due_date_manual: 1 });
    const other = idFrom(await post(admin, "/releases/new", { title: "別の作品", step_name: [""], step_days: [""] }));
    await post(member, `/releases/${other}/tasks`, { title: "まちがい", song_id: String(songId) });
    expect(count("SELECT * FROM tasks WHERE title = 'まちがい'")).toBe(0);
    // 作品の画面の一覧に楽曲名つきで出る。マトリクスのセルには入らない
    const html = await (await get(member, `/releases/${releaseId}`)).text();
    expect(html).toContain("MV 用の素材");
  });

  it("名前を変えられ、削除できる。削除したら楽曲の画面に戻る", async () => {
    const { member, songId } = await setup();
    await post(member, `/songs/${songId}/tasks`, { title: "原稿" });
    const id = one<{ id: number }>("SELECT id FROM tasks WHERE title = '原稿'").id;
    await post(member, `/tasks/${id}`, { title: "歌詞の原稿", assignee_id: "", due_date: "", days_before_deadline: "", memo: "", ref_url: "" });
    expect(one<{ title: string }>("SELECT title FROM tasks WHERE id = ?", id).title).toBe("歌詞の原稿");
    const res = await post(member, `/tasks/${id}/delete`, {});
    expect(res.headers.get("location")).toBe(`/songs/${songId}`);
    expect(one<{ deleted_at: string | null }>("SELECT deleted_at FROM tasks WHERE id = ?", id).deleted_at).not.toBeNull();
  });

  it("楽曲 × 工程のタスクは、今までどおり削除できない", async () => {
    const { member, songId } = await setup();
    const step = one<{ id: number }>("SELECT id FROM tasks WHERE song_id = ? AND step_id IS NOT NULL", songId);
    await post(member, `/tasks/${step.id}/delete`, {});
    expect(one<{ deleted_at: string | null }>("SELECT deleted_at FROM tasks WHERE id = ?", step.id).deleted_at).toBeNull();
  });

  it("楽曲を消すと一緒に消え、楽曲を戻すと一緒に戻る", async () => {
    const { admin, songId } = await setup();
    await post(admin, `/songs/${songId}/tasks`, { title: "原稿" });
    await post(admin, `/songs/${songId}/delete`, {});
    expect(count("SELECT * FROM tasks WHERE deleted_at IS NULL")).toBe(0);
    // 楽曲が消えているあいだは、楽曲タスクだけを戻す行は出さない
    const trash = await (await get(admin, "/admin/trash")).text();
    expect(trash).not.toContain("原稿");
    await post(admin, `/admin/trash/song/${songId}/restore`, {});
    expect(count("SELECT * FROM tasks WHERE deleted_at IS NULL AND step_id IS NULL")).toBe(1);
    expect(count("SELECT * FROM tasks WHERE deleted_at IS NULL AND step_id IS NOT NULL")).toBe(1);
  });

  it("工程だけあって楽曲のないタスクは、データベースが受け付けない", async () => {
    const { releaseId } = await setup();
    const step = one<{ id: number }>("SELECT id FROM release_steps");
    expect(() =>
      raw.prepare("INSERT INTO tasks (release_id, step_id, created_at, updated_at) VALUES (?, ?, 'x', 'x')").run(releaseId, step.id),
    ).toThrow();
  });
});
