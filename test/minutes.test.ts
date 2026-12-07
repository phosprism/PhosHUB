// 決定事項とアクションアイテムの純粋関数(DESIGN.md 3.4)
import { describe, expect, it } from "vitest";
import { actionNext, canDeleteDecision, canMoveAction, canSupersede, decisionStatus, parseTags } from "../src/domain/minutes";
import { renderMarkdown } from "../src/views/markdown";

describe("決定事項の状態", () => {
  it("置き換えがなければ有効、変更されたら変更済み、撤回されたら撤回済み", () => {
    expect(decisionStatus("new", null)).toBe("active");
    expect(decisionStatus("change", null)).toBe("active");
    expect(decisionStatus("new", "change")).toBe("changed");
    expect(decisionStatus("change", "revoke")).toBe("revoked");
  });
  it("撤回そのものは、置き換えがなくても撤回済み", () => {
    expect(decisionStatus("revoke", null)).toBe("revoked");
  });
  it("置き換えられるのは有効なものだけ", () => {
    expect(canSupersede("new", null)).toBe(true);
    expect(canSupersede("new", "change")).toBe(false);
    expect(canSupersede("revoke", null)).toBe(false);
  });
  it("削除できるのは、置き換えられていないものだけ", () => {
    expect(canDeleteDecision(null)).toBe(true);
    expect(canDeleteDecision("change")).toBe(false);
  });
});

describe("タグ", () => {
  it("読点・カンマ・空白で区切り、# を外して重複を除く", () => {
    expect(parseTags("#価格、ジャケット, 価格  特典")).toEqual(["価格", "ジャケット", "特典"]);
  });
  it("1つ20字まで、10個まで", () => {
    expect(parseTags("あ".repeat(30))[0]).toHaveLength(20);
    expect(parseTags(Array.from({ length: 15 }, (_, i) => `t${i}`).join(" "))).toHaveLength(10);
  });
});

describe("アクションアイテムの状態", () => {
  it("未完了から完了か取り消し、そこから未完了に戻せる", () => {
    expect(actionNext("open", false)).toEqual(["done", "cancelled"]);
    expect(canMoveAction("done", "open", false)).toBe(true);
    expect(canMoveAction("done", "cancelled", false)).toBe(false);
  });
  it("タスクにしたものは動かせない", () => {
    expect(actionNext("open", true)).toEqual([]);
    expect(canMoveAction("open", "done", true)).toBe(false);
  });
});

describe("議事録の Markdown", () => {
  it("HTML はエスケープし、javascript: のリンクは作らない", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n[x](javascript:alert(1))');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain('href="javascript:');
  });
  it("リンクは別のタブで開く", () => {
    expect(renderMarkdown("https://example.com")).toContain('target="_blank" rel="noopener noreferrer"');
  });
});
