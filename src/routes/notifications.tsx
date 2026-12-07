// お知らせ(DESIGN.md 3.5)。開くと既読にして、その画面へ移る
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { listNotifications, readAllNotifications, readNotification } from "../db/notifications";
import { back, idParam, localPath, notFound, readForm, render } from "./helpers";
import { NotificationList } from "../views/notifications";
import { PostButton } from "../views/ui";

const app = new Hono<AppEnv>();

app.get("/notifications", async (c) => {
  const list = await listNotifications(c.env.DB, c.get("user").id);
  const unread = list.filter((n) => !n.read_at).length;
  return render(
    c,
    "お知らせ",
    <>
      <div class="page-head">
        <div>
          <h1>お知らせ</h1>
          <div class="meta">{unread > 0 ? `未読 ${unread}件` : "未読はありません"}</div>
        </div>
        {unread > 0 ? (
          <div class="actions">
            <PostButton action="/notifications/read-all" csrf={c.get("csrf")} label="すべて既読にする" />
          </div>
        ) : null}
      </div>
      <div class="card">
        <NotificationList list={list} csrf={c.get("csrf")} empty="お知らせはまだありません。" />
      </div>
      <p class="small muted note-foot">担当になったとき、締切が3日以内になったときと過ぎたとき、窓口の外注依頼が納品されたときにお知らせします。締切の確認は毎朝9時ごろです。</p>
    </>,
  );
});

app.post("/notifications/read-all", async (c) => {
  // モーダルから送ったときは、開いていた画面に戻す
  const next = localPath((await readForm(c)).get("next"), "/notifications");
  await readAllNotifications(c.env.DB, c.get("user").id);
  return back(c, next, "ok", "すべて既読にしました。");
});

app.post("/notifications/:id/read", async (c) => {
  const id = idParam(c);
  const n = id === null ? null : await readNotification(c.env.DB, c.get("user").id, id);
  if (!n) return notFound(c);
  return c.redirect(localPath(n.link, "/notifications"), 303);
});

export default app;
