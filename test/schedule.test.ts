// 締切の逆算(DESIGN.md 8.5)
import { describe, expect, it } from "vitest";
import { planSchedule, startHint, suggestReleaseTaskDate, suggestStepDates, suggestionFor, type TaskForSchedule } from "../src/domain/schedule";

// DESIGN.md 8.2 の例
const steps = [
  { id: 1, sort_order: 1, duration_days: 21 },
  { id: 2, sort_order: 2, duration_days: 14 },
  { id: 3, sort_order: 3, duration_days: 10 },
  { id: 4, sort_order: 4, duration_days: 7 },
];

describe("suggestStepDates", () => {
  it("最後の工程から日数を引いて逆算する", () => {
    const d = suggestStepDates("2027-04-20", 3, steps);
    expect(d.get(4)).toBe("2027-04-17");
    expect(d.get(3)).toBe("2027-04-10");
    expect(d.get(2)).toBe("2027-03-31");
    expect(d.get(1)).toBe("2027-03-17");
  });

  it("締切日を決めた工程はその日にし、前の工程はその日から逆算する", () => {
    const d = suggestStepDates("2027-04-20", 3, [
      { id: 1, sort_order: 1, duration_days: 21 },
      { id: 2, sort_order: 2, duration_days: 14, due_date: "2027-03-01" },
      { id: 3, sort_order: 3, duration_days: 10 },
      { id: 4, sort_order: 4, duration_days: 7 },
    ]);
    expect(d.get(4)).toBe("2027-04-17");
    expect(d.get(3)).toBe("2027-04-10");
    expect(d.get(2)).toBe("2027-03-01");
    expect(d.get(1)).toBe("2027-02-15");
  });

  it("入稿締切がなくても、締切日を決めた工程とその前の工程には提案する", () => {
    const d = suggestStepDates(null, 3, [
      { id: 1, sort_order: 1, duration_days: 21 },
      { id: 2, sort_order: 2, duration_days: 14, due_date: "2027-03-01" },
      { id: 3, sort_order: 3, duration_days: 10 },
    ]);
    expect(d.get(3)).toBeNull();
    expect(d.get(2)).toBe("2027-03-01");
    expect(d.get(1)).toBe("2027-02-15");
  });

  it("入稿締切がなければ、どの工程にも提案しない", () => {
    const d = suggestStepDates(null, 3, steps);
    expect([...d.values()]).toEqual([null, null, null, null]);
  });

  it("日数が空欄の工程より前の工程だけ提案しない", () => {
    const d = suggestStepDates("2027-04-20", 0, [
      { id: 1, sort_order: 1, duration_days: 21 },
      { id: 2, sort_order: 2, duration_days: null },
      { id: 3, sort_order: 3, duration_days: 10 },
    ]);
    expect(d.get(3)).toBe("2027-04-20");
    expect(d.get(2)).toBe("2027-04-10");
    expect(d.get(1)).toBeNull();
  });

  it("並び順で計算する(配列の順や ID の順ではない)", () => {
    const d = suggestStepDates("2027-04-20", 0, [
      { id: 9, sort_order: 2, duration_days: 5 },
      { id: 1, sort_order: 1, duration_days: 3 },
    ]);
    expect(d.get(9)).toBe("2027-04-20");
    expect(d.get(1)).toBe("2027-04-15");
  });

  it("並べ替えたら計算し直した結果が変わる", () => {
    const swapped = steps.map((s) => (s.id === 3 ? { ...s, sort_order: 4 } : s.id === 4 ? { ...s, sort_order: 3 } : s));
    const d = suggestStepDates("2027-04-20", 3, swapped);
    expect(d.get(3)).toBe("2027-04-17");
    expect(d.get(4)).toBe("2027-04-07");
  });

  it("年末とうるう年をまたぐ", () => {
    const d = suggestStepDates("2028-03-01", 0, [
      { id: 1, sort_order: 1, duration_days: 60 },
      { id: 2, sort_order: 2, duration_days: 1 },
    ]);
    expect(d.get(2)).toBe("2028-03-01");
    expect(d.get(1)).toBe("2028-02-29");
    const y = suggestStepDates("2027-01-03", 5, [{ id: 1, sort_order: 1, duration_days: 1 }]);
    expect(y.get(1)).toBe("2026-12-29");
  });
});

describe("作品タスクと着手の目安", () => {
  it("入稿締切の何日前かで提案する", () => {
    expect(suggestReleaseTaskDate("2027-04-20", 30)).toBe("2027-03-21");
    expect(suggestReleaseTaskDate("2027-04-20", null)).toBeNull();
    expect(suggestReleaseTaskDate(null, 30)).toBeNull();
  });
  it("着手の目安は締切から工程の日数を引いた日", () => {
    expect(startHint("2027-04-17", 7)).toBe("2027-04-10");
    expect(startHint("2027-04-17", null)).toBeNull();
  });
});

describe("planSchedule", () => {
  const base: TaskForSchedule = { id: 0, step_id: 4, days_before_deadline: null, due_date: "2027-04-01", due_date_manual: 0, status: "todo" };
  const tasks: TaskForSchedule[] = [
    { ...base, id: 1 },
    { ...base, id: 2, due_date_manual: 1 },
    { ...base, id: 3, status: "done" },
    { ...base, id: 4, due_date: "2027-04-17" },
    { ...base, id: 5, step_id: null, days_before_deadline: null },
    { ...base, id: 6, step_id: null, days_before_deadline: 10 },
  ];
  const rows = planSchedule("2027-04-20", 3, steps, tasks);
  const byId = (id: number) => rows.find((r) => r.taskId === id)!;

  it("自動の未完了タスクは提案日を適用できる", () => {
    expect(byId(1)).toMatchObject({ suggested: "2027-04-17", applicable: true, reason: null });
    expect(byId(6)).toMatchObject({ suggested: "2027-04-10", applicable: true });
  });
  it("手で決めた締切は上書きしない", () => {
    expect(byId(2)).toMatchObject({ applicable: false, reason: "manual" });
  });
  it("完了したタスクは変えない", () => {
    expect(byId(3)).toMatchObject({ applicable: false, reason: "done" });
  });
  it("変わらないものと提案のないものは適用しない", () => {
    expect(byId(4)).toMatchObject({ applicable: false, reason: "same" });
    expect(byId(5)).toMatchObject({ applicable: false, reason: "no_suggestion" });
  });
});

describe("suggestionFor(自動に戻す)", () => {
  it("工程のタスクは工程の提案日、作品タスクは日数からの提案日", () => {
    expect(suggestionFor({ step_id: 2, days_before_deadline: null }, "2027-04-20", 3, steps)).toBe("2027-03-31");
    expect(suggestionFor({ step_id: null, days_before_deadline: 5 }, "2027-04-20", 3, steps)).toBe("2027-04-15");
    expect(suggestionFor({ step_id: null, days_before_deadline: null }, "2027-04-20", 3, steps)).toBeNull();
  });
});
