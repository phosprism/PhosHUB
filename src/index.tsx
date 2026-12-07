import { Hono } from "hono";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, Env, Flash, User } from "./env";
import { devAuthEnabled } from "./env";
import {
  LOGIN_COOKIE,
  SESSION_COOKIE,
  SESSION_DAYS,
  type Session,
  finishLogin,
  logoutUrl,
  newSession,
  safeNext,
  seal,
  sessionReady,
  ssoConfigured,
  startLogin,
  unseal,
  upsertUser,
} from "./auth";
import { isAdmin, parseAdminIds } from "./domain/perm";
import { Gate } from "./views/layout";
import home from "./routes/home";
import releases from "./routes/releases";
import songs from "./routes/songs";
import tasks from "./routes/tasks";
import admin from "./routes/admin";
import me from "./routes/me";
import vendors from "./routes/vendors";
import commissions from "./routes/commissions";
import meetings from "./routes/meetings";
import decisions from "./routes/decisions";
import actionItems from "./routes/actionItems";
import notifications from "./routes/notifications";
import drive from "./routes/drive";
import { listNotifications, unreadCount } from "./db/notifications";
import { runDueNotifications } from "./services/notify";


/** ベルから開くモーダルに出すお知らせの件数。全部は /notifications で見る */
const NOTES_IN_MODAL = 20;
const app = new Hono<AppEnv>();

function issuerOrigin(c: Context<AppEnv>) {
  try {
    return new URL(c.env.PHOSSSO_ISSUER || "https://sso.phosprism.com").origin;
  } catch {
    return "https://sso.phosprism.com";
  }
}

// セキュリティヘッダー
app.use("*", async (c, next) => {
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("Referrer-Policy", "same-origin");
  c.res.headers.set("X-Frame-Options", "DENY");
  if (new URL(c.req.url).protocol === "https:") c.res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if ((c.res.headers.get("content-type") ?? "").includes("text/html")) {
    c.res.headers.set(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "style-src 'self' https://fonts.googleapis.com",
        // 画面の JSX は幅や進み具合の棒に style 属性を使う。<style> 要素は許さず、属性だけを許す
        "style-src-attr 'unsafe-inline'",
        "font-src https://fonts.gstatic.com",
        "img-src 'self' https://cdn.discordapp.com data:",
        "script-src 'self'",
        "connect-src 'self'",
        `form-action 'self' ${issuerOrigin(c)}`,
        "base-uri 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
  }
  if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
});

// CSRF 対策の1段目: 書き込みは同じオリジンからだけ受け付ける
app.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const self = new URL(c.req.url).origin;
    const origin = c.req.header("Origin");
    const ref = c.req.header("Referer");
    let from: string | null = origin ?? null;
    if (!from && ref) {
      try {
        from = new URL(ref).origin;
      } catch {
        from = "invalid";
      }
    }
    if (from && from !== self) return c.text("別のサイトからの送信は受け付けません", 403);
  }
  await next();
});

function secure(c: Context<AppEnv>) {
  return new URL(c.req.url).protocol === "https:";
}

async function setSession(c: Context<AppEnv>, user: User) {
  setCookie(c, SESSION_COOKIE, await seal(c.env, newSession(user)), {
    path: "/",
    httpOnly: true,
    secure: secure(c),
    sameSite: "Lax",
    maxAge: SESSION_DAYS * 86400,
  });
}

const notReady = (c: Context<AppEnv>) =>
  c.html(
    <Gate title="PhosSSO の設定が済んでいません">
      <p>設定が済むまで、PhosHUB にはログインできません。管理者に連絡してください。</p>
    </Gate>,
    503,
  );

function LoginButton({ next = "/" }: { next?: string }) {
  return (
    <a class="btn btn-primary btn-sso" href={next === "/" ? "/auth/login" : `/auth/login?next=${encodeURIComponent(next)}`}>
      PhosSSO でログインする
    </a>
  );
}

/* ---------- PhosSSO ---------- */

app.get("/auth/login", async (c) => {
  if (!ssoConfigured(c.env)) return notReady(c);
  const { url, cookie } = await startLogin(c.env, c.req.url, c.req.query("next") || "/");
  setCookie(c, LOGIN_COOKIE, cookie, { path: "/auth", httpOnly: true, secure: secure(c), sameSite: "Lax", maxAge: 600 });
  return c.redirect(url, 302);
});

app.get("/auth/callback", async (c) => {
  if (!ssoConfigured(c.env)) return notReady(c);
  const result = await finishLogin(c.env, c.req.url, getCookie(c, LOGIN_COOKIE));
  deleteCookie(c, LOGIN_COOKIE, { path: "/auth" });
  if (!result.ok) {
    return c.html(
      result.reason === "denied" ? (
        <Gate title="ログインできませんでした">
          <p>PhosSSO でログインを取りやめたか、PhosHUB を使う条件を満たしていませんでした。条件は管理者に確認してください。</p>
          <LoginButton />
        </Gate>
      ) : (
        <Gate title="ログインを完了できませんでした">
          <p>時間がたちすぎたか、別のタブでログインを始めた可能性があります。もう一度試してください。</p>
          <LoginButton />
        </Gate>
      ),
      result.reason === "denied" ? 403 : 400,
    );
  }
  const user = await upsertUser(c.env, result.claims);
  if (user.disabled_at) {
    return c.html(
      <Gate title="このアカウントは利用を止めています">
        <p>利用を再開するには、管理者に連絡してください。</p>
      </Gate>,
      403,
    );
  }
  await setSession(c, user);
  return c.redirect(result.next, 303);
});

app.post("/auth/logout", async (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  if (devAuthEnabled(c.env) || !ssoConfigured(c.env)) return c.redirect("/", 303);
  return c.redirect(await logoutUrl(c.env, c.req.url), 303);
});

// ローカル開発用のログイン。/dev/login?sub=1001&name=名前
app.get("/dev/login", async (c) => {
  if (!devAuthEnabled(c.env) || !sessionReady(c.env)) return c.notFound();
  const sub = c.req.query("sub") || "";
  if (!/^\d{1,20}$/.test(sub)) return c.text("sub に数字の ID を指定してください", 400);
  const user = await upsertUser(c.env, { sub, name: c.req.query("name") || `dev${sub}`, preferred_username: `dev${sub}` });
  if (user.disabled_at) return c.text("このアカウントは利用を止めています", 403);
  await setSession(c, user);
  return c.redirect(safeNext(c.req.query("next")), 303);
});

/* ---------- セッションの確認 ---------- */

app.use("*", async (c, next) => {
  const dev = devAuthEnabled(c.env);
  if (!sessionReady(c.env) || (!dev && !ssoConfigured(c.env))) return notReady(c);

  const session = await unseal<Session>(c.env, getCookie(c, SESSION_COOKIE));
  const user = session
    ? await c.env.DB.prepare("SELECT * FROM users WHERE id = ? AND discord_id = ?").bind(session.uid, session.sub).first<User>()
    : null;

  if (!session || !user) {
    const url = new URL(c.req.url);
    // セッション切れや直接のリンクは PhosSSO に送る(ログイン済みならすぐ戻ってくる)
    if (c.req.method === "GET" && url.pathname !== "/" && !dev) {
      return c.redirect(`/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
    }
    if (c.req.method !== "GET") {
      return c.html(
        <Gate title="ログインが切れました">
          <p>もう一度ログインしてから、操作をやり直してください。</p>
          <LoginButton />
        </Gate>,
        401,
      );
    }
    return c.html(
      <Gate title="PhosHUB">
        <p>Phos'Prism のメンバー専用のページです。</p>
        {dev ? <a class="btn btn-primary btn-sso" href="/dev/login?sub=1001&name=開発用">開発用のアカウントで入る</a> : <LoginButton next={url.pathname + url.search} />}
      </Gate>,
    );
  }
  if (user.disabled_at) {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.html(
      <Gate title="このアカウントは利用を止めています">
        <p>利用を再開するには、管理者に連絡してください。</p>
      </Gate>,
      403,
    );
  }

  // CSRF 対策の2段目: フォームの _csrf がセッションのトークンと一致するか
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const body = await c.req.parseBody({ all: true });
    const token = body["_csrf"];
    if (typeof token !== "string" || token !== session.csrf) {
      return c.html(
        <Gate title="送信を受け付けられませんでした">
          <p>画面を開いてから時間がたったか、別のタブでログインし直した可能性があります。画面を読み込み直して、もう一度操作してください。</p>
        </Gate>,
        403,
      );
    }
  }

  c.set("user", user);
  c.set("admin", isAdmin(user, parseAdminIds(c.env.ADMIN_DISCORD_IDS)));
  c.set("csrf", session.csrf);

  const raw = getCookie(c, "flash");
  let f: Flash | null = null;
  if (raw) {
    try {
      f = JSON.parse(decodeURIComponent(raw)) as Flash;
    } catch {
      f = null;
    }
    deleteCookie(c, "flash", { path: "/" });
  }
  c.set("flash", f);
  // 画面の枠に未読の数と、ベルから開くモーダルの中身を出す。POST はリダイレクトするだけなので読まない
  if (c.req.method === "GET") {
    const [unread, notes] = await Promise.all([unreadCount(c.env.DB, user.id), listNotifications(c.env.DB, user.id, { limit: NOTES_IN_MODAL })]);
    c.set("unread", unread);
    c.set("notes", notes);
  } else {
    c.set("unread", 0);
    c.set("notes", []);
  }
  await next();
});

app.route("/", home);
app.route("/", releases);
app.route("/", songs);
app.route("/", tasks);
app.route("/", admin);
app.route("/", me);
app.route("/", vendors);
app.route("/", commissions);
app.route("/", meetings);
app.route("/", decisions);
app.route("/", actionItems);
app.route("/", notifications);
app.route("/", drive);

app.notFound((c) =>
  c.html(
    <Gate title="ページが見つかりません">
      <p>
        <a href="/">ホームに戻る</a>
      </p>
    </Gate>,
    404,
  ),
);

app.onError((err, c) => {
  console.error(err);
  return c.html(
    <Gate title="処理中にエラーが起きました">
      <p>時間をおいて、もう一度試してください。続くときは管理者に連絡してください。</p>
      <p>
        <a href="/">ホームに戻る</a>
      </p>
    </Gate>,
    500,
  );
});

// 毎朝(日本時間 9:07)の cron で、締切が近いものと過ぎたものを知らせる(DESIGN.md 3.5、6 章)
async function scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
  ctx.waitUntil(
    runDueNotifications(env.DB).then((n) => {
      console.log(`締切の通知を ${n}件作った`);
    }),
  );
}

// テストは app.request を使うので、Hono の request もそのまま出す
export default { fetch: app.fetch, request: app.request, scheduled };
