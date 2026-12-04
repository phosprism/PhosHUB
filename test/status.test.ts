// ステータス遷移(DESIGN.md 7 章)
import { describe, expect, it } from "vitest";
import { TASK_ACTION_LABEL, TASK_STATUSES, canMoveRelease, canMoveTask, nextTaskStatuses } from "../src/domain/status";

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
