// 通知の中身とダッシュボードの集計(DESIGN.md 3.1、3.5)
import { describe, expect, it } from "vitest";
import { assignedNotification, deliveredNotification, dueNotifications } from "../src/domain/notify";
import { mergeMyWork, pendingCommissions } from "../src/domain/dashboard";

describe("担当の通知", () => {
  it("ほかの人に割り当てたときだけ出す", () => {
    expect(assignedNotification({ target: "task", name: "ミックス", to: 2, from: null, actorId: 1 })).toEqual({
      user_id: 2,
      kind: "assigned",
      title: "タスク「ミックス」の担当になりました",
      link: "/tasks/",
      dedupe_key: null,
    });
    expect(assignedNotification({ target: "task", name: "x", to: 1, from: null, actorId: 1 })).toBeNull();
    expect(assignedNotification({ target: "task", name: "x", to: 2, from: 2, actorId: 1 })).toBeNull();
    expect(assignedNotification({ target: "task", name: "x", to: null, from: 2, actorId: 1 })).toBeNull();
  });
  it("外注依頼は窓口として知らせる", () => {
    expect(assignedNotification({ target: "commission", name: "ジャケット", to: 2, from: 3, actorId: 1 })?.title).toBe("外注依頼「ジャケット」の窓口になりました");
  });
  it("納品の通知は、窓口が自分で納品済にしたときは出さない", () => {
    expect(deliveredNotification({ name: "x", ownerId: 2, actorId: 1 })?.kind).toBe("delivered");
    expect(deliveredNotification({ name: "x", ownerId: 1, actorId: 1 })).toBeNull();
    expect(deliveredNotification({ name: "x", ownerId: null, actorId: 1 })).toBeNull();
  });
});

describe("締切の通知", () => {
  const item = (id: number, due_date: string) => ({ target: "task" as const, id, name: `t${id}`, assignee_id: 9, due_date });
  it("3日以内は締切が近い、過ぎたら期限切れ、4日後はまだ出さない", () => {
    const rows = dueNotifications([item(1, "2026-12-10"), item(2, "2026-12-07"), item(3, "2026-12-06"), item(4, "2026-12-11")], "2026-12-07");
    expect(rows.map((r) => [r.kind, r.dedupe_key])).toEqual([
      ["due_soon", "due:task:1:2026-12-10"],
      ["due_soon", "due:task:2:2026-12-07"],
      ["overdue", "overdue:task:3:2026-12-06"],
    ]);
    expect(rows[2]?.title).toBe("「t3」の締切(12/6(日))を過ぎています");
    expect(rows[0]?.link).toBe("/tasks/1");
  });
  it("アクションアイテムはアクションアイテムの画面を開く", () => {
    const [r] = dueNotifications([{ target: "action_item", id: 5, name: "a", assignee_id: 9, due_date: "2026-12-08" }], "2026-12-07");
    expect(r?.link).toBe("/action-items/5");
    expect(r?.dedupe_key).toBe("due:action_item:5:2026-12-08");
  });
});

describe("ダッシュボードの集計", () => {
  const cm = (id: number, status: string, due_date: string | null, payment_due_date: string | null = null) =>
    ({ id, status, due_date, payment_due_date }) as { id: number; status: "agreed"; due_date: string | null; payment_due_date: string | null };
  it("外注は、納期が14日以内か過ぎた納品待ち、検収待ち、支払い待ちに分ける", () => {
    const p = pendingCommissions(
      [cm(1, "in_progress", "2026-12-21"), cm(2, "agreed", "2026-12-22"), cm(3, "agreed", "2026-12-01"), cm(4, "agreed", null), cm(5, "proposed", "2026-12-08"), cm(6, "delivered", null), cm(7, "accepted", null, "2027-01-31"), cm(8, "paid", null)],
      "2026-12-07",
    );
    expect(p.delivery.map((c) => c.id)).toEqual([3, 1]);
    expect(p.acceptance.map((c) => c.id)).toEqual([6]);
    expect(p.payment.map((c) => c.id)).toEqual([7]);
  });
  it("自分のタスクとアクションアイテムを締切順に並べ、締切のないものは最後", () => {
    const list = mergeMyWork([
      { kind: "action_item" as const, id: 1, due_date: null },
      { kind: "task" as const, id: 2, due_date: "2026-12-10" },
      { kind: "action_item" as const, id: 3, due_date: "2026-12-08" },
      { kind: "task" as const, id: 4, due_date: null },
    ]);
    expect(list.map((w) => `${w.kind}:${w.id}`)).toEqual(["action_item:3", "task:2", "task:4", "action_item:1"]);
  });
});
