// ルートで共通に使う小さな関数
import type { Context, Next } from "hono";
import type { Child } from "hono/jsx";
import { setCookie } from "hono/cookie";
import type { AppEnv, Flash } from "../env";
import { isDate } from "../domain/dates";
import { Gate, Page } from "../views/layout";

export type Ctx = Context<AppEnv>;

export function flash(c: Ctx, kind: Flash["kind"], text: string) {
  setCookie(c, "flash", encodeURIComponent(JSON.stringify({ kind, text })), {
    path: "/",
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    maxAge: 60,
  });
}

/** 303 で戻す。kind と text があれば次の画面にお知らせを出す */
export function back(c: Ctx, to: string, kind?: Flash["kind"], text?: string) {
  if (kind && text) flash(c, kind, text);
  return c.redirect(to, 303);
}

export type Form = { get(key: string): string; all(key: string): string[] };

/** フォームを読む。同じ名前が複数あれば all で配列として受け取る */
export async function readForm(c: Ctx): Promise<Form> {
  const body = await c.req.parseBody({ all: true });
  const list = (k: string) => {
    const v = body[k];
    if (v == null) return [];
    return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string").map((s) => s.trim());
  };
  return { get: (k) => list(k).at(-1) ?? "", all: list };
}

export function intOrNull(v: string | undefined | null): number | null {
  if (!v || !/^\d{1,9}$/.test(v)) return null;
  return Number(v);
}

export function idParam(c: Ctx, name = "id"): number | null {
  return intOrNull(c.req.param(name));
}

export function dateOrNull(v: string): string | null {
  return isDate(v) ? v : null;
}

/** http(s) の URL だけを通す。それ以外は空にする */
export function urlOrEmpty(v: string): string {
  if (!v) return "";
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

/** 文字数を制限する(長すぎる入力で画面が崩れないように) */
export function clip(v: string, max: number): string {
  return v.length > max ? v.slice(0, max) : v;
}

/** 共通の枠で画面を返す */
export function render(c: Ctx, title: string, body: Child, status: 200 | 400 | 403 | 404 = 200) {
  return c.html(
    <Page title={title} path={new URL(c.req.url).pathname} user={c.get("user")} admin={c.get("admin")} csrf={c.get("csrf")} flash={c.get("flash")} unread={c.get("unread") ?? 0} notes={c.get("notes") ?? []}>
      {body}
    </Page>,
    status,
  );
}

export function notFound(c: Ctx) {
  return c.html(
    <Gate title="ページが見つかりません">
      <p>
        <a href="/">ホームに戻る</a>
      </p>
    </Gate>,
    404,
  );
}

export async function adminOnly(c: Ctx, next: Next) {
  if (!c.get("admin")) {
    return c.html(
      <Gate title="この画面は管理者だけが使えます">
        <p>
          <a href="/">ホームに戻る</a>
        </p>
      </Gate>,
      403,
    );
  }
  await next();
}

/** 操作のあとに戻る先。ほかのサイトへ飛ばされないように、PhosHUB の中のパスだけを通す */
export function localPath(v: string, fallback: string): string {
  return /^\/(?!\/)[A-Za-z0-9\-/?=&_.%]*$/.test(v) ? v : fallback;
}

/** 入稿締切の何日前か。空欄は null、0〜365 の整数でなければ "invalid" */
export function daysOrNull(v: string): number | null | "invalid" {
  if (v === "") return null;
  const n = intOrNull(v);
  return n === null || n > 365 ? "invalid" : n;
}

/** 手で決める締切日。空欄は null、形式の誤りは "invalid" */
export function fixedDate(v: string): string | null | "invalid" {
  if (v === "") return null;
  return dateOrNull(v) ?? "invalid";
}
