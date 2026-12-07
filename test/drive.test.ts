// Google Drive のファイルと楽曲の紐づけ(DESIGN.md 3.2「Drive のファイル」)。名前と ID はすべて架空
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import type { Env } from "../src/env";
import { latestByCell, matchFile, parseFolderId } from "../src/domain/drive";
import { createFakeD1 } from "./helpers/fake-d1";

const SONGS = [
  { id: 1, track_no: 1, title: "夜明けの見本" },
  { id: 2, track_no: 2, title: "架空の庭" },
  { id: 3, track_no: 3, title: "" },
  { id: 4, track_no: 4, title: "ミックス" },
];
const STEPS = [
  { id: 10, name: "作曲・編曲" },
  { id: 11, name: "ミックス" },
  { id: 12, name: "マスタリング" },
];
const m = (name: string) => {
  const r = matchFile({ id: "f", name, modifiedTime: null }, SONGS, STEPS);
  return { song: r.song_id, step: r.step_id, v: r.version, problem: r.problem, note: r.note };
};

describe("ファイル名の読み方", () => {
  it("曲番号_曲名_工程名_版", () => {
    expect(m("01_夜明けの見本_ミックス_v2.wav")).toEqual({ song: 1, step: 11, v: 2, problem: null, note: null });
  });
  it("工程名と版は省ける。全角の数字や大文字の V も読む", () => {
    expect(m("02_架空の庭.mp3")).toEqual({ song: 2, step: null, v: null, problem: null, note: null });
    expect(m("02_架空の庭_V3.mp3")).toMatchObject({ song: 2, v: 3 });
    expect(m("０１_夜明けの見本_マスタリング.wav")).toMatchObject({ song: 1, step: 12 });
  });
  it("曲名が違っても曲番号で紐づけ、違うことを知らせる", () => {
    expect(m("01_夜明けの見本(仮)_ミックス_v1.wav")).toMatchObject({ song: 1, step: 11, note: "曲名が PhosHUB の「夜明けの見本」と違います" });
  });
  it("知らない工程名は、工程がないと知らせる", () => {
    expect(m("01_夜明けの見本_ミクス_v1.wav")).toMatchObject({ song: 1, step: null, note: "工程「ミクス」がこの作品にありません" });
  });
  it("曲名が工程名と同じ楽曲は、曲名として読む", () => {
    expect(m("04_ミックス.wav")).toMatchObject({ song: 4, step: null, note: null });
    expect(m("04_ミックス_ミックス_v1.wav")).toMatchObject({ song: 4, step: 11, note: null });
  });
  it("曲名未定の楽曲は、曲名を確かめない", () => {
    expect(m("03_仮タイトル_ミックス.wav")).toMatchObject({ song: 3, step: 11, note: null });
  });
  it("曲番号で始まらないもの、ない曲番号は紐づけない", () => {
    expect(m("夜明けの見本_ミックス.wav")).toMatchObject({ song: null, problem: "曲番号で始まっていません(例: 03_曲名_ミックス_v2)" });
    expect(m("09_どこかの曲.wav")).toMatchObject({ song: null, problem: "曲番号 09 の楽曲がありません" });
  });
  it("セルには版の大きいもの、版がなければ新しいものを出す", () => {
    const rows = [
      { song_id: 1, step_id: 11, version: 1, modified_at: "2026-12-05T00:00:00Z", name: "a" },
      { song_id: 1, step_id: 11, version: 3, modified_at: "2026-12-01T00:00:00Z", name: "b" },
      { song_id: 2, step_id: 11, version: null, modified_at: "2026-12-01T00:00:00Z", name: "c" },
      { song_id: 2, step_id: 11, version: null, modified_at: "2026-12-06T00:00:00Z", name: "d" },
      { song_id: 2, step_id: null, version: 9, modified_at: null, name: "e" },
    ];
    const latest = latestByCell(rows);
    expect([latest.get("1:11")?.name, latest.get("2:11")?.name, latest.size]).toEqual(["b", "d", 2]);
  });
  it("フォルダの URL から ID を取り出す", () => {
    expect(parseFolderId("https://drive.google.com/drive/folders/1AbC_def-GHIjklmn?usp=sharing")).toBe("1AbC_def-GHIjklmn");
    expect(parseFolderId("https://drive.google.com/drive/u/1/folders/1AbC_def-GHIjklmn")).toBe("1AbC_def-GHIjklmn");
    expect(parseFolderId("https://example.com/folders/1AbC_def-GHIjklmn")).toBeNull();
    expect(parseFolderId("1AbC' or '1'='1")).toBeNull();
  });
});

describe("作品の画面での読み込み", () => {
  let env: Env;
  let raw: ReturnType<typeof createFakeD1>["raw"];
  let calls: string[];
  let driveStatus: number;
  const FOLDER = "1FolderIdKasou000";
  const SUB = "1SubFolderKasou00";

  beforeEach(() => {
    const fake = createFakeD1();
    raw = fake.raw;
    env = {
      DB: fake.d1,
      SESSION_SECRET: "test-session-secret-0123456789abcdef",
      AUTH_MODE: "dev",
      PHOSSSO_REDIRECT_URI: "http://localhost/auth/callback",
      ADMIN_DISCORD_IDS: "1001",
      GOOGLE_API_KEY: "test-key",
    };
    calls = [];
    driveStatus = 200;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls.push(url.searchParams.get("q") ?? "");
      if (driveStatus !== 200) return new Response("{}", { status: driveStatus });
      const q = url.searchParams.get("q") ?? "";
      if (q.includes(FOLDER))
        return Response.json({
          files: [
            { id: "d1", name: "01_夜明けの見本_ミックス_v1.wav", mimeType: "audio/wav", modifiedTime: "2026-12-01T00:00:00Z" },
            { id: "d2", name: "01_夜明けの見本_ミックス_v2.wav", mimeType: "audio/wav", modifiedTime: "2026-12-02T00:00:00Z" },
            { id: "d3", name: "メモ.txt", mimeType: "text/plain" },
            { id: SUB, name: "旧版", mimeType: "application/vnd.google-apps.folder" },
          ],
        });
      if (q.includes(SUB)) return Response.json({ files: [{ id: "d4", name: "02_違う曲名.wav", mimeType: "audio/wav" }] });
      return Response.json({ files: [] });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function login() {
    const res = await app.request("http://localhost/dev/login?sub=2001&name=member", {}, env);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
    const html = await (await app.request("http://localhost/me", { headers: { Cookie: cookie } }, env)).text();
    return { cookie, csrf: /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? "" };
  }
  type Agent = Awaited<ReturnType<typeof login>>;
  const get = (a: Agent, path: string) => app.request(`http://localhost${path}`, { headers: { Cookie: a.cookie } }, env);
  function post(a: Agent, path: string, fields: Record<string, string | string[]>) {
    const body = new URLSearchParams({ _csrf: a.csrf });
    for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
    return app.request(`http://localhost${path}`, { method: "POST", body, headers: { Cookie: a.cookie, Origin: "http://localhost", "Content-Type": "application/x-www-form-urlencoded" } }, env);
  }
  async function setup() {
    const a = await login();
    const res = await post(a, "/releases/new", { title: "架空アルバム", step_name: ["作曲・編曲", "ミックス", ""], step_days: ["", "", ""] });
    const rid = Number(/\/releases\/(\d+)/.exec(res.headers.get("location") ?? "")?.[1]);
    await post(a, `/releases/${rid}/songs`, { track_no: "1", title: "夜明けの見本" });
    await post(a, `/releases/${rid}/songs`, { track_no: "2", title: "架空の庭" });
    return { a, rid };
  }
  const all = (sql: string) => raw.prepare(sql).all();

  it("メンバーがフォルダを設定して読み込むと、楽曲と工程に紐づけ、セルに最新版を出す", async () => {
    const { a, rid } = await setup();
    await post(a, `/releases/${rid}/drive`, { folder: `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing` });
    expect(all(`SELECT drive_folder_id FROM releases WHERE id = ${rid}`)).toEqual([{ drive_folder_id: FOLDER }]);
    const res = await post(a, `/releases/${rid}/drive/sync`, {});
    expect(res.headers.get("location")).toBe(`/releases/${rid}#drive`);
    expect(calls.some((q) => q.includes(SUB))).toBe(true);
    expect(all("SELECT drive_id, song_id IS NOT NULL AS linked, step_id IS NOT NULL AS stepped, version, problem IS NOT NULL AS bad, note IS NOT NULL AS warn FROM drive_files ORDER BY drive_id")).toEqual([
      { drive_id: "d1", linked: 1, stepped: 1, version: 1, bad: 0, warn: 0 },
      { drive_id: "d2", linked: 1, stepped: 1, version: 2, bad: 0, warn: 0 },
      { drive_id: "d3", linked: 0, stepped: 0, version: null, bad: 1, warn: 0 },
      { drive_id: "d4", linked: 1, stepped: 0, version: null, bad: 0, warn: 1 },
    ]);
    const page = await (await get(a, `/releases/${rid}`)).text();
    expect(page).toContain('class="cell-file" href="https://drive.google.com/file/d/d2/view"');
    expect(page).toContain("ファイル名を直すもの");
    expect(page).toContain("メモ.txt");
    // 読み込み直すと入れ替わる
    await post(a, `/releases/${rid}/drive/sync`, {});
    expect(all("SELECT COUNT(*) AS n FROM drive_files")).toEqual([{ n: 4 }]);
    expect(all("SELECT summary FROM audit_logs WHERE summary LIKE '%Drive%' ORDER BY id")).toHaveLength(3);
  });

  it("楽曲の画面に、その楽曲のファイルを出す", async () => {
    const { a, rid } = await setup();
    await post(a, `/releases/${rid}/drive`, { folder: FOLDER });
    await post(a, `/releases/${rid}/drive/sync`, {});
    const song = all("SELECT id FROM songs WHERE track_no = 1")[0] as { id: number };
    const page = await (await get(a, `/songs/${song.id}`)).text();
    expect(page).toContain("01_夜明けの見本_ミックス_v2.wav");
    expect(page).not.toContain("02_違う曲名.wav");
  });

  it("Drive 以外の URL は保存しない。フォルダを変えると前の一覧を消す", async () => {
    const { a, rid } = await setup();
    await post(a, `/releases/${rid}/drive`, { folder: "https://example.com/drive/folders/1FolderIdKasou000" });
    expect(all(`SELECT drive_folder_id FROM releases WHERE id = ${rid}`)).toEqual([{ drive_folder_id: null }]);
    await post(a, `/releases/${rid}/drive`, { folder: FOLDER });
    await post(a, `/releases/${rid}/drive/sync`, {});
    await post(a, `/releases/${rid}/drive`, { folder: "" });
    expect(all("SELECT COUNT(*) AS n FROM drive_files")).toEqual([{ n: 0 }]);
  });

  it("API キーが使えないときは、何も変えずに直し方を出す", async () => {
    const { a, rid } = await setup();
    await post(a, `/releases/${rid}/drive`, { folder: FOLDER });
    driveStatus = 403;
    const res = await post(a, `/releases/${rid}/drive/sync`, {});
    expect(decodeURIComponent(decodeURIComponent(res.headers.get("set-cookie") ?? ""))).toContain("API キーが使えません");
    expect(all("SELECT COUNT(*) AS n FROM drive_files")).toEqual([{ n: 0 }]);
  });
});
