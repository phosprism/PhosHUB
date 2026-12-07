// 自分の設定と、スマホの「その他」
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { nameOf } from "../env";
import { setCircleName } from "../db/users";
import { back, clip, readForm, render } from "./helpers";
import { Csrf, Icon } from "../views/ui";

const app = new Hono<AppEnv>();

app.get("/me", (c) => {
  const u = c.get("user");
  const csrf = c.get("csrf");
  return render(
    c,
    "自分の設定",
    <>
      <div class="page-head">
        <h1>自分の設定</h1>
      </div>
      <div class="card card-body">
        <dl class="props">
          <dt>Discord の表示名</dt>
          <dd>{u.display_name}</dd>
          <dt>役割</dt>
          <dd>{c.get("admin") ? "管理者" : "メンバー"}</dd>
        </dl>
      </div>
      <form method="post" action="/me" class="form card card-body section">
        <Csrf token={csrf} />
        <label class="field">
          <span>活動名</span>
          <input type="text" name="circle_name" value={u.circle_name} maxlength={40} />
          <span class="hint">サークルでの名前です。入れると、Discord の表示名の代わりに使います。空欄なら Discord の表示名を使います。</span>
        </label>
        <div>
          <button type="submit" class="btn btn-primary">
            保存する
          </button>
        </div>
      </form>
      <section class="section">
        <form method="post" action="/auth/logout" class="inline">
          <Csrf token={csrf} />
          <button type="submit" class="btn">
            <Icon name="logout" />
            ログアウト
          </button>
        </form>
      </section>
    </>,
  );
});

app.post("/me", async (c) => {
  const name = clip((await readForm(c)).get("circle_name"), 40);
  await setCircleName(c.env.DB, c.get("user"), name);
  return back(c, "/me", "ok", "保存しました。");
});

// スマホのタブバーに入りきらない画面への入口
app.get("/more", (c) => {
  const admin = c.get("admin");
  const items = [
    { href: "/meetings", label: "会議", icon: "meeting" },
    { href: "/action-items", label: "アクションアイテム", icon: "action" },
    { href: "/commissions", label: "外注依頼", icon: "briefcase" },
    { href: "/vendors", label: "取引先", icon: "contact" },
    { href: "/me", label: "自分の設定", icon: "user" },
    ...(admin
      ? [
          { href: "/admin/members", label: "メンバー", icon: "users" },
          { href: "/admin/tools", label: "ツール一覧", icon: "grid" },
          { href: "/admin/audit", label: "操作ログ", icon: "history" },
          { href: "/admin/trash", label: "削除したデータ", icon: "trash" },
        ]
      : []),
  ];
  return render(
    c,
    "その他",
    <>
      <div class="page-head">
        <h1>その他</h1>
        <div class="meta">{nameOf(c.get("user"))}</div>
      </div>
      <div class="card">
        <div class="list">
          {items.map((i) => (
            <a class="list-item link-row" href={i.href}>
              <Icon name={i.icon} />
              <span class="grow">{i.label}</span>
            </a>
          ))}
        </div>
      </div>
    </>,
  );
});

export default app;
