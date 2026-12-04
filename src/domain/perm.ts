// 権限の判定(DESIGN.md 2 章)。ルートはここの関数でサーバー側の判定をする

export type Role = "admin" | "member";

export type Actor = { id: number; discord_id: string; role: Role; disabled_at: string | null };

/** ADMIN_DISCORD_IDS(カンマか空白区切り)を配列にする */
export function parseAdminIds(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** ADMIN_DISCORD_IDS にある人は、DB の役割にかかわらず管理者 */
export function effectiveRole(user: Pick<Actor, "discord_id" | "role">, adminIds: string[]): Role {
  return adminIds.includes(user.discord_id) ? "admin" : user.role;
}

export function isAdmin(user: Pick<Actor, "discord_id" | "role">, adminIds: string[]): boolean {
  return effectiveRole(user, adminIds) === "admin";
}

export type MemberChange = { kind: "role"; to: Role } | { kind: "disable" } | { kind: "enable" };

export type Denied = { ok: false; reason: string };

/**
 * メンバー管理の操作を許すか。
 * members は利用を止めていない人も止めた人も含めた全員(管理者が残るかの判定に使う)
 */
export function checkMemberChange(
  actor: Actor,
  target: Actor,
  change: MemberChange,
  members: Actor[],
  adminIds: string[],
): { ok: true } | Denied {
  if (!isAdmin(actor, adminIds)) return { ok: false, reason: "メンバー管理は管理者だけが使えます。" };
  if (actor.id === target.id && change.kind !== "enable") {
    return { ok: false, reason: "自分自身の役割の変更と利用の停止はできません。" };
  }
  if (adminIds.includes(target.discord_id) && (change.kind === "disable" || (change.kind === "role" && change.to !== "admin"))) {
    return { ok: false, reason: "ADMIN_DISCORD_IDS に登録された管理者は、降格も停止もできません。" };
  }
  // 操作のあとに、利用できる管理者が1人以上残るか
  const after = members.map((m) => {
    if (m.id !== target.id) return m;
    if (change.kind === "role") return { ...m, role: change.to };
    if (change.kind === "disable") return { ...m, disabled_at: m.disabled_at ?? "now" };
    return { ...m, disabled_at: null };
  });
  const admins = after.filter((m) => m.disabled_at === null && isAdmin(m, adminIds));
  if (admins.length === 0) return { ok: false, reason: "管理者が1人もいなくなるため、この操作はできません。" };
  return { ok: true };
}
