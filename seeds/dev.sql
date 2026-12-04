-- ローカル用のシードデータ。人、作品、曲名はすべて架空
-- 開発用ログイン: /dev/login?sub=1001&name=開発用 で「架空 一郎」として入れる

INSERT INTO users (id, discord_id, display_name, username, circle_name, role, created_at, updated_at) VALUES
  (1, '1001', '架空 一郎', 'kaku1', 'いちろう', 'admin', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (2, '1002', '見本 花子', 'mihon2', '', 'member', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (3, '1003', '例示 太郎', 'reiji3', 'たろう', 'member', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

INSERT INTO vendors (id, name, contact, created_at, updated_at) VALUES
  (1, 'ゲスト歌手A', 'メール', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

-- 入稿締切 2027-02-20、余裕 5日。最後の工程(マスタリング 3日)の締切は 2027-02-15
INSERT INTO releases (id, title, event_name, event_date, submission_deadline, status, buffer_days, created_at, created_by, updated_at, updated_by) VALUES
  (1, '架空アレンジ集 Vol.1', '春のイベント', '2027-03-21', '2027-02-20', 'production', 5, '2026-12-01T00:00:00Z', 1, '2026-12-01T00:00:00Z', 1),
  (2, '見本ピアノ集', '', NULL, NULL, 'planning', 0, '2026-12-01T00:00:00Z', 1, '2026-12-01T00:00:00Z', 1);

INSERT INTO release_steps (id, release_id, name, sort_order, duration_days, created_at, updated_at) VALUES
  (1, 1, '作曲・編曲', 1, 30, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (2, 1, '録音', 2, 14, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (3, 1, 'ミックス', 3, 10, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (4, 1, 'マスタリング', 4, 3, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (5, 2, '作曲・編曲', 1, NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (6, 2, '録音', 2, NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

INSERT INTO songs (id, release_id, track_no, title, created_at, updated_at) VALUES
  (1, 1, 1, '夜明けの見本', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (2, 1, 2, '架空の庭', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (3, 1, 3, '仮題3', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

INSERT INTO song_originals (song_id, original_work, original_title, sort_order) VALUES
  (1, '架空の原作', '架空の原曲A', 1),
  (2, '架空の原作', '架空の原曲B', 1),
  (2, '別の架空の原作', '架空の原曲C', 2);

INSERT INTO song_credits (song_id, role, user_id, vendor_id, sort_order) VALUES
  (1, '編曲', 1, NULL, 1),
  (1, 'ボーカル', NULL, 1, 2),
  (2, '編曲', 3, NULL, 1);

-- 工程の締切: マスタリング 2027-02-15、ミックス 2027-02-12、録音 2027-02-02、作曲・編曲 2027-01-19
INSERT INTO tasks (release_id, song_id, step_id, assignee_id, due_date, status, completed_at, created_at, updated_at) VALUES
  (1, 1, 1, 1, '2027-01-19', 'done', '2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 1, 2, 2, '2027-02-02', 'doing', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 1, 3, 1, '2027-02-12', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 1, 4, NULL, '2027-02-15', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 2, 1, 3, '2027-01-19', 'review', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 2, 2, NULL, '2027-02-02', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 2, 3, 1, '2027-02-12', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 2, 4, NULL, '2027-02-15', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 3, 1, 1, '2026-12-01', 'doing', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 3, 2, NULL, '2027-02-02', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 3, 3, NULL, '2027-02-12', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, 3, 4, NULL, '2027-02-15', 'todo', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
-- 仮題3 の作曲・編曲は、手で決めた締切(期限切れ)の例
UPDATE tasks SET due_date_manual = 1 WHERE song_id = 3 AND step_id = 1;

INSERT INTO tasks (release_id, title, assignee_id, due_date, days_before_deadline, status, created_at, updated_at) VALUES
  (1, 'ジャケットイラスト', 2, '2027-01-21', 30, 'doing', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (1, '告知画像', NULL, '2027-02-06', 14, 'todo', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

-- フェーズ2: 取引先と外注依頼(すべて架空。金額も説明用の仮の値)
INSERT INTO vendors (id, name, contact, memo, created_at, updated_at) VALUES
  (2, '架空イラストレーターB', 'X の DM', '', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (3, '見本マスタリングC', 'メール', '', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

INSERT INTO vendor_roles (vendor_id, role) VALUES (1, 'vocal'), (2, 'illustration'), (2, 'design'), (3, 'mastering');
INSERT INTO vendor_links (vendor_id, label, url, sort_order) VALUES (2, 'ポートフォリオ', 'https://example.com/portfolio', 1);

INSERT INTO commissions (id, vendor_id, release_id, song_id, title, description, owner_id, due_date, status, credit_text, secondary_use, created_at, updated_at) VALUES
  (1, 2, 1, NULL, 'ジャケットイラスト', 'A4 横、背景あり', 2, '2027-01-15', 'in_progress', 'Illustration: 架空イラストレーターB', 'ask', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (2, 1, 1, 1, 'ボーカル録り', '1曲分の歌唱', 1, '2026-12-10', 'agreed', 'Vocal: ゲスト歌手A', 'allowed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
  (3, 3, 1, NULL, 'マスタリング', '全3曲', 1, '2027-02-14', 'proposed', '', 'unknown', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

INSERT INTO commission_payments (commission_id, amount, payment_due_date, updated_at) VALUES
  (1, 30000, '2027-02-28', '2026-12-01T00:00:00Z'),
  (2, 10000, '2027-01-31', '2026-12-01T00:00:00Z'),
  (3, NULL, NULL, '2026-12-01T00:00:00Z');
