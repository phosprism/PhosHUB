-- フェーズ2: 取引先台帳と外注依頼(DESIGN.md 5 章)

CREATE TABLE vendor_roles (
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  role TEXT NOT NULL CHECK (role IN ('illustration', 'vocal', 'mastering', 'mixing', 'design', 'performance', 'other')),
  PRIMARY KEY (vendor_id, role)
);

CREATE TABLE vendor_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  label TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX vendor_links_vendor ON vendor_links(vendor_id);

CREATE TABLE commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  release_id INTEGER REFERENCES releases(id),
  song_id INTEGER REFERENCES songs(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id INTEGER REFERENCES users(id),     -- 窓口のメンバー
  due_date TEXT,                             -- 納期
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'agreed', 'in_progress', 'delivered', 'accepted', 'paid', 'cancelled')),
  cancelled_from TEXT,                       -- キャンセルする前のステータス。管理者が誤操作を戻すときに使う
  credit_text TEXT NOT NULL DEFAULT '',
  secondary_use TEXT NOT NULL DEFAULT 'unknown' CHECK (secondary_use IN ('allowed', 'denied', 'ask', 'unknown')),
  rights_memo TEXT NOT NULL DEFAULT '',
  deliverable_url TEXT NOT NULL DEFAULT '',
  delivered_on TEXT,
  accepted_on TEXT,
  cancel_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE INDEX commissions_vendor ON commissions(vendor_id);
CREATE INDEX commissions_release ON commissions(release_id);
CREATE INDEX commissions_owner ON commissions(owner_id);

-- 支払い。編集できる人が違い、将来 Phos会計と連携するので依頼の本体と分ける
CREATE TABLE commission_payments (
  commission_id INTEGER PRIMARY KEY REFERENCES commissions(id),
  amount INTEGER CHECK (amount IS NULL OR amount >= 0),   -- 円、税込の総額
  payment_due_date TEXT,
  paid_on TEXT,
  accounting_ref TEXT NOT NULL DEFAULT '',                -- Phos会計の支出 ID(v1 は使わない)
  memo TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id)
);
