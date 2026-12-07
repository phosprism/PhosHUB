// お知らせの一覧(お知らせの画面とホームで使う)
import { NOTIFICATION_KIND_LABEL, type NotificationKind } from "../domain/notify";
import type { Notification } from "../db/notifications";
import { Csrf, Empty } from "./ui";

/** 日本時間の 12/7 9:07 */
function shortAt(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

const KIND_CLASS: Record<NotificationKind, string> = { assigned: "", due_soon: "note-soon", overdue: "note-overdue", delivered: "" };

/** 1件ずつのフォーム。押すと既読にしてリンク先へ移る */
export function NotificationList({ list, csrf, empty }: { list: Notification[]; csrf: string; empty: string }) {
  if (list.length === 0) return <Empty text={empty} />;
  return (
    <div class="list">
      {list.map((n) => (
        <form method="post" action={`/notifications/${n.id}/read`} class={`list-item note${n.read_at ? " note-read" : ""}`}>
          <Csrf token={csrf} />
          <span class={`note-dot ${n.read_at ? "" : "note-unread"}`} aria-hidden="true" />
          <div class="grow">
            <button type="submit" class="note-title">
              {n.title}
            </button>
            <div class="meta">
              <span class={KIND_CLASS[n.kind]}>{NOTIFICATION_KIND_LABEL[n.kind]}</span>
              {" ・"}
              <span class="mono">{shortAt(n.created_at)}</span>
              {n.read_at ? "" : " ・未読"}
            </div>
          </div>
        </form>
      ))}
    </div>
  );
}
