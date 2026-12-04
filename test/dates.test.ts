// 日本時間の日付計算
import { describe, expect, it } from "vitest";
import { addDays, diffDays, dueState, formatLong, formatShort, isDate, remainingLabel, todayJst } from "../src/domain/dates";

describe("todayJst", () => {
  it("UTC の 15:00 より前は、日本時間では同じ日付", () => {
    expect(todayJst(new Date("2026-12-31T14:59:59Z"))).toBe("2026-12-31");
  });
  it("UTC の 15:00 からは、日本時間では翌日", () => {
    expect(todayJst(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });
});

describe("isDate", () => {
  it("実在する日付だけを通す", () => {
    expect(isDate("2028-02-29")).toBe(true);
    expect(isDate("2027-02-29")).toBe(false);
    expect(isDate("2027-13-01")).toBe(false);
    expect(isDate("2027-1-01")).toBe(false);
    expect(isDate("")).toBe(false);
    expect(isDate(null)).toBe(false);
  });
});

describe("addDays と diffDays", () => {
  it("月末と年末をまたぐ", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(diffDays("2026-12-25", "2027-01-05")).toBe(11);
  });
  it("うるう年の2月29日を数える", () => {
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(diffDays("2028-02-28", "2028-03-01")).toBe(2);
  });
});

describe("表示", () => {
  it("曜日を付ける", () => {
    expect(formatLong("2026-12-30")).toBe("2026年12月30日(水)");
    expect(formatShort("2026-12-30", "2026-12-01")).toBe("12/30(水)");
    expect(formatShort("2027-01-05", "2026-12-01")).toBe("2027/1/5(火)");
  });
  it("残り日数", () => {
    expect(remainingLabel("2026-12-04", "2026-12-04")).toBe("今日まで");
    expect(remainingLabel("2026-12-07", "2026-12-04")).toBe("あと3日");
    expect(remainingLabel("2026-12-02", "2026-12-04")).toBe("2日超過");
  });
});

describe("dueState", () => {
  const today = "2026-12-04";
  it("期限切れ、今日、7日以内、それより先を分ける", () => {
    expect(dueState("2026-12-03", today, false)).toBe("overdue");
    expect(dueState("2026-12-04", today, false)).toBe("today");
    expect(dueState("2026-12-11", today, false)).toBe("soon");
    expect(dueState("2026-12-12", today, false)).toBe("later");
  });
  it("完了したものと締切のないものは色を付けない", () => {
    expect(dueState("2026-12-01", today, true)).toBe("done");
    expect(dueState(null, today, false)).toBe("none");
  });
});
