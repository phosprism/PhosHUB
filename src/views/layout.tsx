import type { Child } from "hono/jsx";
import type { Flash, User } from "../env";
import { nameOf } from "../env";
import { Csrf, Icon } from "./ui";

export const ASSET_VERSION = "8";

const FONTS = "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono&family=IBM+Plex+Sans+JP:wght@400;500&display=swap";

function Head({ title }: { title: string }) {
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
      <meta name="theme-color" content="#fafafa" />
      <title>{title === "PhosHUB" ? title : `${title} | PhosHUB`}</title>
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
      <link rel="stylesheet" href={FONTS} />
      <link rel="stylesheet" href={`/app.css?v=${ASSET_VERSION}`} />
      <script src={`/app.js?v=${ASSET_VERSION}`} defer />
    </head>
  );
}

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <a class="brand" href={href}>
      <img src="/brand/phosprism-mark.svg" alt="" width="22" height="22" />
      <span>
        Phos<b>HUB</b>
      </span>
    </a>
  );
}

type NavItem = { href: string; label: string; icon: string; match?: string[] };

function isActive(item: NavItem, path: string) {
  const ms = item.match ?? [item.href];
  return ms.some((m) => (m === "/" ? path === "/" : path === m || path.startsWith(m + "/")));
}

export type PageProps = {
  title: string;
  path: string;
  user: User;
  admin: boolean;
  csrf: string;
  flash: Flash | null;
  unread: number;
  children: Child;
};

/** お知らせへの入口。未読があれば数を添える */
function Bell({ unread, path }: { unread: number; path: string }) {
  const label = unread > 0 ? `お知らせ(未読 ${unread}件)` : "お知らせ";
  return (
    <a class="bell" href="/notifications" aria-label={label} title={label} aria-current={path === "/notifications" ? "page" : undefined}>
      <Icon name="bell" />
      {unread > 0 ? <span class="bell-count">{unread > 99 ? "99+" : unread}</span> : null}
    </a>
  );
}

export function Page({ title, path, user, admin, csrf, flash, unread, children }: PageProps) {
  const main: NavItem[] = [
    { href: "/", label: "ホーム", icon: "home" },
    { href: "/tasks", label: "タスク", icon: "tasks" },
    { href: "/releases", label: "作品", icon: "disc", match: ["/releases", "/songs"] },
    { href: "/meetings", label: "会議", icon: "meeting" },
    { href: "/decisions", label: "決定事項", icon: "decision" },
    { href: "/action-items", label: "アクションアイテム", icon: "action" },
    { href: "/commissions", label: "外注依頼", icon: "briefcase" },
    { href: "/vendors", label: "取引先", icon: "contact" },
  ];
  const adminNav: NavItem[] = [
    { href: "/admin/members", label: "メンバー", icon: "users" },
    { href: "/admin/tools", label: "ツール一覧", icon: "grid" },
    { href: "/admin/audit", label: "操作ログ", icon: "history" },
    { href: "/admin/trash", label: "削除したデータ", icon: "trash" },
  ];
  // スマホのタブは5つまで。会議・アクションアイテム・外注まわりは「その他」から開く
  const tabs: NavItem[] = [
    ...main.slice(0, 3),
    { href: "/decisions", label: "決定事項", icon: "decision" },
    { href: "/more", label: "その他", icon: "more", match: ["/more", "/me", "/admin", "/meetings", "/action-items", "/commissions", "/vendors"] },
  ];
  return (
    <html lang="ja">
      <Head title={title} />
      <body>
        <div class="shell">
          <aside class="side">
            <div class="side-head">
              <Brand />
              <Bell unread={unread} path={path} />
            </div>
            <nav class="nav" aria-label="メイン">
              {main.map((n) => (
                <a href={n.href} aria-current={isActive(n, path) ? "page" : undefined}>
                  <Icon name={n.icon} />
                  {n.label}
                </a>
              ))}
              {admin ? (
                <>
                  <div class="nav-label">管理</div>
                  {adminNav.map((n) => (
                    <a href={n.href} aria-current={isActive(n, path) ? "page" : undefined}>
                      <Icon name={n.icon} />
                      {n.label}
                    </a>
                  ))}
                </>
              ) : null}
            </nav>
            <div class="side-foot">
              {user.avatar_url ? <img class="avatar" src={user.avatar_url} alt="" width="28" height="28" /> : <span class="avatar" />}
              <a class="who" href="/me">
                {nameOf(user)}
              </a>
              <form method="post" action="/auth/logout" class="inline">
                <Csrf token={csrf} />
                <button type="submit" class="btn btn-ghost btn-sm" title="ログアウト" aria-label="ログアウト">
                  <Icon name="logout" />
                </button>
              </form>
            </div>
          </aside>
          <header class="topbar">
            <Brand />
            <div class="topbar-right">
              <Bell unread={unread} path={path} />
              <a href="/me" aria-label="自分の設定">
                {user.avatar_url ? <img class="avatar" src={user.avatar_url} alt="" width="28" height="28" /> : <span class="avatar" />}
              </a>
            </div>
          </header>
          <main class="main">
            {flash ? <div class={`flash flash-${flash.kind}`} role={flash.kind === "error" ? "alert" : "status"}>{flash.text}</div> : null}
            {children}
          </main>
          <nav class="tabbar" aria-label="タブ">
            {tabs.map((n) => (
              <a href={n.href} aria-current={isActive(n, path) ? "page" : undefined}>
                <Icon name={n.icon} size={18} />
                {n.label}
              </a>
            ))}
          </nav>
        </div>
      </body>
    </html>
  );
}

/** ログイン前とエラーの画面 */
export function Gate({ title, children }: { title: string; children: Child }) {
  return (
    <html lang="ja">
      <Head title={title} />
      <body>
        <div class="gate">
          <Brand />
          <h1>{title}</h1>
          {children}
        </div>
      </body>
    </html>
  );
}
