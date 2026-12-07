# PhosHUB

同人音楽サークル Phos'Prism(東方アレンジ中心)のメンバー向けポータル。制作進行、外注・ゲスト、議事録と決定事項を1か所で扱い、ほかの Phos シリーズ(PhosSSO、PhosMFA、Phos会計など)への入口も兼ねる。

- 利用者はサークルメンバー(数人〜十数人)だけ。外部には公開しない。外注先やゲストはログインせず、台帳に載るだけ
- 本番: https://hub.phosprism.com(Cloudflare Workers、Worker 名 `phoshub`、カスタムドメイン)
- リポジトリ: https://github.com/phosprism/PhosHUB
- **仕様は [DESIGN.md](DESIGN.md) を正とする。** 仕様を変えたら、同じコミットで DESIGN.md も更新する。DESIGN.md と食い違うコードを書かない
- 画面の見た目の決まりは `docs/ui.md` に置く(フェーズ1で作る)。macOS ではファイル名の大文字と小文字を区別しないので、ほかの Phos シリーズのように `design.md` という名前にはしない

## 技術構成

PhosSSO、Phos会計と同じ構成にする。

| 層 | 使うもの |
| --- | --- |
| サーバー | Cloudflare Workers + Hono。画面は Hono JSX のサーバーレンダリング |
| 言語 | TypeScript(strict、`noUncheckedIndexedAccess`) |
| データベース | Cloudflare D1(バインディング名 `DB`、データベース名 `phoshub`) |
| 静的ファイル | Workers Static Assets(`public/`) |
| 認証 | PhosSSO(OpenID Connect、`oauth4webapi`)。利用者は Discord のユーザー ID(`sub`)で識別する |
| Markdown | `markdown-it`(`html: false`)。議事録の本文を表示するときだけ使う |
| テスト | vitest。D1 は Node 組み込みの SQLite(`node:sqlite`)に migrations を適用して、D1 の代わりに使う |

フロントエンドのフレームワークは使わない。画面はフォームの POST とリダイレクトで動かし、JS は確認ダイアログ、締切の提案の差分表示、絞り込みの自動送信などに限る。R2 と KV は v1 では使わない。ファイルは Google Drive などの外部ストレージに置き、PhosHUB は URL とファイルの一覧だけを持つ。

## ディレクトリ

```
src/
  index.tsx          ルーティングの入口、セキュリティヘッダー、cron
  env.ts             Env と共通の型
  auth.ts            PhosSSO のログイン、署名付き Cookie のセッション
  db/                テーブルごとの D1 クエリ(releases.ts, tasks.ts, ...)
  domain/            画面や D1 に依存しない純粋関数
    schedule.ts        締切の逆算
    status.ts          工程・外注依頼・作品のステータス遷移
    perm.ts            権限の判定
    dates.ts           日本時間の日付計算
  services/          D1 をまたぐ処理(操作ログ、通知、アクションアイテムのタスク化など)
  routes/            画面ごとのハンドラ(releases.tsx, commissions.tsx, ...)。helpers.tsx はフォームの読み取りや画面の返し方の共通処理
  views/             画面(JSX)。layout.tsx が共通の枠
migrations/          D1 のスキーマ(0001_init.sql から連番)
seeds/               ローカル用のシードデータ(SQL)
public/              CSS、小さな JS、アイコン
test/                vitest。helpers/fake-d1.ts で D1 を置き換える
docs/ui.md           画面の見た目の決まり
```

## コマンド

```bash
npm install
npm run dev                  # wrangler dev(ローカルの D1)
npm run db:migrate:local     # ローカル D1 にマイグレーションを適用する
npm run db:seed:local        # ローカル D1 にシードデータを入れる
npm test                     # vitest
npm run typecheck            # src と test の両方を tsc で確かめる
npm run check                # typecheck と test をまとめて流す。push の前に必ず通す
npm run db:migrate:remote    # 本番 D1 にマイグレーションを適用する
npm run deploy               # 本番へデプロイ(wrangler deploy)
```

ローカルでは `.dev.vars` に `AUTH_MODE=dev` を書くと、`/dev/login?sub=<Discord ID>&name=<名前>` で任意の利用者として入れる(Phos会計と同じ)。本番では `AUTH_MODE` を設定しない。設定されていても、`PHOSSSO_REDIRECT_URI` が `https://` で始まる環境では無視する。

## 環境変数とシークレット

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `PHOSSSO_ISSUER` | var | `https://sso.phosprism.com` |
| `PHOSSSO_CLIENT_ID` | var | PhosSSO に登録したクライアント ID |
| `PHOSSSO_REDIRECT_URI` | var | `https://<ドメイン>/auth/callback` |
| `PHOSSSO_CLIENT_SECRET` | secret | PhosSSO のクライアントシークレット |
| `SESSION_SECRET` | secret | セッション Cookie の署名鍵(32バイト以上) |
| `ADMIN_DISCORD_IDS` | secret | 初期の管理者の Discord ID(カンマ区切り)。ここにある人は常に管理者になる。ID はリポジトリに書かない |
| `DISCORD_BOT_TOKEN` | secret | フォスプリ bot のトークン。メンバーの取り込みにだけ使う |
| `DISCORD_GUILD_ID` | secret | サークルの Discord サーバーの ID |
| `GOOGLE_API_KEY` | secret | Google Drive のファイルの一覧を読む API キー。使える API を Drive API だけに制限する |
| `AUTH_MODE` | ローカルのみ | `dev` で開発用ログインを有効にする |

- シークレットは `npx wrangler secret put <名前>` で登録し、ローカルでは `.dev.vars` に書く。`.dev.vars` はコミットしない(.gitignore 済み)
- 名前の一覧は `.dev.vars.example` に値なしで置く
- `SESSION_SECRET` か `PHOSSSO_CLIENT_ID` がないあいだは、誰もログインできないようにする

## コーディング規約

PhosSSO に合わせる。

- ダブルクォート、セミコロンあり、インデント2スペース。コメントは日本語で、「なぜそうするか」を書く
- ロジック(締切の逆算、ステータス遷移、権限)は `src/domain/` の純粋関数に置き、D1 や Hono に依存させない。テストはまずここに書く
- 権限の判定は必ずサーバー側で行う。画面でボタンを隠すだけにしない(例: 操作ログの閲覧は管理者だけ)
- SQL は必ずプレースホルダでバインドする。文字列連結で値を埋め込まない
- 画面の出力は Hono JSX のエスケープに任せる。`dangerouslySetInnerHTML` はアイコンの SVG 定数と、`markdown-it`(`html: false`)で変換した議事録の本文だけに使う
- POST はすべてセッションに紐づく CSRF トークンと `Origin` ヘッダーを確かめる
- 主要データの作成・更新・削除・ステータス変更は、同じ `batch` の中で `audit_logs` に書く(`src/services/audit.ts` の関数で書く)
- 削除は `deleted_at` を入れる論理削除にする。一覧と検索では `deleted_at IS NULL` を必ず付ける
- 日付は `YYYY-MM-DD`(日本時間の暦日)、日時は ISO 8601(UTC)で保存する。「今日」は必ず `src/domain/dates.ts` の日本時間の関数で求める。`new Date()` の結果を実行環境のタイムゾーンのまま使わない
- 金額は円の整数で持つ。小数は使わない
- 画面の文言は日本語で、短く、結論を先に書く。感嘆符、絵文字、誇張した言い方は使わない
- スマホ幅(375px)でも操作できることを確かめる

## 必ず通すスキル

- **日本語の文章は、書くたびに natural-japanese スキル(https://github.com/coji/natural-japanese)を通す。** 対象は、画面の文言、CLAUDE.md・DESIGN.md・`docs/` の文書、コミットメッセージ、人間への報告。画面の文言はコードに散らばっているので、日本語の文字列を抜き出したテキストを作業用のディレクトリに作って lint にかける
  - この環境には `uv` がない。スキルのスクリプトは、依存ライブラリ(`sudachipy`、`sudachidict-core`)を作業用のディレクトリに `pip install --target` で入れ、`PYTHONPATH` を通して `python3` で動かす
- **画面の見た目は Material 3 Expressive に合わせる。** 値は m3-expressive スキル(https://github.com/abhixv/google-m3-expressive-design-skill)の資料から取り、`docs/ui.md` に書く。資料に値がないものは「PhosHUB で決めたこと」として分けて書く
- natural-japanese は `~/.claude/skills/` に入っている

## Git とデプロイの運用

- `main` に直接コミットして push する。変更はまとまりごとにコミットし、そのたびに `origin main` へ push する
- コミットメッセージは日本語で書く。PhosSSO と同じく、1行目に何を変えたかを文で書き(種別の接頭辞は付けない)、必要なら空行のあとに理由や補足を書く
- **push の前に必ず `npm run check`(型チェックとテスト)を通す。失敗したら push しない**
- デプロイは、push のあとに Claude が `npm run deploy`(`wrangler deploy`)で行う。Workers Builds(Git 連携)は使わない
- 順番は「`npm run check` → コミット → push → 本番 D1 のマイグレーション(`npm run db:migrate:remote`)→ `npm run deploy`」
- D1 のマイグレーションは、デプロイの前に本番へ適用する
  - 破壊的な変更(列やテーブルの削除、型の変更、データを書き換える UPDATE / DELETE)を含むときは、適用する前に必ず人間に確認する。確認の前に `npx wrangler d1 time-travel info phoshub` で戻せる時点を記録する
  - 本番に適用したマイグレーションのファイルは書き換えない。直すときは新しい番号のファイルを追加する
- APIキー、PhosSSO のクライアントシークレットなどの秘密情報はコミットしない
- push やデプロイに失敗したら、強制 push や履歴の書き換えで解決しない。エラーの内容を人間に報告する
- リポジトリは公開(public)なので、実在のメンバーや取引先の名前、金額をシードデータやテストに書かない。架空の値を使う

## 作業の進め方

- 実装は DESIGN.md の「実装フェーズ」の順に進める。フェーズが終わるたびに、動作確認の方法を人間に伝え、次のフェーズに進んでよいかを確認する
- 各フェーズで、マイグレーション、シードデータ、主要ロジック(締切の逆算、ステータス遷移、権限チェック)のテストを書く
- 仕様が決まっていないことに出会ったら、推測で埋めずに DESIGN.md の「未決事項」に足して人間に聞く
