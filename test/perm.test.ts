// 権限の判定(DESIGN.md 2 章)
import { describe, expect, it } from "vitest";
import { checkMemberChange, isAdmin, parseAdminIds, type Actor } from "../src/domain/perm";

const admin: Actor = { id: 1, discord_id: "1001", role: "admin", disabled_at: null };
const admin2: Actor = { id: 2, discord_id: "1002", role: "admin", disabled_at: null };
const member: Actor = { id: 3, discord_id: "1003", role: "member", disabled_at: null };

describe("parseAdminIds と isAdmin", () => {
  it("カンマと空白で区切る", () => {
    expect(parseAdminIds(" 1001, 1002 1003,,")).toEqual(["1001", "1002", "1003"]);
    expect(parseAdminIds(undefined)).toEqual([]);
  });
  it("ADMIN_DISCORD_IDS にある人は、DB の役割にかかわらず管理者", () => {
    expect(isAdmin(member, ["1003"])).toBe(true);
    expect(isAdmin(member, [])).toBe(false);
  });
});

describe("checkMemberChange", () => {
  const all = [admin, admin2, member];
  it("メンバーは操作できない", () => {
    expect(checkMemberChange(member, admin, { kind: "disable" }, all, []).ok).toBe(false);
  });
  it("管理者はほかの人の役割を変え、利用を止められる", () => {
    expect(checkMemberChange(admin, member, { kind: "role", to: "admin" }, all, []).ok).toBe(true);
    expect(checkMemberChange(admin, admin2, { kind: "disable" }, all, []).ok).toBe(true);
  });
  it("自分自身の役割は変えられず、自分の利用も止められない", () => {
    expect(checkMemberChange(admin, admin, { kind: "role", to: "member" }, all, []).ok).toBe(false);
    expect(checkMemberChange(admin, admin, { kind: "disable" }, all, []).ok).toBe(false);
  });
  it("ADMIN_DISCORD_IDS の管理者は降格も停止もできない", () => {
    expect(checkMemberChange(admin, admin2, { kind: "role", to: "member" }, all, ["1002"]).ok).toBe(false);
    expect(checkMemberChange(admin, admin2, { kind: "disable" }, all, ["1002"]).ok).toBe(false);
  });
  it("最後の管理者がいなくなる操作は断る", () => {
    const stoppedAdmin = { ...admin, disabled_at: "2026-12-01T00:00:00Z" };
    // admin は止まっているので、admin2 を降格すると利用できる管理者がいなくなる
    expect(checkMemberChange(admin2, admin2, { kind: "role", to: "member" }, [stoppedAdmin, admin2, member], []).ok).toBe(false);
    const r = checkMemberChange({ ...admin, id: 9, discord_id: "9" }, admin2, { kind: "disable" }, [stoppedAdmin, admin2, member], []);
    expect(r.ok).toBe(false);
  });
});
