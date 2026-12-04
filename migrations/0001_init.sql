-- PhosHUB のフェーズ1のスキーマ(DESIGN.md 5 章)
-- 日付は YYYY-MM-DD(日本時間の暦日)、日時は ISO 8601(UTC)の TEXT で持つ

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id TEXT NOT NULL UNIQUE,          -- PhosSSO の sub
  display_name TEXT NOT NULL,               -- PhosSSO から取り込む表示名
  username TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  circle_name TEXT NOT NULL DEFAULT '',     -- サークルでの活動名。空なら display_name を使う
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  disabled_at TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);

CREATE TABLE releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  event_name TEXT NOT NULL DEFAULT '',
  event_date TEXT,
  submission_deadline TEXT,
  status TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'production', 'submitted', 'released', 'cancelled')),
  buffer_days INTEGER NOT NULL DEFAULT 0 CHECK (buffer_days >= 0),
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);

CREATE TABLE release_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  duration_days INTEGER CHECK (duration_days IS NULL OR duration_days >= 0),
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE INDEX release_steps_release ON release_steps(release_id);

CREATE TABLE songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  track_no INTEGER,
  title TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE INDEX songs_release ON songs(release_id);

CREATE TABLE song_originals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id INTEGER NOT NULL REFERENCES songs(id),
  original_work TEXT NOT NULL,
  original_title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX song_originals_song ON song_originals(song_id);

-- 取引先。画面と依頼はフェーズ2で作る。楽曲の担当者から参照するので先に置く
CREATE TABLE vendors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);

CREATE TABLE song_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id INTEGER NOT NULL REFERENCES songs(id),
  role TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  vendor_id INTEGER REFERENCES vendors(id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  CHECK ((user_id IS NULL) <> (vendor_id IS NULL))
);
CREATE INDEX song_credits_song ON song_credits(song_id);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  song_id INTEGER REFERENCES songs(id),
  step_id INTEGER REFERENCES release_steps(id),
  title TEXT NOT NULL DEFAULT '',            -- 作品タスクの名前。楽曲 × 工程のタスクでは空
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
  CHECK ((song_id IS NULL) = (step_id IS NULL))
);
CREATE INDEX tasks_release ON tasks(release_id);
CREATE INDEX tasks_assignee ON tasks(assignee_id);
CREATE UNIQUE INDEX tasks_song_step ON tasks(song_id, step_id) WHERE deleted_at IS NULL AND song_id IS NOT NULL;

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),     -- cron のときは NULL
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'restore', 'status')),
  summary TEXT NOT NULL,
  changes TEXT                              -- 変わった列の変更前後(JSON)
);
CREATE INDEX audit_logs_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX audit_logs_at ON audit_logs(at);

-- ツール一覧の初期値
INSERT INTO tools (name, url, description, sort_order, created_at, updated_at) VALUES
  ('PhosSSO', 'https://sso.phosprism.com', 'Discord アカウントでのログインと、サービスの許可の管理', 1, '2026-12-04T00:00:00.000Z', '2026-12-04T00:00:00.000Z'),
  ('PhosMFA', 'https://auth.phosprism.com', '共有アカウントの認証コード', 2, '2026-12-04T00:00:00.000Z', '2026-12-04T00:00:00.000Z'),
  ('Phos会計', 'https://kaikei.phosprism.com', '支出の申請と精算', 3, '2026-12-04T00:00:00.000Z', '2026-12-04T00:00:00.000Z');
