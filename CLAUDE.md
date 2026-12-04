# PhosHUB

同人音楽サークル Phos'Prism(東方アレンジ中心)のメンバー向けポータル。制作進行、外注・ゲスト、議事録と決定事項を1か所で扱い、ほかの Phos シリーズ(PhosSSO、PhosMFA、Phos会計など)への入口も兼ねる。

- 利用者はサークルメンバー(数人〜十数人)だけ。外部には公開しない。外注先やゲストはログインせず、台帳に載るだけ
- 本番: 未定(案は `https://hub.phosprism.com`)。Cloudflare Workers、Worker 名 `phoshub`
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
| テスト | vitest。D1 は Node 組み込みの SQLite(`node:sqlite`)に migrations を当てて置き換える |

フロントエンドのフレームワークは使わない。画面はフォームの POST とリダイレクトで動かし、JS は確認ダイアログ、締切の提案の差分表示、絞り込みの自動送信などに限る。R2 と KV は v1 では使わない(ファイルは外部ストレージの URL で持つ)。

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
  routes/            画面ごとのハンドラ(releases.tsx, commissions.tsx, ...)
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
npm run db:migrate:local     # ローカル D1 にマイグレーションを当てる
npm run db:seed:local        # ローカル D1 にシードデータを入れる
npm test                     # vitest
npm run typecheck            # src と test の両方を tsc で確かめる
npm run check                # typecheck と test をまとめて流す。push の前に必ず通す
npm run db:migrate:remote    # 本番 D1 にマイグレーションを当てる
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
| `ADMIN_DISCORD_IDS` | secret | 初期の管理者の Discord ID(カンマ区切り)。ここにある人は常に管理者になる |
| `AUTH_MODE` | ローカルのみ | `dev` で開発用ログインを有効にする |

- シークレットは `npx wrangler secret put <名前>` で登録し、ローカルでは `.dev.vars` に書く。`.dev.vars` はコミットしない(.gitignore 済み)
- 名前の一覧は `.dev.vars.example` に値なしで置く
- `SESSION_SECRET` か `PHOSSSO_CLIENT_ID` がないあいだは、アプリは誰も通さない

## コーディング規約

PhosSSO に合わせる。

- ダブルクォート、セミコロンあり、インデント2スペース。コメントは日本語で、「なぜそうするか」を書く
- ロジック(締切の逆算、ステータス遷移、権限)は `src/domain/` の純粋関数に置き、D1 や Hono に依存させない。テストはまずここに書く
- 権限の判定は必ずサーバー側で行う。画面でボタンを隠すだけにしない。金額を見せない利用者には、クエリの段階で金額の列を返さない
- SQL は必ずプレースホルダでバインドする。文字列連結で値を埋め込まない
- 画面の出力は Hono JSX のエスケープに任せる。`dangerouslySetInnerHTML` はアイコンの SVG 定数と、`markdown-it`(`html: false`)で変換した議事録の本文だけに使う
- POST はすべてセッションに紐づく CSRF トークンと `Origin` ヘッダーを確かめる
- 主要データの作成・更新・削除・ステータス変更は、同じ `batch` の中で `audit_logs` に書く(`src/services/audit.ts` を通す)
- 削除は `deleted_at` を入れる論理削除にする。一覧と検索では `deleted_at IS NULL` を必ず付ける
- 日付は `YYYY-MM-DD`(日本時間の暦日)、日時は ISO 8601(UTC)で保存する。「今日」は必ず `src/domain/dates.ts` の日本時間の関数で求める。`new Date()` の地方時に頼らない
- 金額は円の整数で持つ。小数は使わない
- 画面の文言は日本語。natural-japanese スキルの方針に従い、短く、結論を先に書く。感嘆符、絵文字、誇張した言い方は使わない
- 画面の見た目は `docs/ui.md` と unslop スキルの方針に従う。スマホ幅(375px)でも操作できることを確かめる

## Git とデプロイの運用

- `main` に直接コミットして push する。変更はまとまりごとにコミットし、そのたびに `origin main` へ push する
- コミットメッセージは日本語で書く。PhosSSO と同じく、1行目に何を変えたかを文で書き(種別の接頭辞は付けない)、必要なら空行のあとに理由や補足を書く
- **push の前に必ず `npm run check`(型チェックとテスト)を通す。失敗したら push しない**
- デプロイの方法は未決(DESIGN.md の未決事項を参照)。決まったらここに書く
  - (A) Cloudflare の Git 連携(Workers Builds)。main への push で自動デプロイされるので、Claude は push までを行う
  - (B) push のあとに `npm run deploy`(`wrangler deploy`)でデプロイする
- D1 のマイグレーションは、デプロイ(または (A) の場合は push)の前に本番へ当てる(`npm run db:migrate:remote`)
  - 破壊的な変更(列やテーブルの削除、型の変更、データを書き換える UPDATE / DELETE)を含むときは、当てる前に必ず人間に確認する。確認の前に `npx wrangler d1 time-travel info phoshub` で戻せる時点を記録する
  - 本番に当てたマイグレーションのファイルは書き換えない。直すときは新しい番号のファイルを足す
- APIキー、PhosSSO のクライアントシークレットなどの秘密情報はコミットしない
- push やデプロイに失敗したら、強制 push や履歴の書き換えで解決しない。エラーの内容を人間に報告する
- リポジトリは公開(public)なので、実在のメンバーや取引先の名前、金額をシードデータやテストに書かない。架空の値を使う

## 作業の進め方

- 実装は DESIGN.md の「実装フェーズ」の順に進める。フェーズが終わるたびに、動作確認の方法を人間に伝え、次のフェーズに進んでよいかを確認する
- 各フェーズで、マイグレーション、シードデータ、主要ロジック(締切の逆算、ステータス遷移、権限チェック)のテストを書く
- 仕様が決まっていないことに出会ったら、推測で埋めずに DESIGN.md の「未決事項」に足して人間に聞く
