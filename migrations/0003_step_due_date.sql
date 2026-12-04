-- 工程の締切を日付で決められるようにする(DESIGN.md 8 章)
-- 入っていれば、逆算より優先してその工程の締切にし、その前の工程はこの日付から逆算する
ALTER TABLE release_steps ADD COLUMN due_date TEXT;
