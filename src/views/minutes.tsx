// 会議・決定事項・アクションアイテムの画面で共通に使う部品
import { DECISION_KIND_LABEL, DECISION_STATUS_LABEL, ACTION_STATUS_LABEL, ACTION_MOVE_LABEL, actionNext, type DecisionStatus } from "../domain/minutes";
import { TASK_STATUS_LABEL } from "../domain/status";
import { formatLong } from "../domain/dates";
import type { ActionItemView, DecisionView } from "../db/minutes";
import { Csrf, Due, Empty, Icon, PostButton } from "./ui";

export function DecisionStatusTag({ status }: { status: DecisionStatus }) {
  return <span class={`tag decision-${status}`}>{DECISION_STATUS_LABEL[status]}</span>;
}

/** 決定事項の一覧。releases は id から作品名を引くため */
export function DecisionList({ list, releases, empty }: { list: DecisionView[]; releases: Map<number, string>; empty: string }) {
  if (list.length === 0) return <Empty text={empty} />;
  return (
    <div class="list">
      {list.map((d) => (
        <div class="list-item decision-item">
          <div class="grow">
            <a class="title" href={`/decisions/${d.id}`}>
              {d.content}
            </a>
            <div class="meta">
              <span class="mono">{formatLong(d.decided_on)}</span>
              {d.kind !== "new" ? ` ・${DECISION_KIND_LABEL[d.kind]}` : ""}
              {d.release_ids
                ? ` ・${d.release_ids
                    .split(",")
                    .map((id) => releases.get(Number(id)))
                    .filter(Boolean)
                    .join("、")}`
                : ""}
            </div>
            {d.tags ? (
              <div class="tags">
                {d.tags.split(",").map((t) => (
                  <a class="tag tag-link" href={`/decisions?tag=${encodeURIComponent(t)}`}>
                    {t}
                  </a>
                ))}
              </div>
            ) : null}
          </div>
          <DecisionStatusTag status={d.status} />
        </div>
      ))}
    </div>
  );
}

/** アクションアイテムの状態。タスクにしたものはタスクのステータスを出す */
export function ActionState({ a }: { a: ActionItemView }) {
  if (a.task_id !== null && a.task_status) {
    return (
      <a class="tag" href={`/tasks/${a.task_id}`}>
        タスク: {TASK_STATUS_LABEL[a.task_status]}
      </a>
    );
  }
  return <span class={`tag action-${a.status}`}>{ACTION_STATUS_LABEL[a.status]}</span>;
}

/** アクションアイテムの一覧。back は操作のあとに戻る画面 */
export function ActionList({ list, today, csrf, back, empty, source = true }: { list: ActionItemView[]; today: string; csrf: string; back: string; empty: string; source?: boolean }) {
  if (list.length === 0) return <Empty text={empty} />;
  return (
    <div class="list">
      {list.map((a) => {
        const converted = a.task_id !== null;
        const done = converted ? a.task_status === "done" : a.status !== "open";
        return (
          <div class="list-item">
            <div class="grow">
              <a class="title" href={`/action-items/${a.id}`}>
                {a.content}
              </a>
              <div class="meta">
                {a.assignee_name ?? "担当未定"}
                {source && a.meeting_id && a.meeting_title ? ` ・会議「${a.meeting_title}」` : ""}
                {source && a.decision_id && a.decision_content ? ` ・決定事項「${a.decision_content}」` : ""}
                {converted && a.task_release_title ? ` ・${a.task_release_title}` : ""}
              </div>
            </div>
            <Due due={a.due_date} today={today} done={done} />
            <ActionState a={a} />
            {actionNext(a.status, converted).map((to) => (
              <PostButton action={`/action-items/${a.id}/status`} csrf={csrf} label={ACTION_MOVE_LABEL[`${a.status}>${to}`] ?? to} kind="btn-ghost" fields={{ status: to, back }} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** アクションアイテムを追加する小さなフォーム(会議と決定事項の画面で使う) */
export function ActionAddForm({ csrf, users, meetingId, decisionId, back: to }: { csrf: string; users: { id: number; circle_name: string; display_name: string }[]; meetingId: number | null; decisionId: number | null; back: string }) {
  return (
    <form method="post" action="/action-items" class="filters" style="margin-top:16px">
      <Csrf token={csrf} />
      {meetingId !== null ? <input type="hidden" name="meeting_id" value={String(meetingId)} /> : null}
      {decisionId !== null ? <input type="hidden" name="decision_id" value={String(decisionId)} /> : null}
      <input type="hidden" name="back" value={to} />
      <label class="field" style="flex:1;min-width:200px">
        <span>やること</span>
        <input type="text" name="content" required maxlength={200} placeholder="例: 告知画像の案を出す" />
      </label>
      <label class="field">
        <span>担当者</span>
        <select name="assignee_id">
          <option value="">未定</option>
          {users.map((u) => (
            <option value={String(u.id)}>{u.circle_name || u.display_name}</option>
          ))}
        </select>
      </label>
      <label class="field" style="max-width:180px">
        <span>期限</span>
        <input type="date" name="due_date" />
      </label>
      <button type="submit" class="btn">
        <Icon name="plus" />
        アクションアイテムを追加する
      </button>
    </form>
  );
}
