// フォスプリ bot のトークンで、サークルのサーバーのメンバーとロールを読む(DESIGN.md 2「メンバーの取り込み」)
// bot は常時接続させず、取り込む画面を開いたときと取り込むときに REST API を呼ぶだけにする
import type { Env } from "../env";
import type { GuildMember, GuildRole } from "../domain/discord";

const API = "https://discord.com/api/v10";
// Discord は bot の User-Agent にこの形を求める
const UA = "DiscordBot (https://github.com/phosprism/PhosHUB, 1.0)";
/** 1回で取れる人数の上限。十数人のサークルなので、5回(5000人)で打ち切る */
const PAGE = 1000;
const MAX_PAGES = 5;

export type GuildData = { ok: true; members: GuildMember[]; roles: GuildRole[] } | { ok: false; error: string };

function errorText(status: number): string {
  if (status === 401) return "bot のトークンが正しくありません。DISCORD_BOT_TOKEN を確かめてください。";
  if (status === 403)
    return "bot がサーバーのメンバーを読めません。Discord Developer Portal で bot の Server Members Intent をオンにし、bot がサーバーに入っているかを確かめてください。";
  if (status === 404) return "サーバーが見つかりません。DISCORD_GUILD_ID を確かめてください。";
  if (status === 429) return "Discord の利用制限にかかりました。少し待ってから開き直してください。";
  return `Discord からメンバー一覧を取れませんでした(HTTP ${status})。`;
}

export async function fetchGuild(env: Env): Promise<GuildData> {
  const token = env.DISCORD_BOT_TOKEN;
  const guild = env.DISCORD_GUILD_ID;
  if (!token || !guild) return { ok: false, error: "bot のトークン(DISCORD_BOT_TOKEN)とサーバー ID(DISCORD_GUILD_ID)が登録されていません。" };
  if (!/^\d+$/.test(guild)) return { ok: false, error: "DISCORD_GUILD_ID は数字だけで登録してください。" };
  const headers = { Authorization: `Bot ${token}`, "User-Agent": UA };
  try {
    const rolesRes = await fetch(`${API}/guilds/${guild}/roles`, { headers });
    if (!rolesRes.ok) return { ok: false, error: errorText(rolesRes.status) };
    const roles = (await rolesRes.json()) as GuildRole[];
    const members: GuildMember[] = [];
    let after = "0";
    for (let i = 0; i < MAX_PAGES; i++) {
      const res = await fetch(`${API}/guilds/${guild}/members?limit=${PAGE}&after=${after}`, { headers });
      if (!res.ok) return { ok: false, error: errorText(res.status) };
      const page = (await res.json()) as GuildMember[];
      members.push(...page);
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.user.id;
    }
    return { ok: true, members, roles };
  } catch {
    return { ok: false, error: "Discord につながりませんでした。少し待ってから開き直してください。" };
  }
}
