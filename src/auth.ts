// PhosSSO(OpenID Connect)のログインと、署名付き Cookie のセッション。
// Phos会計の src/auth.ts を土台にしている。
import * as oauth from "oauth4webapi";
import type { Env, User } from "./env";
import { nowIso } from "./domain/dates";
import { parseAdminIds } from "./domain/perm";

export const SESSION_COOKIE = "phoshub_session";
export const LOGIN_COOKIE = "phoshub_login";
export const SESSION_DAYS = 7; // 期限が切れたら PhosSSO に送り直し、参加条件を確かめ直す
const SCOPE = "openid profile";

export function ssoConfigured(env: Env): boolean {
  return !!(env.PHOSSSO_CLIENT_ID && sessionReady(env));
}

export function sessionReady(env: Env): boolean {
  return !!(env.SESSION_SECRET && env.SESSION_SECRET.length >= 32);
}

function issuer(env: Env): URL {
  return new URL(env.PHOSSSO_ISSUER || "https://sso.phosprism.com");
}

export function redirectUri(env: Env, reqUrl: string): string {
  return env.PHOSSSO_REDIRECT_URI || new URL("/auth/callback", reqUrl).toString();
}

function client(env: Env): oauth.Client {
  return { client_id: env.PHOSSSO_CLIENT_ID! };
}

function clientAuth(env: Env): oauth.ClientAuth {
  // シークレットがなければ公開クライアント(PKCE のみ)として振る舞う
  return env.PHOSSSO_CLIENT_SECRET ? oauth.ClientSecretBasic(env.PHOSSSO_CLIENT_SECRET) : oauth.None();
}

let asCache: { iss: string; as: oauth.AuthorizationServer; at: number } | null = null;

async function authServer(env: Env): Promise<oauth.AuthorizationServer> {
  const iss = issuer(env);
  if (asCache && asCache.iss === iss.href && Date.now() - asCache.at < 3600_000) return asCache.as;
  const as = await oauth.processDiscoveryResponse(iss, await oauth.discoveryRequest(iss));
  asCache = { iss: iss.href, as, at: Date.now() };
  return as;
}

/* ---------- 署名付き Cookie(HMAC-SHA256) ---------- */

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function seal(env: Env, payload: object): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(env.SESSION_SECRET!), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function unseal<T extends { exp: number }>(env: Env, value: string | undefined): Promise<T | null> {
  if (!value || !env.SESSION_SECRET) return null;
  const [body, sig] = value.split(".");
  if (!body || !sig) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await hmacKey(env.SESSION_SECRET), b64urlDecode(sig), enc.encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(body))) as T;
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000) return null;
    return data;
  } catch {
    return null;
  }
}

/** セッション。csrf はフォームに埋めて POST のたびに確かめる */
export type Session = { uid: number; sub: string; csrf: string; exp: number };
type LoginState = { state: string; nonce: string; verifier: string; next: string; exp: number };

export function randomToken(bytes = 24): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function newSession(user: Pick<User, "id" | "discord_id">): Session {
  return { uid: user.id, sub: user.discord_id, csrf: randomToken(), exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 };
}

/* ---------- ログインの開始 ---------- */

export async function startLogin(env: Env, reqUrl: string, next: string): Promise<{ url: string; cookie: string }> {
  const as = await authServer(env);
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  const url = new URL(as.authorization_endpoint!);
  url.searchParams.set("client_id", env.PHOSSSO_CLIENT_ID!);
  url.searchParams.set("redirect_uri", redirectUri(env, reqUrl));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", await oauth.calculatePKCECodeChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  const cookie = await seal(env, {
    state,
    nonce,
    verifier,
    next: safeNext(next),
    exp: Math.floor(Date.now() / 1000) + 600,
  } satisfies LoginState);
  return { url: url.toString(), cookie };
}

/** 戻り先は同じサイト内のパスだけを許す */
export function safeNext(next: string | undefined | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/auth/")) return "/";
  return next;
}

/* ---------- コールバック ---------- */

export type Claims = { sub: string; name?: string; preferred_username?: string; picture?: string };

export type CallbackResult = { ok: true; claims: Claims; next: string } | { ok: false; reason: "denied" | "invalid" };

export async function finishLogin(env: Env, reqUrl: string, loginCookie: string | undefined): Promise<CallbackResult> {
  const current = new URL(reqUrl);
  if (current.searchParams.get("error") === "access_denied") return { ok: false, reason: "denied" };

  const saved = await unseal<LoginState>(env, loginCookie);
  if (!saved) return { ok: false, reason: "invalid" };

  const as = await authServer(env);
  const c = client(env);
  let params: URLSearchParams;
  try {
    // state と iss をライブラリに確かめさせる
    params = oauth.validateAuthResponse(as, c, current, saved.state);
  } catch (e) {
    if (e instanceof oauth.AuthorizationResponseError && e.error === "access_denied") return { ok: false, reason: "denied" };
    console.error("auth response", e);
    return { ok: false, reason: "invalid" };
  }

  try {
    const res = await oauth.authorizationCodeGrantRequest(as, c, clientAuth(env), params, redirectUri(env, reqUrl), saved.verifier);
    // iss・aud・exp・nonce を確かめる
    const tokens = await oauth.processAuthorizationCodeResponse(as, c, res, { expectedNonce: saved.nonce, requireIdToken: true });
    const claims = oauth.getValidatedIdTokenClaims(tokens);
    if (!claims || typeof claims.sub !== "string" || !claims.sub) return { ok: false, reason: "invalid" };
    // ID トークンの署名(RS256)を JWKS で確かめる
    if (!(await verifyIdTokenSignature(as, tokens.id_token!))) {
      console.error("id_token signature invalid");
      return { ok: false, reason: "invalid" };
    }
    return {
      ok: true,
      claims: {
        sub: claims.sub,
        name: typeof claims.name === "string" ? claims.name : undefined,
        preferred_username: typeof claims.preferred_username === "string" ? claims.preferred_username : undefined,
        picture: typeof claims.picture === "string" ? claims.picture : undefined,
      },
      next: saved.next,
    };
  } catch (e) {
    console.error("token exchange", e);
    return { ok: false, reason: "invalid" };
  }
}

type Jwk = JsonWebKey & { kid?: string };
let jwksCache: { uri: string; keys: Jwk[]; at: number } | null = null;

async function jwks(uri: string, force = false): Promise<Jwk[]> {
  if (!force && jwksCache && jwksCache.uri === uri && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetch(uri);
  if (!res.ok) throw new Error("JWKS を取得できませんでした");
  const body = (await res.json()) as { keys: Jwk[] };
  jwksCache = { uri, keys: body.keys, at: Date.now() };
  return body.keys;
}

async function verifyIdTokenSignature(as: oauth.AuthorizationServer, token: string): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0]!))) as { alg?: string; kid?: string };
  if (header.alg !== "RS256" || !as.jwks_uri) return false;
  let keys = await jwks(as.jwks_uri);
  let jwk = keys.find((k) => !header.kid || k.kid === header.kid);
  if (!jwk) {
    keys = await jwks(as.jwks_uri, true);
    jwk = keys.find((k) => !header.kid || k.kid === header.kid);
  }
  if (!jwk) return false;
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(parts[2]!), enc.encode(`${parts[0]}.${parts[1]}`));
}

/* ---------- ログアウト ---------- */

export async function logoutUrl(env: Env, reqUrl: string): Promise<string> {
  const as = await authServer(env).catch(() => null);
  const url = new URL(as?.end_session_endpoint || new URL("/logout", issuer(env)).toString());
  url.searchParams.set("client_id", env.PHOSSSO_CLIENT_ID!);
  url.searchParams.set("post_logout_redirect_uri", new URL("/", reqUrl).toString());
  url.searchParams.set("state", oauth.generateRandomState());
  return url.toString();
}

/* ---------- 利用者 ---------- */

/**
 * Discord のユーザー ID(sub)で利用者を探し、なければメンバーとして登録する。
 * 表示名・ユーザー名・アバターはログインのたびに更新する。活動名(circle_name)は上書きしない。
 * ADMIN_DISCORD_IDS にある人は管理者にそろえる
 */
export async function upsertUser(env: Env, claims: Claims): Promise<User> {
  const db = env.DB;
  const now = nowIso();
  const username = (claims.preferred_username || "").slice(0, 64);
  const name = (claims.name || username || `Discord ${claims.sub}`).slice(0, 60);
  const picture = (claims.picture || "").startsWith("https://") ? claims.picture!.slice(0, 500) : "";
  const role = parseAdminIds(env.ADMIN_DISCORD_IDS).includes(claims.sub) ? "admin" : null;
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (discord_id, display_name, username, avatar_url, role, last_login_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, COALESCE(?5, 'member'), ?6, ?6, ?6)
         ON CONFLICT(discord_id) DO UPDATE SET display_name = ?2, username = ?3, avatar_url = ?4,
           role = COALESCE(?5, role), last_login_at = ?6, updated_at = ?6`,
      )
      .bind(claims.sub, name, username, picture, role, now),
  ]);
  const user = await db.prepare("SELECT * FROM users WHERE discord_id = ?").bind(claims.sub).first<User>();
  if (!user) throw new Error("利用者を登録できませんでした");
  return user;
}
