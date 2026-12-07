-- 楽曲に付く、工程のないタスク(楽曲タスク)を作れるようにする(DESIGN.md 3.2)
-- SQLite は CHECK 制約を変えられないので、tasks を作り直す。行と ID はそのまま移す
-- action_items.task_id が tasks を参照している。参照したまま tasks を消すと外部キーの違反が残るので、
-- 作り直すあいだは task_id を別のテーブルに退避して空にし、作り直したあとで同じ値に戻す
PRAGMA defer_foreign_keys = true;

CREATE TABLE action_item_task_backup (action_item_id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL);
INSERT INTO action_item_task_backup (action_item_id, task_id) SELECT id, task_id FROM action_items WHERE task_id IS NOT NULL;
UPDATE action_items SET task_id = NULL WHERE task_id IS NOT NULL;

CREATE TABLE tasks_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  song_id INTEGER REFERENCES songs(id),
  step_id INTEGER REFERENCES release_steps(id),
  title TEXT NOT NULL DEFAULT '',            -- 作品タスクと楽曲タスクの名前。楽曲 × 工程のタスクでは空
  assignee_id INTEGER REFERENCES users(id),
  due_date TEXT,
  due_date_manual INTEGER NOT NULL DEFAULT 0 CHECK (due_date_manual IN (0, 1)),
  days_before_deadline INTEGER CHECK (days_before_deadline IS NULL OR days_before_deadline >= 0),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'review', 'done')),
  memo TEXT NOT NULL DEFAULT '',
  ref_url TEXT NOT NULL DEFAULT '',
  completed_at TEXT,
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id),
  -- 工程のあるタスクは必ず楽曲に付く。楽曲だけのタスク(工程なし)は許す
  CHECK (step_id IS NULL OR song_id IS NOT NULL)
);

INSERT INTO tasks_new (id, release_id, song_id, step_id, title, assignee_id, due_date, due_date_manual, days_before_deadline, status, memo, ref_url,
  completed_at, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by)
SELECT id, release_id, song_id, step_id, title, assignee_id, due_date, due_date_manual, days_before_deadline, status, memo, ref_url,
  completed_at, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by
FROM tasks;

DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;

CREATE INDEX tasks_release ON tasks(release_id);
CREATE INDEX tasks_assignee ON tasks(assignee_id);
CREATE INDEX tasks_song ON tasks(song_id);
CREATE UNIQUE INDEX tasks_song_step ON tasks(song_id, step_id) WHERE deleted_at IS NULL AND step_id IS NOT NULL;

UPDATE action_items SET task_id = (SELECT b.task_id FROM action_item_task_backup b WHERE b.action_item_id = action_items.id)
  WHERE id IN (SELECT action_item_id FROM action_item_task_backup);
DROP TABLE action_item_task_backup;
