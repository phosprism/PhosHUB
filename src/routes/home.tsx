// ホーム(ダッシュボード、DESIGN.md 3.1)。上から、自分のタスク、進行中の作品、対応待ちの外注、最近の決定事項、ツール、お知らせ
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { addDays, formatLong, formatShort, todayJst } from "../domain/dates";
import { mergeMyWork, pendingCommissions } from "../domain/dashboard";
import { ACTIVE_RELEASE_STATUSES, RELEASE_STATUS_LABEL } from "../domain/status";
import { listReleases, listTasks, taskLabel } from "../db/production";
import { listCommissions } from "../db/commissions";
import { listActionItems, releaseOptions, searchDecisions } from "../db/minutes";
import { listNotifications } from "../db/notifications";
import { listTools } from "../db/tools";
import type { CommissionView, TaskView } from "../db/types";
import type { ActionItemView } from "../db/minutes";
import { render } from "./helpers";
import { Due, Empty, Icon, Status, Yen } from "../views/ui";
import { DecisionList } from "../views/minutes";
import { NotificationList } from "../views/notifications";

const app = new Hono<AppEnv>();

type Work = ({ kind: "task" } & TaskView) | ({ kind: "action_item" } & ActionItemView);

/** 自分のタスクの欄に出す件数 */
const MY_WORK_LIMIT = 10;

function SectionHead({ title, href, more = "すべて見る" }: { title: string; href?: string; more?: string }) {
  return (
    <div class="section-head">
      <h2>{title}</h2>
      {href ? (
        <a class="small" href={href}>
          {more}
        </a>
      ) : null}
    </div>
  );
}

function CommissionRow({ cm, today, payment = false }: { cm: CommissionView; today: string; payment?: boolean }) {
  return (
    <div class="list-item">
      <div class="grow">
        <a class="title" href={`/commissions/${cm.id}`}>
          {cm.title}
        </a>
        <div class="meta">
          {cm.vendor_name}
          {cm.release_title ? ` ・${cm.release_title}` : ""}
          {cm.owner_name ? ` ・窓口 ${cm.owner_name}` : ""}
        </div>
      </div>
      {payment ? (
        <>
          <span class="amount">
            <Yen amount={cm.amount} />
          </span>
          {cm.payment_due_date ? <Due due={cm.payment_due_date} today={today} done={false} /> : <span class="due due-none">支払予定日 未定</span>}
        </>
      ) : (
        <Due due={cm.due_date} today={today} done={cm.status === "delivered"} />
      )}
    </div>
  );
}

app.get("/", async (c) => {
  const db = c.env.DB;
  const me = c.get("user");
  const today = todayJst();
  const [tasks, actions, releases, commissions, decisions, releaseNames, tools, notes] = await Promise.all([
    listTasks(db, { assignee: me.id, releaseId: null, status: "open", due: "all", today, soonUntil: addDays(today, 7) }),
    listActionItems(db, { assigneeId: me.id, status: "open" }),
    listReleases(db, today),
    listCommissions(db, { status: "open", releaseId: null, vendorId: null }),
    searchDecisions(db, { q: "", tag: "", releaseId: null, from: addDays(today, -30), to: null, history: false }),
    releaseOptions(db),
    listTools(db),
    listNotifications(db, me.id, { onlyUnread: true, limit: 5 }),
  ]);
  // タスクにしたアクションアイテムはタスクとして出す
  const work = mergeMyWork<Work>([
    ...tasks.map((t) => ({ ...t, kind: "task" as const })),
    ...actions.filter((a) => a.task_id === null).map((a) => ({ ...a, kind: "action_item" as const })),
  ]);
  const shown = work.slice(0, MY_WORK_LIMIT);
  const active = releases.filter((r) => ACTIVE_RELEASE_STATUSES.includes(r.status));
  const pending = pendingCommissions(commissions, today);
  const pendingCount = pending.delivery.length + pending.acceptance.length + pending.payment.length;
  const recent = decisions.slice(0, 5);
  const names = new Map(releaseNames.map((r) => [r.id, r.title]));
  const csrf = c.get("csrf");

  return render(
    c,
    "PhosHUB",
    <>
      <div class="page-head hero">
        <div>
          <h1>ホーム</h1>
          <div class="meta">{formatLong(today)}</div>
        </div>
      </div>

      <section class="section" style="margin-top:0">
        <SectionHead title="自分のタスク" href="/tasks" />
        <div class="card">
          {shown.length === 0 ? (
            <Empty text="担当している未完了のタスクとアクションアイテムはありません。" />
          ) : (
            <div class="list">
              {shown.map((w) =>
                w.kind === "task" ? (
                  <div class="list-item">
                    <div class="grow">
                      <a class="title" href={`/tasks/${w.id}`}>
                        {taskLabel(w)}
                      </a>
                      <div class="meta">{w.release_title}</div>
                    </div>
                    <Due due={w.due_date} today={today} done={false} />
                    <Status status={w.status} />
                  </div>
                ) : (
                  <div class="list-item">
                    <div class="grow">
                      <a class="title" href={`/action-items/${w.id}`}>
                        {w.content}
                      </a>
                      <div class="meta">アクションアイテム{w.meeting_title ? ` ・会議「${w.meeting_title}」` : ""}</div>
                    </div>
                    <Due due={w.due_date} today={today} done={false} />
                    <span class="tag action-open">未完了</span>
                  </div>
                ),
              )}
            </div>
          )}
        </div>
        {work.length > shown.length ? (
          <p class="small muted">
            ほかに {work.length - shown.length}件あります。<a href="/tasks">タスク</a>と<a href="/action-items">アクションアイテム</a>の一覧で見られます。
          </p>
        ) : null}
      </section>

      <section class="section">
        <SectionHead title="進行中の作品" href="/releases" />
        <div class="card">
          {active.length === 0 ? (
            <Empty text="進行中の作品はありません。" action={<a class="btn" href="/releases/new">作品を作る</a>} />
          ) : (
            <div class="list">
              {active.map((r) => {
                const pct = r.task_count ? Math.round((r.done_count / r.task_count) * 100) : 0;
                return (
                  <div class="list-item">
                    <div class="grow">
                      <a class="title" href={`/releases/${r.id}`}>
                        {r.title}
                      </a>
                      <div class="meta">
                        {RELEASE_STATUS_LABEL[r.status]}
                        {r.event_date ? ` ・${r.event_name ? `${r.event_name} ` : ""}${formatShort(r.event_date, today)}` : r.event_name ? ` ・${r.event_name}` : ""}
                        {r.overdue_count > 0 ? <span style="color:var(--danger)"> ・期限切れ {r.overdue_count}件</span> : null}
                      </div>
                    </div>
                    {r.submission_deadline ? (
                      <span title="入稿締切">
                        <Due due={r.submission_deadline} today={today} done={false} />
                      </span>
                    ) : (
                      <span class="due due-none">入稿締切 未定</span>
                    )}
                    <div class="progress" style="min-width:120px" title="完了したタスク / タスク">
                      <div class="progress-bar" aria-hidden="true">
                        <span style={`width:${pct}%`} />
                      </div>
                      <span class="mono small">
                        {r.done_count}/{r.task_count}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section class="section">
        <SectionHead title="対応待ちの外注" href="/commissions" />
        <div class="card">
          {pendingCount === 0 ? (
            <Empty text="納期が近い依頼、検収や支払いを待っている依頼はありません。" />
          ) : (
            <>
              {pending.delivery.length > 0 ? (
                <>
                  <div class="pending-head">納品待ち(納期が14日以内か、過ぎたもの)</div>
                  <div class="list">
                    {pending.delivery.map((cm) => (
                      <CommissionRow cm={cm} today={today} />
                    ))}
                  </div>
                </>
              ) : null}
              {pending.acceptance.length > 0 ? (
                <>
                  <div class="pending-head">検収待ち</div>
                  <div class="list">
                    {pending.acceptance.map((cm) => (
                      <CommissionRow cm={cm} today={today} />
                    ))}
                  </div>
                </>
              ) : null}
              {pending.payment.length > 0 ? (
                <>
                  <div class="pending-head">支払い待ち</div>
                  <div class="list">
                    {pending.payment.map((cm) => (
                      <CommissionRow cm={cm} today={today} payment />
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
      </section>

      <section class="section">
        <SectionHead title="最近の決定事項" href="/decisions" />
        <div class="card">
          <DecisionList list={recent} releases={names} empty="この30日に決まったことはありません。" />
        </div>
      </section>

      {tools.length > 0 ? (
        <section class="section">
          <h2>ツール</h2>
          <div class="tools">
            {tools.map((t) => (
              <a class="tool" href={t.url} rel="noopener">
                <span class="tool-name">
                  {t.name}
                  <Icon name="external" size={14} />
                </span>
                {t.description ? <span class="small muted">{t.description}</span> : null}
              </a>
            ))}
          </div>
        </section>
      ) : null}

      <section class="section">
        <SectionHead title="お知らせ" href="/notifications" />
        <div class="card">
          <NotificationList list={notes} csrf={csrf} empty="未読のお知らせはありません。" />
        </div>
      </section>
    </>,
  );
});

export default app;
