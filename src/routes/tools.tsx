// ツール一覧(ほかの Phos シリーズへのリンク)。メンバーも追加・編集・削除できる
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { createTool, deleteTool, getTool, listTools, updateTool, type ToolInput } from "../db/tools";
import { back, clip, idParam, intOrNull, notFound, readForm, render, urlOrEmpty, type Form } from "./helpers";
import { Csrf, Empty, PostButton } from "../views/ui";

const app = new Hono<AppEnv>();


function readTool(f: Form): ToolInput | string {
  const name = clip(f.get("name"), 40);
  const rawUrl = f.get("url");
  const url = urlOrEmpty(clip(rawUrl, 500));
  if (!name || !url) return "名前と、http か https で始まる URL を入れてください。";
  const order = f.get("sort_order");
  const sort_order = order === "" ? 0 : intOrNull(order);
  if (sort_order === null) return "並び順は 0 以上の整数で入れてください。";
  return { name, url, description: clip(f.get("description"), 200), sort_order };
}

app.get("/tools", async (c) => {
  const tools = await listTools(c.env.DB);
  const csrf = c.get("csrf");
  const next = Math.max(0, ...tools.map((t) => t.sort_order)) + 10;
  return render(
    c,
    "ツール一覧",
    <>
      <div class="page-head">
        <div>
          <h1>ツール一覧</h1>
          <div class="meta">ホームに出す、ほかの Phos シリーズへのリンクです。並び順の小さいものから出します。</div>
        </div>
      </div>
      {tools.length === 0 ? (
        <div class="card">
          <Empty text="ツールはまだありません。" />
        </div>
      ) : (
        <div class="table-wrap">
          <table class="stack">
            <thead>
              <tr>
                <th>名前</th>
                <th>URL</th>
                <th>説明</th>
                <th>並び順</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tools.map((t) => {
                const fid = `tool-${t.id}`;
                return (
                  <tr>
                    <td>
                      <form id={fid} method="post" action={`/tools/${t.id}`}>
                        <Csrf token={csrf} />
                      </form>
                      <input form={fid} type="text" name="name" value={t.name} required maxlength={40} aria-label="名前" />
                    </td>
                    <td>
                      <input form={fid} type="url" name="url" value={t.url} required maxlength={500} aria-label="URL" />
                    </td>
                    <td>
                      <input form={fid} type="text" name="description" value={t.description} maxlength={200} aria-label="説明" />
                    </td>
                    <td style="width:96px">
                      <input form={fid} type="number" name="sort_order" value={String(t.sort_order)} min="0" aria-label="並び順" />
                    </td>
                    <td>
                      <div class="actions">
                        <button form={fid} type="submit" class="btn btn-sm">
                          保存する
                        </button>
                        <PostButton action={`/tools/${t.id}/delete`} csrf={csrf} label="削除する" kind="btn-danger" confirm={`「${t.name}」を削除します。よろしいですか。`} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <section class="section">
        <h2>ツールを追加する</h2>
        <form method="post" action="/tools" class="form card card-body">
          <Csrf token={csrf} />
          <div class="row">
            <label class="field">
              <span>
                名前<span class="req">必須</span>
              </span>
              <input type="text" name="name" required maxlength={40} />
            </label>
            <label class="field">
              <span>
                URL<span class="req">必須</span>
              </span>
              <input type="url" name="url" required maxlength={500} placeholder="https://" />
            </label>
          </div>
          <div class="row">
            <label class="field">
              <span>説明</span>
              <input type="text" name="description" maxlength={200} />
            </label>
            <label class="field" style="max-width:120px">
              <span>並び順</span>
              <input type="number" name="sort_order" min="0" value={String(next)} />
            </label>
          </div>
          <div>
            <button type="submit" class="btn btn-primary">
              追加する
            </button>
          </div>
        </form>
      </section>
    </>,
  );
});

app.post("/tools", async (c) => {
  const t = readTool(await readForm(c));
  if (typeof t === "string") return back(c, "/tools", "error", t);
  await createTool(c.env.DB, c.get("user").id, t);
  return back(c, "/tools", "ok", `「${t.name}」を追加しました。`);
});

app.post("/tools/:id", async (c) => {
  const id = idParam(c);
  const before = id === null ? null : await getTool(c.env.DB, id);
  if (!before) return notFound(c);
  const t = readTool(await readForm(c));
  if (typeof t === "string") return back(c, "/tools", "error", t);
  await updateTool(c.env.DB, c.get("user").id, before, t);
  return back(c, "/tools", "ok", "保存しました。");
});

app.post("/tools/:id/delete", async (c) => {
  const id = idParam(c);
  const tool = id === null ? null : await getTool(c.env.DB, id);
  if (!tool) return notFound(c);
  await deleteTool(c.env.DB, c.get("user").id, tool);
  return back(c, "/tools", "ok", `「${tool.name}」を削除しました。`);
});

export default app;
