// Discord のサーバーのメンバーから、PhosHUB に取り込む人と利用を止める人を決める(DESIGN.md 2「メンバーの取り込み」)
// Discord API の呼び出しは services/discord.ts に置き、ここは受け取った値だけで決める

/** GET /guilds/{id}/members の1件(使う項目だけ) */
export type GuildMember = {
  user: { id: string; username: string; global_name?: string | null; avatar?: string | null; bot?: boolean };
  nick?: string | null;
  roles: string[];
};

export type GuildRole = { id: string; name: string; position: number };

/** 取り込む画面に並べる1人 */
export type ImportCandidate = {
  discordId: string;
  name: string;
  username: string;
  avatarUrl: string;
  /** ロール名。上位のロールから */
  roles: string[];
  /** new: まだ登録していない / active: 登録済み / disabled: 登録済みで利用停止中 */
  state: "new" | "active" | "disabled";
};

type Registered = { discord_id: string; disabled_at: string | null };

/** 表示名。サーバーのニックネーム、表示名、ユーザー名の順に使う */
export function memberName(m: GuildMember): string {
  return (m.nick || m.user.global_name || m.user.username || `Discord ${m.user.id}`).slice(0, 60);
}

export function avatarUrl(m: GuildMember): string {
  const hash = m.user.avatar;
  if (!hash || !/^(a_)?[0-9a-f]+$/.test(hash) || !/^\d+$/.test(m.user.id)) return "";
  return `https://cdn.discordapp.com/avatars/${m.user.id}/${hash}.png`;
}

/** bot を除き、登録の状態を付けて名前順に並べる */
export function importCandidates(members: GuildMember[], roles: GuildRole[], users: Registered[]): ImportCandidate[] {
  const byId = new Map(users.map((u) => [u.discord_id, u]));
  const roleById = new Map(roles.map((r) => [r.id, r]));
  return members
    .filter((m) => !m.user.bot)
    .map((m): ImportCandidate => {
      const u = byId.get(m.user.id);
      return {
        discordId: m.user.id,
        name: memberName(m),
        username: m.user.username.slice(0, 64),
        avatarUrl: avatarUrl(m),
        roles: m.roles
          .map((id) => roleById.get(id))
          .filter((r): r is GuildRole => r !== undefined)
          .sort((a, b) => b.position - a.position)
          .map((r) => r.name),
        state: !u ? "new" : u.disabled_at ? "disabled" : "active",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

/**
 * サーバーにいない登録済みの人のうち、利用を止める人。
 * ADMIN_DISCORD_IDS の人と、操作している本人は止めない(管理者がいなくならないように)
 */
export function leavers<T extends Registered>(users: T[], members: GuildMember[], adminIds: string[], actorDiscordId: string): T[] {
  const inGuild = new Set(members.map((m) => m.user.id));
  return users.filter((u) => u.disabled_at === null && !inGuild.has(u.discord_id) && !adminIds.includes(u.discord_id) && u.discord_id !== actorDiscordId);
}
