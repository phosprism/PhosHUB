// 楽曲の呼び名。曲名は空欄でも登録できる(原曲だけ決まっている段階があるため)

export const UNTITLED_SONG = "曲名未定";

/** 画面とログで使う曲名。空欄なら「曲名未定」 */
export function songName(title: string | null | undefined): string {
  return title ? title : UNTITLED_SONG;
}

/** SQL で曲名を取り出す式。alias は songs の別名 */
export function songNameSql(alias: string): string {
  return `COALESCE(NULLIF(${alias}.title, ''), '${UNTITLED_SONG}')`;
}
