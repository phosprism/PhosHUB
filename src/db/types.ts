import type { ReleaseStatus, TaskStatus } from "../domain/status";

export type Release = {
  id: number;
  title: string;
  event_name: string;
  event_date: string | null;
  submission_deadline: string | null;
  status: ReleaseStatus;
  buffer_days: number;
  memo: string;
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
