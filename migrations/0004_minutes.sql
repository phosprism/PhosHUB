-- フェーズ3: 会議と議事録、決定事項、アクションアイテム(DESIGN.md 3.4、5 章)

CREATE TABLE meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  held_on TEXT NOT NULL,
  title TEXT NOT NULL,
  agenda TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  guests TEXT NOT NULL DEFAULT '',            -- メンバー以外の参加者(自由記述)
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE INDEX meetings_held_on ON meetings(held_on);

CREATE TABLE meeting_attendees (
  meeting_id INTEGER NOT NULL REFERENCES meetings(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (meeting_id, user_id)
);

CREATE TABLE decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  detail_md TEXT NOT NULL DEFAULT '',
  decided_on TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new', 'change', 'revoke')),
  supersedes_id INTEGER REFERENCES decisions(id),
  meeting_id INTEGER REFERENCES meetings(id),
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id),
  CHECK ((kind = 'new') = (supersedes_id IS NULL))
);
-- 1つの決定事項を置き換えられるのは1件だけ(履歴を枝分かれさせない)
CREATE UNIQUE INDEX decisions_supersedes ON decisions(supersedes_id) WHERE deleted_at IS NULL AND supersedes_id IS NOT NULL;
CREATE INDEX decisions_meeting ON decisions(meeting_id);
CREATE INDEX decisions_decided_on ON decisions(decided_on);

CREATE TABLE decision_releases (
  decision_id INTEGER NOT NULL REFERENCES decisions(id),
  release_id INTEGER NOT NULL REFERENCES releases(id),
  PRIMARY KEY (decision_id, release_id)
);
CREATE INDEX decision_releases_release ON decision_releases(release_id);

CREATE TABLE decision_tags (
  decision_id INTEGER NOT NULL REFERENCES decisions(id),
  tag TEXT NOT NULL,
  PRIMARY KEY (decision_id, tag)
);
CREATE INDEX decision_tags_tag ON decision_tags(tag);

CREATE TABLE action_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  assignee_id INTEGER REFERENCES users(id),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  meeting_id INTEGER REFERENCES meetings(id),
  decision_id INTEGER REFERENCES decisions(id),
  task_id INTEGER UNIQUE REFERENCES tasks(id),  -- 変換したタスク
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE INDEX action_items_assignee ON action_items(assignee_id);
CREATE INDEX action_items_meeting ON action_items(meeting_id);
CREATE INDEX action_items_decision ON action_items(decision_id);
