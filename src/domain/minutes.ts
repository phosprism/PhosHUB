// 決定事項の状態とアクションアイテムのステータス(DESIGN.md 3.4、7.4)。D1 には依存しない

export const DECISION_KINDS = ["new", "change", "revoke"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];
export const DECISION_KIND_LABEL: Record<DecisionKind, string> = { new: "新規", change: "変更", revoke: "撤回" };

export type DecisionStatus = "active" | "changed" | "revoked";
export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = { active: "有効", changed: "変更済み", revoked: "撤回済み" };

/**
 * 決定事項の状態。保存せず、問い合わせのたびに求める。
 * successorKind は、この決定事項を置き換えた(削除していない)決定事項の種類。置き換えられていなければ null
 */
export function decisionStatus(kind: DecisionKind, successorKind: DecisionKind | null): DecisionStatus {
  if (kind === "revoke") return "revoked";
  if (successorKind === null) return "active";
  return successorKind === "revoke" ? "revoked" : "changed";
}

/** decisionStatus と同じ規則の SQL。alias は decisions の別名 */
export function decisionStatusSql(alias: string): string {
  const succ = `(SELECT n.kind FROM decisions n WHERE n.supersedes_id = ${alias}.id AND n.deleted_at IS NULL)`;
  return `CASE WHEN ${alias}.kind = 'revoke' THEN 'revoked' WHEN ${succ} IS NULL THEN 'active' WHEN ${succ} = 'revoke' THEN 'revoked' ELSE 'changed' END`;
}

/**
 * 変更・撤回してよいか。置き換えられるのは、まだ置き換えられていない「新規」「変更」だけ。
 * 撤回した決定事項をもう一度決めるときは、新しく「新規」で登録する
 */
export function canSupersede(kind: DecisionKind, successorKind: DecisionKind | null): boolean {
  return decisionStatus(kind, successorKind) === "active";
}

/** 削除してよいか。置き換えられた決定事項を消すと履歴が途切れるので、先に新しい方を消してもらう */
export function canDeleteDecision(successorKind: DecisionKind | null): boolean {
  return successorKind === null;
}

export function isDecisionKind(s: string): s is DecisionKind {
  return (DECISION_KINDS as readonly string[]).includes(s);
}

/** タグの入力(カンマ、読点、空白区切り)を、重複のない配列にする */
export function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const t of raw.split(/[,、，\s]+/)) {
    const tag = t.replace(/^#/, "").slice(0, 20);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 10);
}

/* ---------- アクションアイテム ---------- */

export const ACTION_STATUSES = ["open", "done", "cancelled"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const ACTION_STATUS_LABEL: Record<ActionStatus, string> = { open: "未完了", done: "完了", cancelled: "取り消し" };

const ACTION_FLOW: Record<ActionStatus, ActionStatus[]> = {
  open: ["done", "cancelled"],
  done: ["open"],
  cancelled: ["open"],
};

export const ACTION_MOVE_LABEL: Record<string, string> = {
  "open>done": "完了にする",
  "open>cancelled": "取り消す",
  "done>open": "未完了に戻す",
  "cancelled>open": "未完了に戻す",
};

export function isActionStatus(s: string): s is ActionStatus {
  return (ACTION_STATUSES as readonly string[]).includes(s);
}

/** タスクに変換したあとは、ステータスをタスクの側で管理する */
export function canMoveAction(from: ActionStatus, to: ActionStatus, converted: boolean): boolean {
  if (converted) return false;
  return ACTION_FLOW[from].includes(to);
}

export function actionNext(from: ActionStatus, converted: boolean): ActionStatus[] {
  return converted ? [] : ACTION_FLOW[from];
}
