// ステータス遷移(DESIGN.md 7 章)
import { describe, expect, it } from "vitest";
import {
  COMMISSION_ACTION_LABEL,
  COMMISSION_STATUSES,
  TASK_ACTION_LABEL,
  TASK_STATUSES,
  canMoveRelease,
  canMoveTask,
  checkCommissionMove,
  commissionNext,
  commissionPrev,
  nextTaskStatuses,
  type CommissionMoveInput,
} from "../src/domain/status";

describe("タスク", () => {
  it("表にある遷移だけを許す", () => {
    const allowed = new Set(["todo>doing", "doing>todo", "doing>review", "doing>done", "review>doing", "review>done", "done>doing"]);
    for (const from of TASK_STATUSES) {
      for (const to of TASK_STATUSES) expect(canMoveTask(from, to), `${from}>${to}`).toBe(allowed.has(`${from}>${to}`));
    }
  });
  it("未着手から直接は完了にできない", () => {
    expect(canMoveTask("todo", "done")).toBe(false);
  });
  it("遷移できる先にはボタンの文言がある", () => {
    for (const from of TASK_STATUSES) for (const to of nextTaskStatuses(from)) expect(TASK_ACTION_LABEL[`${from}>${to}`]).toBeTruthy();
  });
});

describe("作品", () => {
  it("先へは飛ばして進められる", () => {
    expect(canMoveRelease("planning", "production")).toBe(true);
    expect(canMoveRelease("planning", "released")).toBe(true);
  });
  it("戻すのは1つ前まで", () => {
    expect(canMoveRelease("submitted", "production")).toBe(true);
    expect(canMoveRelease("released", "production")).toBe(false);
  });
  it("どこからでも中止にでき、中止からは企画中にだけ戻せる", () => {
    expect(canMoveRelease("released", "cancelled")).toBe(true);
    expect(canMoveRelease("cancelled", "planning")).toBe(true);
    expect(canMoveRelease("cancelled", "production")).toBe(false);
  });
  it("同じステータスへの変更はしない", () => {
    expect(canMoveRelease("production", "production")).toBe(false);
  });
});

describe("外注依頼(DESIGN.md 7.2)", () => {
  const base: CommissionMoveInput = { from: "proposed", to: "agreed", admin: false, cancelledFrom: null, date: null, reason: "", amount: null, paidOn: null };
  const ok = (m: Partial<CommissionMoveInput>) => checkCommissionMove({ ...base, ...m }).ok;

  it("表にある順に進められる", () => {
    expect(ok({ from: "proposed", to: "agreed" })).toBe(true);
    expect(ok({ from: "agreed", to: "in_progress" })).toBe(true);
    expect(ok({ from: "in_progress", to: "delivered", date: "2026-12-04" })).toBe(true);
    expect(ok({ from: "delivered", to: "in_progress" })).toBe(true); // リテイク
    expect(ok({ from: "delivered", to: "accepted", date: "2026-12-04" })).toBe(true);
  });
  it("飛ばして進められない", () => {
    expect(ok({ from: "proposed", to: "in_progress" })).toBe(false);
    expect(ok({ from: "agreed", to: "delivered", date: "2026-12-04" })).toBe(false);
  });
  it("納品済と検収済には日付が要る", () => {
    expect(ok({ from: "in_progress", to: "delivered" })).toBe(false);
    expect(ok({ from: "delivered", to: "accepted" })).toBe(false);
  });
  it("支払済は管理者だけで、金額と支払日が要る", () => {
    expect(ok({ from: "accepted", to: "paid", amount: 1000, paidOn: "2026-12-04" })).toBe(false);
    expect(ok({ from: "accepted", to: "paid", admin: true })).toBe(false);
    expect(ok({ from: "accepted", to: "paid", admin: true, amount: 1000 })).toBe(false);
    expect(ok({ from: "accepted", to: "paid", admin: true, amount: 0, paidOn: "2026-12-04" })).toBe(true);
    expect(commissionNext("accepted", false)).toEqual([]);
    expect(commissionNext("accepted", true)).toEqual(["paid"]);
  });
  it("キャンセルには理由が要り、検収済と支払済からはキャンセルできない", () => {
    expect(ok({ from: "in_progress", to: "cancelled" })).toBe(false);
    expect(ok({ from: "in_progress", to: "cancelled", reason: "予定が合わない" })).toBe(true);
    expect(ok({ from: "accepted", to: "cancelled", reason: "x", admin: true })).toBe(false);
    expect(ok({ from: "paid", to: "cancelled", reason: "x", admin: true })).toBe(false);
  });
  it("管理者だけが1つ前に戻せ、キャンセルはキャンセルする前に戻る", () => {
    expect(ok({ from: "agreed", to: "proposed" })).toBe(false);
    expect(checkCommissionMove({ ...base, from: "agreed", to: "proposed", admin: true })).toEqual({ ok: true, back: true });
    expect(ok({ from: "paid", to: "accepted", admin: true })).toBe(true);
    expect(ok({ from: "paid", to: "delivered", admin: true })).toBe(false);
    expect(ok({ from: "cancelled", to: "agreed", admin: true, cancelledFrom: "agreed" })).toBe(true);
    expect(ok({ from: "cancelled", to: "proposed", admin: true, cancelledFrom: "agreed" })).toBe(false);
    expect(ok({ from: "cancelled", to: "agreed", admin: false, cancelledFrom: "agreed" })).toBe(false);
  });
  it("リテイクは通常の操作として扱う", () => {
    expect(checkCommissionMove({ ...base, from: "delivered", to: "in_progress" })).toEqual({ ok: true, back: false });
  });
  it("遷移できる先には、キャンセル以外ボタンの文言がある", () => {
    for (const from of COMMISSION_STATUSES) for (const to of commissionNext(from, true)) if (to !== "cancelled") expect(COMMISSION_ACTION_LABEL[`${from}>${to}`]).toBeTruthy();
  });
  it("キャンセルからは管理者が戻すときだけ動かせる", () => {
    expect(commissionPrev("cancelled", null)).toBeNull();
    expect(commissionPrev("proposed", null)).toBeNull();
  });
});
