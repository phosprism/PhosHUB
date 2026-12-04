// ステータスと遷移の可否(DESIGN.md 7 章)。表にない遷移はサーバーで断る

export const TASK_STATUSES = ["todo", "doing", "review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "未着手",
  doing: "進行中",
  review: "確認待ち",
  done: "完了",
};

/** レベルメーターで点く目盛りの数(docs/ui.md の目印) */
export const TASK_METER: Record<TaskStatus, number> = { todo: 0, doing: 2, review: 3, done: 4 };

const TASK_FLOW: Record<TaskStatus, TaskStatus[]> = {
  todo: ["doing"],
  doing: ["todo", "review", "done"],
  review: ["doing", "done"],
  done: ["doing"],
};

/** 遷移ボタンの文言 */
export const TASK_ACTION_LABEL: Record<string, string> = {
  "todo>doing": "着手する",
  "doing>todo": "未着手に戻す",
  "doing>review": "確認を依頼する",
  "doing>done": "完了にする",
  "review>doing": "差し戻す",
  "review>done": "完了にする",
  "done>doing": "再開する",
};

export function isTaskStatus(s: string): s is TaskStatus {
  return (TASK_STATUSES as readonly string[]).includes(s);
}

export function canMoveTask(from: TaskStatus, to: TaskStatus): boolean {
  return TASK_FLOW[from].includes(to);
}

export function nextTaskStatuses(from: TaskStatus): TaskStatus[] {
  return TASK_FLOW[from];
}

export const RELEASE_STATUSES = ["planning", "production", "submitted", "released", "cancelled"] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

export const RELEASE_STATUS_LABEL: Record<ReleaseStatus, string> = {
  planning: "企画中",
  production: "制作中",
  submitted: "入稿済",
  released: "頒布済",
  cancelled: "中止",
};

/** 進行中として扱う作品(ダッシュボードの「進行中の作品」) */
export const ACTIVE_RELEASE_STATUSES: ReleaseStatus[] = ["planning", "production"];

const RELEASE_ORDER: ReleaseStatus[] = ["planning", "production", "submitted", "released"];

export function isReleaseStatus(s: string): s is ReleaseStatus {
  return (RELEASE_STATUSES as readonly string[]).includes(s);
}

/**
 * 作品のステータス遷移
 * - 先へは飛ばして進めてよい(記録が遅れた場合のため)
 * - 戻すのは1つ前まで
 * - どこからでも中止にでき、中止からは企画中に戻せる
 */
export function canMoveRelease(from: ReleaseStatus, to: ReleaseStatus): boolean {
  if (from === to) return false;
  if (to === "cancelled") return true;
  if (from === "cancelled") return to === "planning";
  const a = RELEASE_ORDER.indexOf(from);
  const b = RELEASE_ORDER.indexOf(to);
  return b > a || b === a - 1;
}
