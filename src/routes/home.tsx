// ホーム。ダッシュボードはフェーズ4で作る。それまでは自分のタスクと進行中の作品を出す
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { addDays, formatLong, todayJst } from "../domain/dates";
import { ACTIVE_RELEASE_STATUSES, RELEASE_STATUS_LABEL } from "../domain/status";
import { listReleases, listTasks, taskLabel } from "../db/production";
import { listTools } from "../db/tools";
import { render } from "./helpers";
import { Due, Empty, Icon, Status } from "../views/ui";

const app = new Hono<AppEnv>();

app.get("/", async (c) => {
  const db = c.env.DB;
  const me = c.get("user");
  const today = todayJst();
  const [tasks, releases, tools] = await Promise.all([
    listTasks(db, { assignee: me.id, releaseId: null, status: "open", due: "all", today, soonUntil: addDays(today, 7) }),
    listReleases(db, today),
    listTools(db),
  ]);
  const active = releases.filter((r) => ACTIVE_RELEASE_STATUSES.includes(r.status));
  const shown = tasks.slice(0, 10);
  return render(
    c,
    "PhosHUB",
    <>
      <div class="page-head">
        <div>
          <h1>ホーム</h1>
          <div class="meta">{formatLong(today)}</div>
        </div>
      </div>

      <section class="section" style="margin-top:0">
        <div class="section-head">
          <h2>自分のタスク</h2>
          <a class="small" href="/tasks">
            すべて見る
          </a>
        </div>
        <div class="card">
          {shown.length === 0 ? (
            <Empty text="担当している未完了のタスクはありません。" />
          ) : (
            <div class="list">
              {shown.map((t) => (
                <div class="list-item">
                  <div class="grow">
                    <a class="title" href={`/tasks/${t.id}`}>
                      {taskLabel(t)}
                    </a>
                    <div class="meta">{t.release_title}</div>
                  </div>
                  <Due due={t.due_date} today={today} done={false} />
                  <Status status={t.status} />
                </div>
              ))}
            </div>
          )}
        </div>
        {tasks.length > shown.length ? <p class="small muted">ほかに {tasks.length - shown.length}件あります。</p> : null}
      </section>

      <section class="section">
        <div class="section-head">
          <h2>進行中の作品</h2>
          <a class="small" href="/releases">
            すべて見る
          </a>
        </div>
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
                        {r.overdue_count > 0 ? <span style="color:var(--danger)"> / 期限切れ {r.overdue_count}件</span> : null}
                      </div>
                    </div>
                    {r.submission_deadline ? <Due due={r.submission_deadline} today={today} done={false} /> : <span class="due due-none">入稿締切 未定</span>}
                    <div class="progress" style="min-width:120px">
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
    </>,
  );
});

export default app;
