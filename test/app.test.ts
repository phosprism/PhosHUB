// 画面を通した結合テスト。開発用ログインでセッションを作り、index.tsx のアプリにリクエストを送る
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
  env = {
    DB: fake.d1,
    SESSION_SECRET: "test-session-secret-0123456789abcdef",
    AUTH_MODE: "dev",
    PHOSSSO_REDIRECT_URI: `${ORIGIN}/auth/callback`,
    // テスト用の架空の ID
    ADMIN_DISCORD_IDS: "1001",
  };
});

type Agent = { cookie: string; csrf: string };

async function login(sub: string, name = `user${sub}`): Promise<Agent> {
  const res = await app.request(`${ORIGIN}/dev/login?sub=${sub}&name=${encodeURIComponent(name)}`, {}, env);
  expect(res.status).toBe(303);
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  const html = await (await app.request(`${ORIGIN}/me`, { headers: { Cookie: cookie } }, env)).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";
  expect(csrf).not.toBe("");
  return { cookie, csrf };
}

function get(a: Agent, path: string) {
  return app.request(`${ORIGIN}${path}`, { headers: { Cookie: a.cookie } }, env);
}

function post(a: Agent, path: string, fields: Record<string, string | string[]>, opts: { csrf?: string; origin?: string } = {}) {
  const body = new URLSearchParams();
  body.set("_csrf", opts.csrf ?? a.csrf);
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  return app.request(
    `${ORIGIN}${path}`,
    { method: "POST", body, headers: { Cookie: a.cookie, Origin: opts.origin ?? ORIGIN, "Content-Type": "application/x-www-form-urlencoded" } },
    env,
  );
}

function count(sql: string, ...args: (string | number)[]) {
  return (raw.prepare(sql).get(...args) as { n: number }).n;
}

async function createRelease(a: Agent) {
  const res = await post(a, "/releases/new", {
    title: "架空アルバム",
    submission_deadline: "2027-04-20",
    buffer_days: "3",
    step_name: ["作曲・編曲", "録音", "ミックス", "マスタリング", ""],
    step_days: ["21", "14", "10", "7", ""],
    task_title: ["ジャケット", ""],
    task_days: ["30", ""],
  });
  expect(res.status).toBe(303);
  return Number(/\/releases\/(\d+)/.exec(res.headers.get("location") ?? "")?.[1]);
}

describe("ログインとセッション", () => {
  it("ログインしていなければ、メンバー専用の案内を出す", async () => {
    const html = await (await app.request(`${ORIGIN}/`, {}, env)).text();
    expect(html).toContain("メンバー専用");
  });

  it("ADMIN_DISCORD_IDS の人は管理者として登録され、ほかの人はメンバーになる", async () => {
    await login("1001");
    await login("2002");
    expect(raw.prepare("SELECT discord_id, role FROM users ORDER BY id").all()).toEqual([
      { discord_id: "1001", role: "admin" },
      { discord_id: "2002", role: "member" },
    ]);
  });

  it("利用を止めた人は、セッションが残っていても次のリクエストから断る", async () => {
    const a = await login("2002");
    raw.prepare("UPDATE users SET disabled_at = '2026-12-01T00:00:00Z' WHERE discord_id = '2002'").run();
    const res = await get(a, "/tasks");
    expect(res.status).toBe(403);
  });

  it("本番の URL(https)では、AUTH_MODE=dev でも開発用ログインを使えない", async () => {
    env.PHOSSSO_REDIRECT_URI = "https://hub.example.test/auth/callback";
    const res = await app.request(`${ORIGIN}/dev/login?sub=1001`, {}, env);
    expect(res.status).toBe(404);
  });
});

describe("セキュリティヘッダー", () => {
  it("style 属性は許し、<style> 要素とインラインのスクリプトは許さない", async () => {
    const a = await login("1001");
    const csp = (await get(a, "/")).headers.get("content-security-policy") ?? "";
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' https://fonts.googleapis.com;");
    expect(csp).toContain("script-src 'self';");
  });
});

describe("CSRF", () => {
  it("トークンが違う POST は断る", async () => {
    const a = await login("1001");
    const res = await post(a, "/releases/new", { title: "x" }, { csrf: "wrong" });
    expect(res.status).toBe(403);
    expect(count("SELECT COUNT(*) AS n FROM releases")).toBe(0);
  });
  it("別のオリジンからの POST は断る", async () => {
    const a = await login("1001");
    const res = await post(a, "/releases/new", { title: "x" }, { origin: "https://evil.example.test" });
    expect(res.status).toBe(403);
    expect(count("SELECT COUNT(*) AS n FROM releases")).toBe(0);
  });
});

describe("制作進行", () => {
  it("作品を作ると、工程と作品タスクができ、操作ログが残る", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    expect(count("SELECT COUNT(*) AS n FROM release_steps WHERE release_id = ?", id)).toBe(4);
    expect(raw.prepare("SELECT title, due_date FROM tasks WHERE release_id = ?").all(id)).toEqual([{ title: "ジャケット", due_date: "2027-03-21" }]);
    expect(count("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'release' AND action = 'create' AND entity_id = ?", id)).toBe(1);
  });

  it("楽曲を足すと、工程の数だけタスクが提案日つきでできる", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "架空の曲", track_no: "1" });
    const dates = raw.prepare("SELECT t.due_date AS d FROM tasks t JOIN release_steps s ON s.id = t.step_id ORDER BY s.sort_order").all() as { d: string }[];
    expect(dates.map((r) => r.d)).toEqual(["2027-03-17", "2027-03-31", "2027-04-10", "2027-04-17"]);
    const html = await (await get(a, `/releases/${id}`)).text();
    expect(html).toContain("架空の曲");
  });

  it("手で決めた締切は見直しで変わらず、自動に戻すと提案日になる", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "架空の曲" });
    const task = raw.prepare("SELECT t.id FROM tasks t JOIN release_steps s ON s.id = t.step_id WHERE s.sort_order = 4").get() as { id: number };
    await post(a, `/tasks/${task.id}`, { due_date: "2027-04-01", assignee_id: "", memo: "", ref_url: "" });
    expect(raw.prepare("SELECT due_date, due_date_manual FROM tasks WHERE id = ?").get(task.id)).toEqual({ due_date: "2027-04-01", due_date_manual: 1 });

    // 入稿締切を変えて見直す
    await post(a, `/releases/${id}/edit`, { title: "架空アルバム", submission_deadline: "2027-05-20", buffer_days: "3" });
    const all = (raw.prepare("SELECT id FROM tasks WHERE release_id = ?").all(id) as { id: number }[]).map((r) => String(r.id));
    await post(a, `/releases/${id}/schedule`, { apply: all });
    expect(raw.prepare("SELECT due_date FROM tasks WHERE id = ?").get(task.id)).toEqual({ due_date: "2027-04-01" });
    // 自動の締切は新しい入稿締切(2027-05-20、余裕3日)から逆算し直される
    const auto = raw.prepare("SELECT due_date AS d FROM tasks WHERE release_id = ? AND due_date_manual = 0 ORDER BY due_date").all(id) as { d: string }[];
    expect(auto.map((r) => r.d)).toEqual(["2027-04-16", "2027-04-20", "2027-04-30", "2027-05-10"]);

    await post(a, `/tasks/${task.id}/auto-due`, {});
    expect(raw.prepare("SELECT due_date, due_date_manual FROM tasks WHERE id = ?").get(task.id)).toEqual({ due_date: "2027-05-17", due_date_manual: 0 });
  });

  it("表にないステータス遷移は断り、完了すると完了日時が入る", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    const task = raw.prepare("SELECT id FROM tasks WHERE release_id = ?").get(id) as { id: number };
    await post(a, `/tasks/${task.id}/status`, { status: "done" });
    expect(raw.prepare("SELECT status FROM tasks WHERE id = ?").get(task.id)).toEqual({ status: "todo" });
    await post(a, `/tasks/${task.id}/status`, { status: "doing" });
    await post(a, `/tasks/${task.id}/status`, { status: "done" });
    const row = raw.prepare("SELECT status, completed_at FROM tasks WHERE id = ?").get(task.id) as { status: string; completed_at: string | null };
    expect(row.status).toBe("done");
    expect(row.completed_at).not.toBeNull();
    expect(count("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'task' AND action = 'status' AND entity_id = ?", task.id)).toBe(2);
  });

  it("作品を消すと子も同じ時刻で消え、管理者が戻すとまとめて戻る", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "架空の曲" });
    await post(a, `/releases/${id}/delete`, {});
    expect(count("SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL")).toBe(0);
    expect(count("SELECT COUNT(DISTINCT deleted_at) AS n FROM (SELECT deleted_at FROM tasks UNION ALL SELECT deleted_at FROM songs UNION ALL SELECT deleted_at FROM releases)")).toBe(1);
    expect((await get(a, `/releases/${id}`)).status).toBe(404);

    await post(a, `/admin/trash/release/${id}/restore`, {});
    expect(count("SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL")).toBe(5);
    expect(count("SELECT COUNT(*) AS n FROM songs WHERE deleted_at IS NULL")).toBe(1);
  });

  it("工程を消してから戻すと、その間に足した楽曲の分もタスクができる", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "曲1" });
    const step = raw.prepare("SELECT id FROM release_steps WHERE release_id = ? AND sort_order = 2").get(id) as { id: number };
    await post(a, `/releases/${id}/steps`, { op: "delete", step: String(step.id) });
    await post(a, `/releases/${id}/songs`, { title: "曲2" });
    expect(count("SELECT COUNT(*) AS n FROM tasks WHERE song_id IS NOT NULL AND deleted_at IS NULL")).toBe(6);
    await post(a, `/admin/trash/step/${step.id}/restore`, {});
    expect(count("SELECT COUNT(*) AS n FROM tasks WHERE song_id IS NOT NULL AND deleted_at IS NULL")).toBe(8);
  });

  it("楽曲 × 工程のタスクは単独で削除できない", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "曲1" });
    const t = raw.prepare("SELECT id FROM tasks WHERE song_id IS NOT NULL").get() as { id: number };
    await post(a, `/tasks/${t.id}/delete`, {});
    expect(count("SELECT COUNT(*) AS n FROM tasks WHERE id = ? AND deleted_at IS NULL", t.id)).toBe(1);
  });

  it("工程と作品タスクの締切を日付で決められる", async () => {
    const a = await login("1001");
    const res = await post(a, "/releases/new", {
      title: "日付で決める作品",
      submission_deadline: "",
      buffer_days: "0",
      step_name: ["編曲", "ミックス"],
      step_days: ["10", "5"],
      step_due: ["", "2027-02-01"],
      task_title: ["ジャケット"],
      task_days: [""],
      task_due: ["2027-01-15"],
    });
    const id = Number(/\/releases\/(\d+)/.exec(res.headers.get("location") ?? "")?.[1]);
    expect(raw.prepare("SELECT title, due_date, due_date_manual FROM tasks WHERE release_id = ?").all(id)).toEqual([{ title: "ジャケット", due_date: "2027-01-15", due_date_manual: 1 }]);
    await post(a, `/releases/${id}/songs`, { title: "曲1", track_no: "1" });
    const dates = raw.prepare("SELECT t.due_date AS d FROM tasks t JOIN release_steps s ON s.id = t.step_id WHERE t.release_id = ? ORDER BY s.sort_order").all(id) as { d: string }[];
    expect(dates.map((r) => r.d)).toEqual(["2027-01-27", "2027-02-01"]);
  });

  it("原曲だけで楽曲を追加でき、曲名は「曲名未定」と出す", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "", track_no: "1", orig_work: "架空の原作", orig_title: "架空の原曲" });
    expect(raw.prepare("SELECT s.title, o.original_work, o.original_title FROM songs s JOIN song_originals o ON o.song_id = s.id WHERE s.release_id = ?").all(id)).toEqual([
      { title: "", original_work: "架空の原作", original_title: "架空の原曲" },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM tasks WHERE release_id = ? AND song_id IS NOT NULL", id)).toBe(4);
    const html = await (await get(a, `/releases/${id}`)).text();
    expect(html).toContain("曲名未定");
    expect(await (await get(a, "/tasks?assignee=all")).text()).toContain("曲名未定");
  });

  it("曲名も原曲名もないときは楽曲を追加しない", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "", track_no: "1", orig_work: "架空の原作", orig_title: "" });
    await post(a, `/releases/${id}/songs`, { title: "", track_no: "1", orig_work: "", orig_title: "" });
    expect(count("SELECT COUNT(*) AS n FROM songs WHERE release_id = ?", id)).toBe(0);
  });

  it("楽曲の原曲と担当者を保存する", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    await post(a, `/releases/${id}/songs`, { title: "曲1" });
    const song = raw.prepare("SELECT id FROM songs").get() as { id: number };
    const me = raw.prepare("SELECT id FROM users WHERE discord_id = '1001'").get() as { id: number };
    await post(a, `/songs/${song.id}/edit`, {
      title: "曲1",
      track_no: "1",
      orig_work: ["架空の原作", ""],
      orig_title: ["架空の原曲", ""],
      credit_role: ["編曲", ""],
      credit_person: [`u:${me.id}`, ""],
      memo: "",
    });
    expect(raw.prepare("SELECT original_work, original_title FROM song_originals").all()).toEqual([{ original_work: "架空の原作", original_title: "架空の原曲" }]);
    expect(raw.prepare("SELECT role, user_id FROM song_credits").all()).toEqual([{ role: "編曲", user_id: me.id }]);
  });
});

describe("管理者だけの画面", () => {
  it("メンバーは管理の画面を開けず、POST も断る", async () => {
    const m = await login("2002");
    for (const p of ["/admin/members", "/admin/tools", "/admin/audit", "/admin/trash"]) expect((await get(m, p)).status, p).toBe(403);
    const res = await post(m, "/admin/tools", { name: "x", url: "https://x.example.test", sort_order: "1" });
    expect(res.status).toBe(403);
    expect(count("SELECT COUNT(*) AS n FROM tools WHERE name = 'x'")).toBe(0);
  });

  it("管理者はツールを足せる", async () => {
    const a = await login("1001");
    await post(a, "/admin/tools", { name: "架空ツール", url: "https://tool.example.test", description: "", sort_order: "40" });
    expect(count("SELECT COUNT(*) AS n FROM tools WHERE name = '架空ツール'")).toBe(1);
  });

  it("javascript: の URL はツールに登録しない", async () => {
    const a = await login("1001");
    await post(a, "/admin/tools", { name: "悪い", url: "javascript:alert(1)", sort_order: "1" });
    expect(count("SELECT COUNT(*) AS n FROM tools WHERE name = '悪い'")).toBe(0);
  });

  it("管理者はメンバーの利用を止められるが、最後の管理者は降格できない", async () => {
    env.ADMIN_DISCORD_IDS = "";
    const a = await login("1001");
    raw.prepare("UPDATE users SET role = 'admin' WHERE discord_id = '1001'").run();
    await login("2002");
    const m = raw.prepare("SELECT id FROM users WHERE discord_id = '2002'").get() as { id: number };
    await post(a, `/admin/members/${m.id}/disable`, {});
    expect(count("SELECT COUNT(*) AS n FROM users WHERE id = ? AND disabled_at IS NOT NULL", m.id)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_type = 'member'")).toBe(1);

    const me = raw.prepare("SELECT id FROM users WHERE discord_id = '1001'").get() as { id: number };
    await post(a, `/admin/members/${me.id}/role`, { role: "member" });
    expect(raw.prepare("SELECT role FROM users WHERE id = ?").get(me.id)).toEqual({ role: "admin" });
  });
});

describe("操作ログ", () => {
  it("データの変更と同じ batch で書くので、失敗したら両方とも残らない", async () => {
    const a = await login("1001");
    const id = await createRelease(a);
    // tasks の CHECK に反する状態を作り、楽曲の追加を失敗させる
    raw.exec("CREATE TRIGGER fail_task BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT, 'test'); END");
    const before = count("SELECT COUNT(*) AS n FROM audit_logs");
    const res = await post(a, `/releases/${id}/songs`, { title: "失敗する曲" });
    expect(res.status).toBe(500);
    expect(count("SELECT COUNT(*) AS n FROM songs")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM audit_logs")).toBe(before);
  });
});
