-- フェーズ4: 通知(DESIGN.md 3.5)。v1 は画面に出すだけ
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('assigned', 'due_soon', 'overdue', 'delivered')),
  title TEXT NOT NULL,
  link TEXT NOT NULL,                 -- 開く画面のパス
  dedupe_key TEXT UNIQUE,             -- 締切の通知を二重に作らないためのキー。操作で出す通知は NULL
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX notifications_user ON notifications(user_id, read_at);
