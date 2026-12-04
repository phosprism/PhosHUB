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

/* ---------- 外注依頼(DESIGN.md 7.2) ---------- */

export const COMMISSION_STATUSES = ["proposed", "agreed", "in_progress", "delivered", "accepted", "paid", "cancelled"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

export const COMMISSION_STATUS_LABEL: Record<CommissionStatus, string> = {
  proposed: "打診中",
  agreed: "合意",
  in_progress: "制作中",
  delivered: "納品済",
  accepted: "検収済",
  paid: "支払済",
  cancelled: "キャンセル",
};

/** 納期をタスク一覧とマトリクスに出すステータス(合意から納品までのあいだ) */
export const COMMISSION_DUE_STATUSES: CommissionStatus[] = ["agreed", "in_progress"];

const COMMISSION_FLOW: Record<CommissionStatus, CommissionStatus[]> = {
  proposed: ["agreed", "cancelled"],
  agreed: ["in_progress", "cancelled"],
  in_progress: ["delivered", "cancelled"],
  delivered: ["in_progress", "accepted", "cancelled"],
  accepted: ["paid"],
  paid: [],
  cancelled: [],
};

/** 管理者が誤操作を直すときに戻せる、1つ前のステータス */
const COMMISSION_PREV: Partial<Record<CommissionStatus, CommissionStatus>> = {
  agreed: "proposed",
  in_progress: "agreed",
  delivered: "in_progress",
  accepted: "delivered",
  paid: "accepted",
};

export const COMMISSION_ACTION_LABEL: Record<string, string> = {
  "proposed>agreed": "合意した",
  "agreed>in_progress": "制作を始めた",
  "in_progress>delivered": "納品された",
  "delivered>in_progress": "リテイクを頼む",
  "delivered>accepted": "検収した",
  "accepted>paid": "支払った",
};

export function isCommissionStatus(s: string): s is CommissionStatus {
  return (COMMISSION_STATUSES as readonly string[]).includes(s);
}

export function isSecondaryUse(s: string): s is SecondaryUse {
  return s in SECONDARY_USE_LABEL;
}

export type SecondaryUse = "allowed" | "denied" | "ask" | "unknown";
export const SECONDARY_USE_LABEL: Record<SecondaryUse, string> = { allowed: "可", denied: "不可", ask: "要相談", unknown: "未確認" };

/** 管理者が戻せる先。キャンセルはキャンセルする前のステータスに戻す */
export function commissionPrev(from: CommissionStatus, cancelledFrom: CommissionStatus | null): CommissionStatus | null {
  if (from === "cancelled") return cancelledFrom;
  return COMMISSION_PREV[from] ?? null;
}

/** 通常の操作で進める先(キャンセルを含む)。支払済は管理者だけ */
export function commissionNext(from: CommissionStatus, admin: boolean): CommissionStatus[] {
  return COMMISSION_FLOW[from].filter((to) => to !== "paid" || admin);
}

export type CommissionMoveInput = {
  from: CommissionStatus;
  to: CommissionStatus;
  admin: boolean;
  cancelledFrom: CommissionStatus | null;
  /** 納品日か検収日(delivered と accepted のとき) */
  date: string | null;
  reason: string;
  amount: number | null;
  paidOn: string | null;
};

/**
 * 外注依頼のステータスを変えてよいか(DESIGN.md 7.2)
 * back は、管理者が誤操作を直すために1つ前へ戻す操作か
 */
export function checkCommissionMove(m: CommissionMoveInput): { ok: true; back: boolean } | { ok: false; reason: string } {
  if (COMMISSION_FLOW[m.from].includes(m.to)) {
    if (m.to === "paid") {
      if (!m.admin) return { ok: false, reason: "支払済にできるのは管理者だけです。" };
      if (m.amount === null || !m.paidOn) return { ok: false, reason: "支払済にする前に、金額と支払日を入れてください。" };
    }
    if ((m.to === "delivered" || m.to === "accepted") && !m.date) {
      return { ok: false, reason: m.to === "delivered" ? "納品日を入れてください。" : "検収日を入れてください。" };
    }
    if (m.to === "cancelled" && !m.reason.trim()) return { ok: false, reason: "キャンセルの理由を入れてください。" };
    return { ok: true, back: false };
  }
  if (commissionPrev(m.from, m.cancelledFrom) === m.to) {
    if (!m.admin) return { ok: false, reason: "前のステータスに戻せるのは管理者だけです。" };
    return { ok: true, back: true };
  }
  if (m.to === "cancelled" && (m.from === "accepted" || m.from === "paid")) {
    return { ok: false, reason: "検収済と支払済の依頼はキャンセルできません。" };
  }
  return { ok: false, reason: "そのステータスには変更できません。" };
}

/* ---------- 取引先の役割 ---------- */

export const VENDOR_ROLES = ["illustration", "vocal", "mastering", "mixing", "design", "performance", "other"] as const;
export type VendorRole = (typeof VENDOR_ROLES)[number];
export const VENDOR_ROLE_LABEL: Record<VendorRole, string> = {
  illustration: "イラスト",
  vocal: "ゲストボーカル",
  mastering: "マスタリング",
  mixing: "ミックス",
  design: "デザイン",
  performance: "演奏",
  other: "その他",
};
export function isVendorRole(s: string): s is VendorRole {
  return (VENDOR_ROLES as readonly string[]).includes(s);
}
