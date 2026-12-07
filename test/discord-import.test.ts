// Discord のサーバーからのメンバーの取り込み(DESIGN.md 2「メンバーの取り込み」)。ID と名前はすべて架空
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import type { Env } from "../src/env";
import { avatarUrl, importCandidates, leavers, memberName, type GuildMember, type GuildRole } from "../src/domain/discord";
import { createFakeD1 } from "./helpers/fake-d1";

const ORIGIN = "http://localhost";
const GUILD = "9000";

const member = (id: string, username: string, o: Partial<GuildMember> & { global_name?: string; bot?: boolean } = {}): GuildMember => ({
  user: { id, username, global_name: o.global_name ?? null, avatar: null, bot: o.bot },
  nick: o.nick ?? null,
  roles: o.roles ?? [],
});
const ROLES: GuildRole[] = [
  { id: GUILD, name: "@everyone", position: 0 },
  { id: "8001", name: "サークルメンバー", position: 2 },
  { id: "8002", name: "作曲", position: 3 },
];

describe("取り込む人と止める人の決め方", () => {
  it("名前はニックネーム、表示名、ユーザー名の順に使う", () => {
    expect(memberName(member("1", "kasou", { nick: "架空ニック", global_name: "架空表示" }))).toBe("架空ニック");
    expect(memberName(member("1", "kasou", { global_name: "架空表示" }))).toBe("架空表示");
    expect(memberName(member("1", "kasou"))).toBe("kasou");
  });

  it("アバターは形の正しいハッシュのときだけ URL にする", () => {
    const m = member("123", "a");
    expect(avatarUrl({ ...m, user: { ...m.user, avatar: "abc123" } })).toBe("https://cdn.discordapp.com/avatars/123/abc123.png");
    expect(avatarUrl({ ...m, user: { ...m.user, avatar: "../x" } })).toBe("");
  });

  it("bot を除き、登録の状態とロール名(上位から)を付ける", () => {
    const list = importCandidates(
      [member("1", "a", { roles: ["8001", "8002"] }), member("2", "b"), member("3", "c"), member("4", "bot", { bot: true })],
      ROLES,
      [
        { discord_id: "2", disabled_at: null },
        { discord_id: "3", disabled_at: "2026-12-01T00:00:00Z" },
      ],
    );
    expect(list.map((m) => [m.discordId, m.state, m.roles])).toEqual([
      ["1", "new", ["作曲", "サークルメンバー"]],
      ["2", "active", []],
      ["3", "disabled", []],
    ]);
  });

  it("サーバーにいない人を止める。初期の管理者、操作している本人、止めている人は除く", () => {
    const users = [
      { discord_id: "1", disabled_at: null },
      { discord_id: "2", disabled_at: null },
      { discord_id: "3", disabled_at: "2026-12-01T00:00:00Z" },
      { discord_id: "1001", disabled_at: null },
      { discord_id: "1002", disabled_at: null },
    ];
    expect(leavers(users, [member("1", "a")], ["1001"], "1002").map((u) => u.discord_id)).toEqual(["2"]);
  });
});

describe("取り込みの画面", () => {
  let env: Env;
  let raw: ReturnType<typeof createFakeD1>["raw"];
  let guildMembers: GuildMember[];
  let status: number;
  let calls: string[];

  beforeEach(() => {
    const fake = createFakeD1();
    raw = fake.raw;
    env = {
      DB: fake.d1,
      SESSION_SECRET: "test-session-secret-0123456789abcdef",
      AUTH_MODE: "dev",
      PHOSSSO_REDIRECT_URI: `${ORIGIN}/auth/callback`,
      ADMIN_DISCORD_IDS: "1001",
      DISCORD_BOT_TOKEN: "test-token",
      DISCORD_GUILD_ID: GUILD,
    };
    guildMembers = [member("1001", "admin"), member("2001", "kasou_a", { nick: "架空A", roles: ["8001"] }), member("2002", "kasou_b")];
    status = 200;
    calls = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${url} ${(init?.headers as Record<string, string>)?.Authorization}`);
      if (status !== 200) return new Response("{}", { status });
      if (url.endsWith(`/guilds/${GUILD}/roles`)) return Response.json(ROLES);
      if (url.includes(`/guilds/${GUILD}/members`)) return Response.json(guildMembers);
      return new Response("not found", { status: 404 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  type Agent = { cookie: string; csrf: string };
  async function login(sub: string): Promise<Agent> {
    const res = await app.request(`${ORIGIN}/dev/login?sub=${sub}&name=user${sub}`, {}, env);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
    const html = await (await app.request(`${ORIGIN}/me`, { headers: { Cookie: cookie } }, env)).text();
    return { cookie, csrf: /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? "" };
  }
  const get = (a: Agent, path: string) => app.request(`${ORIGIN}${path}`, { headers: { Cookie: a.cookie } }, env);
  function post(a: Agent, path: string, ids: string[]) {
    const body = new URLSearchParams({ _csrf: a.csrf });
    for (const id of ids) body.append("discord_id", id);
    return app.request(`${ORIGIN}${path}`, { method: "POST", body, headers: { Cookie: a.cookie, Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" } }, env);
  }
  const all = (sql: string) => raw.prepare(sql).all();

  it("サーバーのメンバーを並べ、選んだ未登録の人だけを登録する。bot のトークンで呼ぶ", async () => {
    const admin = await login("1001");
    const page = await (await get(admin, "/admin/members/import")).text();
    expect(page).toContain("架空A");
    expect(page).toContain('value="2001"');
    expect(page).not.toContain('value="1001"');
    expect(calls.every((c) => c.endsWith("Bot test-token"))).toBe(true);

    const res = await post(admin, "/admin/members/import", ["2001", "1001", "9999"]);
    expect(res.headers.get("location")).toBe("/admin/members");
    expect(all("SELECT discord_id, display_name, username, role, last_login_at FROM users ORDER BY id")).toEqual([
      { discord_id: "1001", display_name: "user1001", username: "dev1001", role: "admin", last_login_at: expect.any(String) },
      { discord_id: "2001", display_name: "架空A", username: "kasou_a", role: "member", last_login_at: null },
    ]);
    expect(all("SELECT entity_type, action, summary FROM audit_logs WHERE entity_type = 'member'")).toEqual([
      { entity_type: "member", action: "create", summary: "架空A を Discord のサーバーから取り込み" },
    ]);
  });

  it("取り込んだ人はログイン前でも担当者に選べ、ログインすると同じ行を使う", async () => {
    const admin = await login("1001");
    await post(admin, "/admin/members/import", ["2001"]);
    const form = await (await get(admin, "/meetings/new")).text();
    expect(form).toContain("架空A");
    await login("2001");
    expect(all("SELECT COUNT(*) AS n FROM users WHERE discord_id = '2001'")).toEqual([{ n: 1 }]);
  });

  it("サーバーにいない人は、取り込むと利用を止める", async () => {
    const admin = await login("1001");
    await login("3001");
    const page = await (await get(admin, "/admin/members/import")).text();
    expect(page).toContain("サーバーにいないメンバー");
    expect(page).toContain("data-confirm=");
    await post(admin, "/admin/members/import", []);
    expect(all("SELECT discord_id FROM users WHERE disabled_at IS NOT NULL")).toEqual([{ discord_id: "3001" }]);
  });

  it("何も選ばず、止める人もいなければ断る", async () => {
    const admin = await login("1001");
    const res = await post(admin, "/admin/members/import", []);
    expect(res.headers.get("location")).toBe("/admin/members/import");
    expect(all("SELECT COUNT(*) AS n FROM users")).toEqual([{ n: 1 }]);
  });

  it("メンバーは開けない", async () => {
    await login("1001");
    const m = await login("2002");
    expect((await get(m, "/admin/members/import")).status).toBe(403);
    expect((await post(m, "/admin/members/import", ["2001"])).status).toBe(403);
  });

  it("Server Members Intent がないときは、直し方を出して何も変えない", async () => {
    const admin = await login("1001");
    status = 403;
    expect(await (await get(admin, "/admin/members/import")).text()).toContain("Server Members Intent");
    await post(admin, "/admin/members/import", ["2001"]);
    expect(all("SELECT COUNT(*) AS n FROM users")).toEqual([{ n: 1 }]);
  });

  it("トークンが登録されていなければ、その旨を出す", async () => {
    env.DISCORD_BOT_TOKEN = undefined;
    const admin = await login("1001");
    expect(await (await get(admin, "/admin/members/import")).text()).toContain("登録されていません");
    expect(calls).toEqual([]);
  });
});
