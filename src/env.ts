import type { Role } from "./domain/perm";
import type { Notification } from "./db/notifications";

export type Env = {
  DB: D1Database;
  ASSETS?: Fetcher;
  PHOSSSO_ISSUER?: string;
  PHOSSSO_CLIENT_ID?: string;
  PHOSSSO_CLIENT_SECRET?: string;
  PHOSSSO_REDIRECT_URI?: string;
  SESSION_SECRET?: string;
  ADMIN_DISCORD_IDS?: string;
  /** フォスプリ bot のトークン。メンバーの取り込みにだけ使う */
  DISCORD_BOT_TOKEN?: string;
  /** サークルの Discord サーバーの ID */
  DISCORD_GUILD_ID?: string;
  /** Drive のフォルダを読む Google の API キー。Drive API だけに制限しておく */
  GOOGLE_API_KEY?: string;
  /** dev のときだけ /dev/login を使える。本番の URL(https)では無視する */
  AUTH_MODE?: string;
};

export type User = {
  id: number;
  discord_id: string;
  display_name: string;
  username: string;
  avatar_url: string;
  circle_name: string;
  role: Role;
  disabled_at: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Flash = { kind: "ok" | "error"; text: string };

export type AppEnv = {
  Bindings: Env;
  Variables: {
    user: User;
    /** ADMIN_DISCORD_IDS を含めた、実際の管理者かどうか */
    admin: boolean;
    csrf: string;
    flash: Flash | null;
    /** 未読のお知らせの数。画面の枠に出す */
    unread: number;
    /** ベルから開くモーダルに出すお知らせ(未読を先に、新しい順) */
    notes: Notification[];
  };
};

/** 画面に出す名前。活動名があればそちらを使う */
export function nameOf(u: Pick<User, "circle_name" | "display_name">): string {
  return u.circle_name.trim() || u.display_name;
}

/** 開発用ログインを使えるか。本番の URL では AUTH_MODE を無視する */
export function devAuthEnabled(env: Env): boolean {
  return env.AUTH_MODE === "dev" && !(env.PHOSSSO_REDIRECT_URI ?? "").startsWith("https://");
}
