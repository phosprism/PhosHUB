-- Google Drive のファイルと楽曲の紐づけ(DESIGN.md 3.2「Drive のファイル」)
-- 列とテーブルを足すだけ。既存のデータは変えない

ALTER TABLE releases ADD COLUMN drive_folder_id TEXT;   -- 作品のファイルを置く Drive のフォルダ
ALTER TABLE releases ADD COLUMN drive_synced_at TEXT;   -- 最後に Drive から読み込んだ日時

-- Drive から読み込んだファイルの一覧。読み込むたびに作品の分を入れ替える(Drive の写しなので論理削除しない)
CREATE TABLE drive_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL REFERENCES releases(id),
  drive_id TEXT NOT NULL,
  name TEXT NOT NULL,
  song_id INTEGER REFERENCES songs(id),           -- 紐づけた楽曲。紐づけられなければ NULL
  step_id INTEGER REFERENCES release_steps(id),   -- 工程名があれば、その工程
  version INTEGER,                                -- v2 なら 2
  modified_at TEXT,
  problem TEXT,                                   -- 紐づけられなかった理由
  note TEXT,                                      -- 紐づけたが、ファイル名を直したほうがよい点
  synced_at TEXT NOT NULL
);
CREATE INDEX drive_files_release ON drive_files(release_id);
CREATE INDEX drive_files_song ON drive_files(song_id);
