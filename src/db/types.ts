import type { CommissionStatus, ReleaseStatus, SecondaryUse, TaskStatus } from "../domain/status";

export type Release = {
  id: number;
  title: string;
  event_name: string;
  event_date: string | null;
  submission_deadline: string | null;
  status: ReleaseStatus;
  buffer_days: number;
  memo: string;
  drive_folder_id: string | null;
  drive_synced_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type Step = {
  id: number;
  release_id: number;
  name: string;
  sort_order: number;
  duration_days: number | null;
  /** 日付で決めた締切。入っていれば逆算より優先する */
  due_date: string | null;
};

export type Song = {
  id: number;
  release_id: number;
  track_no: number | null;
  title: string;
  memo: string;
};

export type SongOriginal = { id: number; song_id: number; original_work: string; original_title: string; sort_order: number };

export type SongCredit = {
  id: number;
  song_id: number;
  role: string;
  user_id: number | null;
  vendor_id: number | null;
  sort_order: number;
  /** 表示名(メンバーなら活動名か表示名、取引先なら名前) */
  person: string;
};

export type Task = {
  id: number;
  release_id: number;
  song_id: number | null;
  step_id: number | null;
  title: string;
  assignee_id: number | null;
  due_date: string | null;
  due_date_manual: number;
  days_before_deadline: number | null;
  status: TaskStatus;
  memo: string;
  ref_url: string;
  completed_at: string | null;
  updated_at: string;
};

/** 一覧や詳細で使う、名前を結合したタスク */
export type TaskView = Task & {
  release_title: string;
  song_title: string | null;
  track_no: number | null;
  step_name: string | null;
  step_duration: number | null;
  assignee_name: string | null;
};

export type Tool = { id: number; name: string; url: string; description: string; sort_order: number };

export type AuditRow = {
  id: number;
  at: string;
  user_id: number | null;
  user_name: string | null;
  entity_type: string;
  entity_id: number;
  action: string;
  summary: string;
  changes: string | null;
};

export type Vendor = { id: number; name: string; contact: string; memo: string; updated_at: string };
export type VendorLink = { id: number; vendor_id: number; label: string; url: string; sort_order: number };

export type Commission = {
  id: number;
  vendor_id: number;
  release_id: number | null;
  song_id: number | null;
  title: string;
  description: string;
  owner_id: number | null;
  due_date: string | null;
  status: CommissionStatus;
  cancelled_from: CommissionStatus | null;
  credit_text: string;
  secondary_use: SecondaryUse;
  rights_memo: string;
  deliverable_url: string;
  delivered_on: string | null;
  accepted_on: string | null;
  cancel_reason: string;
  updated_at: string;
};

/** 名前と支払いを結合した外注依頼 */
export type CommissionView = Commission & {
  vendor_name: string;
  release_title: string | null;
  song_title: string | null;
  owner_name: string | null;
  amount: number | null;
  payment_due_date: string | null;
  paid_on: string | null;
  payment_memo: string;
  accounting_ref: string;
};
