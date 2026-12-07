// テスト用の D1。Node 組み込みの SQLite に migrations/ を当てて、使っている API だけを真似る。
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

class FakeStatement {
  constructor(
    private db: DatabaseSync,
    readonly sql: string,
    private params: SQLInputValue[] = [],
  ) {}
  bind(...params: unknown[]) {
    return new FakeStatement(this.db, this.sql, params as SQLInputValue[]);
  }
  async first<T>() {
    return ((this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[], success: true, meta: {} };
  }
  async run() {
    const info = this.db.prepare(this.sql).run(...this.params);
    return { success: true, results: [], meta: { changes: Number(info.changes) } };
  }
}

export function createFakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON"); // D1 と同じく外部キーを効かせる
  db.limits.compoundSelect = 5; // D1 は UNION でつなげる SELECT を5つまでしか許さない
  const dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const d1 = {
    prepare: (sql: string) => new FakeStatement(db, sql),
    batch: async (stmts: FakeStatement[]) => {
      const out: unknown[] = [];
      // D1 と同じく、batch は1つのトランザクションとして動かし、SELECT の結果も返す
      db.exec("BEGIN");
      try {
        for (const s of stmts) out.push(/^\s*(SELECT|WITH)\b/i.test(s.sql) ? await s.all() : await s.run());
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return out;
    },
  };
  return { d1: d1 as unknown as D1Database, raw: db };
}
