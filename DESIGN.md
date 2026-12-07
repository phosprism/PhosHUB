# PhosHUB 設計書

PhosHUB の仕様を決める文書。実装はこの文書に従い、仕様を変えたらこの文書も更新する。
「未決事項」の項目は、決まりしだい本文に反映して一覧から消す。

- 版: 0.15。Google Drive のファイルを、ファイル名から楽曲と工程に紐づけるようにした
- 最終更新: 2026-12-07

## 1. 概要

Phos'Prism のメンバーが、新譜の制作進行、外注先・ゲストとのやり取り、会議で決めたことを1か所で確かめるためのポータル。次の4つの機能を持つ。

1. メンバーポータル(ダッシュボード)
2. 制作進行管理
3. 外注・ゲスト管理
4. 議事録・決定事項ログ

あわせて、ほかの Phos シリーズ(PhosSSO、PhosMFA、Phos会計など)への入口になる。

### 前提

- 利用者はサークルメンバーの数人〜十数人。外部には公開しない
- 外注先・ゲストは v1 ではログインしない。台帳に載るだけ
- ログインは PhosSSO(Discord アカウント)。PhosSSO の全体条件(サークルの Discord サーバーへの参加)を満たした人だけが PhosHUB にログインできる
- UI は日本語。タイムゾーンは Asia/Tokyo 固定。スマホ(幅 375px)でも使えるようにする
- 技術構成は CLAUDE.md のとおり(Workers + Hono JSX + D1)

### v1 でやらないこと

- 外注先・ゲストのログイン、外部への共有リンク
- ファイルのアップロード(納品物や資料は Google Drive などの URL で持つ。Drive のファイルの一覧は読む。3.2「Drive のファイル」)
- 振込先(銀行口座番号など)の保存
- メールや Discord への通知。v1 は画面の表示だけにし、あとから足せる形にする
- Phos会計との自動連携(連携できるよう、支払いの項目を独立させておく)

## 2. 権限

役割は「管理者」と「メンバー」の2つ。PhosHUB の中で持つ(PhosSSO の `roles` は使わない)。

| 操作 | 管理者 | メンバー |
| --- | --- | --- |
| ダッシュボード、制作進行、議事録、決定事項の閲覧・作成・編集・削除 | ○ | ○ |
| 取引先台帳・外注依頼の閲覧・作成・編集 | ○ | ○ |
| 外注依頼の金額・支払予定日・支払日の閲覧・編集、「支払済」への変更 | ○ | ○ |
| 外注依頼のステータスを1つ前に戻す(誤操作の修正) | ○ | ○ |
| メンバー管理(役割の変更、利用の停止、Discord からの取り込み) | ○ | × |
| ツール一覧の設定 | ○ | × |
| 操作ログの閲覧 | ○ | × |
| 削除したデータの復元 | ○ | × |

- 権限の判定は `src/domain/perm.ts` にまとめ、すべてのルートでサーバー側で行う
- `ADMIN_DISCORD_IDS` にある人は常に管理者として扱う。管理者が1人もいなくなる操作(最後の管理者の降格・停止)は断る
- 利用を止めた人(`users.disabled_at` あり)は、セッションが残っていても次のリクエストから断る
- 自分自身の役割は変えられない

### ログインと利用者の登録

1. `/auth/login` で PhosSSO に送る。`state`、`nonce`、PKCE(S256)を使い、スコープは `openid profile` にする
2. `/auth/callback` で ID トークンを検証し、`sub`(Discord ID)で `users` を探す
3. 見つからなければメンバーとして自動で登録する。誰がログインできるかは PhosSSO 側で、PhosHUB のクライアントにサークルメンバーのロールなどの条件を付けて絞る
4. 表示名・アバターはログインのたびに PhosSSO の値で更新する。ただし利用者が PhosHUB の中で決めた「活動名」は上書きしない
5. セッションは HMAC 署名付き Cookie(`phoshub_session`)で7日。切れたら PhosSSO に送り直し、参加条件を確かめ直す
6. `error=access_denied` で戻ってきたら、「ログインできませんでした」と再試行のリンクを出す

実装は Phos会計の `src/auth.ts` を土台にする。

### メンバーの取り込み

まだログインしていない人もタスクの担当に選べるように、管理者はサークルの Discord サーバーのメンバーを取り込める。

1. `/admin/members` の「Discord から取り込む」で `/admin/members/import` を開く。開いたときに、フォスプリ bot(ファンサーバーとサークルのサーバーで動いている bot)のトークンで Discord の API を呼び、サークルのサーバーのメンバーとロールを読む。bot は常時接続させない
2. メンバーを名前順に並べ、ロール名を添える。bot は出さない。未登録の人だけ選べ、登録済みと利用停止中の人は状態だけを出す
3. 「取り込む」を押すと、Discord から読み直したうえで、選んだ未登録の人をメンバー(役割は「メンバー」)として登録する。名前はサーバーのニックネーム、表示名、ユーザー名の順に使う。初めてログインすると、表示名とアバターは PhosSSO の値で上書きする
4. 同時に、サーバーにいない登録済みの人の利用を止める。`ADMIN_DISCORD_IDS` の人と、操作している本人は止めない。止める人がいるときは、画面に一覧を出し、押す前に確認する。サーバーに戻った人は、メンバーの画面で利用を再開する
5. 取り込みは、ボタンを押したときだけ行う。cron では行わない
6. 取り込んでも本人には知らせない(PhosHUB のお知らせも Discord の DM も出さない)。取り込んだことは、管理者が Discord で直接伝える
7. 必要な設定は、secret の `DISCORD_BOT_TOKEN`(bot のトークン)と `DISCORD_GUILD_ID`(サークルのサーバーの ID)。bot には Discord Developer Portal で Server Members Intent をオンにしておく

## 3. 機能要件

### 3.1 メンバーポータル(ダッシュボード)

ログイン後のトップ画面(`/`)。上から次の順に並べる。

1. **自分のタスク**: 自分が担当の未完了タスクとアクションアイテム(タスクに変換していないもの)を締切順に10件まで。期限切れは赤、7日以内は注意の色で強調する。締切のないものは最後
2. **進行中の作品**: ステータスが「企画中」「制作中」の作品ごとに、イベント日、入稿締切までの日数、工程の完了率(完了したタスク数 / タスク数)と、期限切れのタスク数
3. **対応待ちの外注**: 「合意」「制作中」で納期が14日以内または過ぎたもの(納品待ち)、「納品済」(検収待ち)、「検収済」(支払い待ち)。支払い待ちには金額と支払予定日を添える
4. **最近の決定事項**: 直近30日に決まった、有効な決定事項を新しい順に5件
5. **ツール一覧**: 管理者が登録した Phos シリーズへのリンクのカード
6. **お知らせ**: 未読の通知(3.5)を新しい順に5件

「期限切れ」「7日以内」の判定は 6 章の定義に従う。

### 3.2 制作進行管理

#### 構造

```
作品(リリース)
├─ 工程の定義(作品ごと。追加・削除・並べ替えできる)
├─ 楽曲
│   ├─ タスク(楽曲 × 工程。1つの楽曲・工程に1件)
│   └─ 楽曲タスク(歌詞カードの原稿など、工程にないその曲だけの作業)
└─ 作品タスク(ジャケット、ブックレット、盤面、告知など、楽曲に属さないもの)
```

- **作品**: タイトル、頒布予定のイベント名と日付、入稿締切、ステータス、メモ
- **楽曲**: トラック番号、曲名、原曲、担当者、メモ
  - 曲名は空欄でもよい。そのときは「曲名未定」と出す。ただし、曲名か原曲名のどちらかは入れる
  - 作品の画面で楽曲を追加するときに、原曲を1組まで一緒に入れられる。2組目からは楽曲の編集画面で追加する
  - 原曲は、原作の作品名と曲名の組で持ち、1曲に複数を付けられる
  - 担当者は、役割と人の組で持ち、1曲に複数を付けられる
  - 担当者はメンバーか、取引先台帳の取引先(ゲストボーカルなど)のどちらか
  - 原作の作品名と曲名は自由入力。過去に入れた値を候補として出す
- **工程の定義**: 名前、並び順、日数、締切日。日数はその工程にかける日数で、締切の逆算に使う。締切日を入れると、逆算せずにその日を締切にする(8.2)。どちらも空欄でもよい
  - 工程と日数はサークルで決まったものがなく、作品ごとに違う。そのため、全体で共通の標準工程は持たない
  - 作品の作成フォームには、工程の初期値として「作曲・編曲 → 録音 → ミックス → マスタリング」を出す。日数は空欄にする。前の作品を選ぶと、その作品の工程と日数をコピーできる
  - 工程を足すと、その作品のすべての楽曲にタスクができる。工程を消すと、その工程のタスクは論理削除する
- **タスク**: 担当者(メンバー1人、または未定)、締切、ステータス(未着手 / 進行中 / 確認待ち / 完了)、メモ、参考 URL
  - 楽曲を足すと、その作品の工程の数だけタスクができる
  - 作品タスクは名前を自由に付けて足す。決まった雛形はないので持たない。作品の作成時に前の作品を選ぶと、その作品タスクの名前と「入稿締切の何日前か」をコピーできる
  - 楽曲タスクも名前を自由に付けて足す。楽曲の画面か、作品の画面で楽曲を選んで足す。締切の決め方、名前の変更、削除は作品タスクと同じ。前の作品からはコピーしない(楽曲は作品ごとに違うため)
  - 楽曲を消すと、その楽曲の楽曲タスクも一緒に論理削除し、楽曲を戻すと一緒に戻す

#### 表示

- **マトリクス**(`/releases/:id`): 行が楽曲、列が工程のセル表。セルに担当者、締切、ステータスを出し、期限切れと7日以内を色で示す。スマホでは楽曲ごとのカードに切り替え、工程を縦に並べる。表の下に作品タスクと、この作品に紐づく外注依頼の納期を出す
- **タスク一覧**(`/tasks`): 担当者別。担当者、作品、ステータス、期限(期限切れ / 7日以内 / すべて)で絞り込む。外注依頼の納期も同じ一覧に「外注」として並べる(3.3)。初期表示は「自分」の未完了

#### Drive のファイル

作品ごとに Google Drive のフォルダを1つ設定し、その中のファイルを、ファイル名から楽曲と工程に紐づける。PhosHUB はファイルの名前と更新日時を読むだけで、ファイルを書き換えたり保存したりはしない。

1. 作品の画面の「Drive のファイル」で、メンバーがフォルダの URL を保存する。フォルダは「リンクを知っている全員」が閲覧できるように共有しておく。フォルダを変えるか消すと、前に読み込んだ一覧は消える
2. 「Drive から読み込む」を押すと、フォルダの中のファイルを読む。サブフォルダも3階層まで読み、2000件で打ち切る。ゴミ箱のファイルとフォルダ自体は数えない。自動では読まない
3. ファイル名は `03_夜明けの見本_ミックス_v2.wav` のように「曲番号_曲名_工程名_版」にする。工程名と版は省ける。全角と半角、版の `v` の大文字と小文字は区別しない
4. 紐づけは曲番号で決める。曲名が PhosHUB の曲名と違っても紐づけ、違うことを知らせる。曲名未定の楽曲は曲名を確かめない。工程名は作品の工程の名前と同じときだけ工程に紐づけ、ないときは知らせる。最後の部分が工程名と同じでも、曲名しかない名前(`04_ミックス.wav`)は曲名として読む
5. 曲番号で始まらないファイルと、曲番号に当たる楽曲がないファイルは紐づけず、「ファイル名を直すもの」に理由と一緒に並べる。曲名や工程名が違うものも、紐づけたうえでここに並べる
6. 読み込むたびに、その作品のファイルの一覧を丸ごと入れ替え、操作ログに件数を書く
7. 表示する場所は3つ。作品の画面に「ファイル名を直すもの」と紐づけたファイルの一覧、楽曲の画面にその楽曲のファイル、マトリクスの各セルに、その楽曲と工程の最新のファイルへのリンクを出す。最新は版の大きいもの、版がなければ更新日時の新しいもの
8. 必要な設定は secret の `GOOGLE_API_KEY`。Google Cloud で Drive API を有効にし、API キーの「API の制限」で Drive API だけを選んでおく。キーがないか使えないときは、読み込みを止めて直し方を出す

#### 締切の自動提案

8 章の仕様に従い、入稿締切と工程の日数から各タスクの目安の締切を出す。手で入れた締切は上書きしない。

### 3.3 外注・ゲスト管理

#### 取引先台帳

- 名前(活動名)、役割、連絡手段、SNS などのリンク(複数)、メモ
  - 役割は、イラスト / ゲストボーカル / マスタリング / ミックス / デザイン / 演奏 / その他から複数選べる
  - 連絡手段は自由記述にする。例: 「X の DM」「メール」
- 詳細画面に過去の依頼履歴(依頼の一覧)と、楽曲の担当者として載っている曲を出す
- 振込先の情報は保存しない。入力欄も作らない

#### 依頼

- 取引先、紐づく作品・楽曲(どちらも任意)、件名、依頼内容、窓口のメンバー、納期
- 権利条件: クレジット表記、二次利用の可否(可 / 不可 / 要相談 / 未確認)、その他の条件(自由記述)
- 納品物の URL、納品日、検収日
- 支払い: 金額(円、税込の総額)、支払予定日、支払日。依頼の本体とは別の項目として持つ。全員が見られ、全員が編集でき、「支払済」にもできる。変更は操作ログに残る
- Phos会計の支出と紐づけるための欄(`accounting_ref`)を空のまま用意しておく
- ステータスは 7.2 の遷移に従う。ステータスが変わるたびに操作ログに残し、詳細画面に履歴として出す
- 「合意」から「納品済」になるまでのあいだ、納期を制作進行のタスク一覧とマトリクスに出す

### 3.4 議事録・決定事項ログ

#### 会議と議事録

- 日付、題名、参加者、議題、議事録の本文(Markdown)
  - 参加者はメンバーから選ぶ。メンバー以外の人は自由記述の欄に書く
- 本文は `markdown-it` で表示する。`html: false` にして、本文に書かれた HTML のタグはそのまま文字として出す
- 会議の詳細画面から、その会議で決まった決定事項とアクションアイテムを登録できる
- 会議を削除しても、その会議の決定事項とアクションアイテムは削除しない。元になった会議の欄が空になるだけ

#### 決定事項

議事録とは別のデータとして持つ。会議に紐づけずに登録してもよい(Discord で決めたことなど)。

- 内容(1〜2文の要約)、補足(任意、Markdown)、決定日、関連する作品(複数可)、タグ(複数可)、元になった会議(任意)
- 種類: 新規 / 変更 / 撤回
  - 「変更」「撤回」は、新しい決定事項を作り、`supersedes_id` で古い決定事項を指す。古い行は書き換えない
  - 1つの決定事項を置き換えられるのは1件だけにし、履歴が枝分かれしないようにする。すでに置き換えられた決定事項は、さらに置き換えられない(最新のものを置き換える)
  - 「撤回」の決定事項は置き換えられない。同じことをもう一度決めるときは、新規の決定事項として登録する
  - 状態は保存せず、問い合わせのときに求める: 置き換えられていない「新規」「変更」は**有効**、置き換えられたものは**変更済み**、「撤回」の決定事項と、それに置き換えられたものは**撤回済み**
- 詳細画面では、その決定事項の履歴を古いものから新しいものまで並べて出す
- 削除できるのは、ほかの決定事項に置き換えられていないものだけ。置き換えられたものを消すときは、先に置き換えた側を消す
- 作品の詳細画面には、その作品に紐づく有効な決定事項を出す
- 検索(`/decisions`): キーワード(内容と補足の部分一致)、タグ、作品、決定日の範囲で絞る。初期表示は有効なものだけで、「履歴も含める」で変更済み・撤回済みも出す
  - 例: 作品「新譜A」とタグ「価格」で絞ると、いま有効な頒布価格の決定がすぐ出る

#### アクションアイテム

- 内容、担当者(メンバー1人)、期限、ステータス(未完了 / 完了 / 取り消し)、元の会議か決定事項(任意)
- 「タスクにする」で制作進行のタスクに変換する。作品か楽曲を選ぶと、内容・担当者・期限を引き継いだ作品タスクか楽曲タスクを作り、アクションアイテムに `task_id` を入れる
  - 期限は、手で決めた締切(`due_date_manual = 1`)として入れる。締切の見直しで上書きしないようにするため
  - 変換できるのは未完了のものだけ。変換したあとのステータスはタスクの側で管理し、アクションアイテムの画面にはタスクのステータスを出す。タスクが完了なら完了、それ以外は未完了として一覧で絞り込む
  - 1つのアクションアイテムから作れるタスクは1件。変換したタスクを削除したら、アクションアイテムはふたたび編集・変換できる

### 3.5 通知

- v1 では画面の表示だけ。サイドバー(スマホでは上部)のベルに未読の数を出す。ベルを押すと、お知らせをモーダルで開く(未読を先に、新しい順で20件)。全部は `/notifications` で見る。JS が動かないときは、ベルで `/notifications` に移る
- 通知を押すと既読にして、その画面を開く。モーダルと `/notifications` の両方に「すべて既読にする」があり、モーダルから押したときは開いていた画面に戻る
- 通知を作る処理は `src/services/notify.ts` の `notify(event)` に集め、イベントを「誰に」「何を」に変換する部分と、届ける部分(v1 は `notifications` テーブルに書くだけ)を分ける。メールや Discord を足すときは届ける部分を増やす
- 通知するイベント(v1)
  - タスク、アクションアイテム、外注依頼の窓口を自分に割り当てられた(自分で割り当てたときと、担当が変わらない保存では出さない)。アクションアイテムをタスクにしたときは、担当が同じなので出さない
  - 自分のタスク・アクションアイテムの締切まで3日以内になった、または過ぎた(毎朝 9:07 の cron で判定)
    - 「ちょうど3日後」ではなく「3日以内」で判定する。cron が1日動かなくても、次の日に知らせるため
    - 対象は、未完了で担当のいるもの。タスクは作品が「企画中」「制作中」のものだけ。タスクにしたアクションアイテムはタスクの側で知らせる。利用を止めた人には出さない
  - 外注依頼が「納品済」になった(窓口のメンバーへ。窓口が自分で納品済にしたときは出さない)
- 締切の通知を二重に作らないよう `dedupe_key` に一意制約を付ける(例: `due:task:12:2026-12-10`、`overdue:task:12:2026-12-10`)。締切日をキーに入れるので、締切を変えたらまた知らせる。操作で出す通知は `dedupe_key` を NULL にする

## 4. 横断要件

### 4.1 操作ログ

- 主要データ(作品、工程、楽曲、タスク、取引先、外注依頼、会議、決定事項、アクションアイテム、ツール、メンバー)の作成・更新・削除・復元・ステータス変更を `audit_logs` に記録する
- 記録する内容: 日時、操作した人、対象の種類と ID、操作、要約(「タスク『ミックス』のステータスを進行中から確認待ちに変更」)、変更前後の値。変更前後の値は、変わった列だけを JSON で持つ
- データの変更と同じ `DB.batch` で書き、片方だけ残ることがないようにする
- 管理者は `/admin/audit` で対象・人・期間で絞って見られる。外注依頼の画面には、その依頼の履歴を出す

### 4.2 論理削除

- 主要データは `deleted_at` と `deleted_by` を持ち、削除しても行は消さない
- 親を消したときは、子も同じ時刻で論理削除する(作品 → 楽曲・工程・タスク)。復元するときは、同じ時刻に消えた子もまとめて戻す
- 楽曲を戻したときは、その楽曲が消えていたあいだに追加された工程のタスクを作る。工程を戻したときも同じく、そのあいだに追加された楽曲のタスクを作る。作ったタスクの締切は空にし、「締切の見直し」で入れる
- 管理者は `/admin/trash` で削除したデータを一覧し、復元できる
- 決定事項を戻すとき、置き換え前の決定事項をすでに別の決定事項が置き換えていたら、戻さない(置き換えは1件だけ)。置き換え前の決定事項が削除されているときは、先にそちらを戻す
- 物理削除は v1 では行わない

### 4.3 日付と時刻

6 章を参照。

## 5. データモデル

- 主キーは `INTEGER PRIMARY KEY AUTOINCREMENT`
- 日付は `TEXT`(`YYYY-MM-DD`、日本時間の暦日)、日時は `TEXT`(ISO 8601、UTC)
- 真偽値は `INTEGER`(0 / 1)、配列は正規化した子テーブルで持つ
- 論理削除の対象には `created_at`、`created_by`、`updated_at`、`updated_by`、`deleted_at`、`deleted_by` を付ける(下の表では「共通列」と書く)

### 5.1 テーブル

#### users(メンバー)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| discord_id | TEXT UNIQUE NOT NULL | PhosSSO の `sub` |
| display_name | TEXT NOT NULL | PhosSSO から取り込む表示名 |
| username | TEXT | Discord のユーザー名 |
| avatar_url | TEXT | |
| circle_name | TEXT | サークルでの活動名。空なら display_name を使う |
| role | TEXT NOT NULL | `admin` / `member` |
| disabled_at | TEXT | 利用を止めた日時 |
| last_login_at | TEXT | |
| created_at, updated_at | TEXT | |

メンバーは論理削除せず、利用の停止で扱う(過去の担当者の表示を残すため)。

#### tools(ツール一覧)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| name | TEXT NOT NULL | 例: Phos会計 |
| url | TEXT NOT NULL | `https://` で始まるもの |
| description | TEXT | 1行の説明 |
| sort_order | INTEGER NOT NULL | |
| 共通列 | | |

初期値: PhosSSO(`https://sso.phosprism.com`)、PhosMFA(`https://auth.phosprism.com`)、Phos会計(`https://kaikei.phosprism.com`)

#### releases(作品)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| title | TEXT NOT NULL | |
| event_name | TEXT | 頒布予定のイベント |
| event_date | TEXT | 頒布予定日 |
| submission_deadline | TEXT | 入稿締切 |
| status | TEXT NOT NULL | `planning` 企画中 / `production` 制作中 / `submitted` 入稿済 / `released` 頒布済 / `cancelled` 中止 |
| buffer_days | INTEGER NOT NULL DEFAULT 0 | 最後の工程の締切から入稿締切までの余裕の日数(8 章) |
| memo | TEXT | |
| drive_folder_id | TEXT | Google Drive のフォルダの ID(3.2「Drive のファイル」) |
| drive_synced_at | TEXT | 最後に Drive から読み込んだ日時 |
| 共通列 | | |

#### release_steps(作品ごとの工程)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| release_id | INTEGER NOT NULL → releases | |
| name | TEXT NOT NULL | |
| sort_order | INTEGER NOT NULL | 小さいほど先の工程 |
| duration_days | INTEGER | 工程にかける日数。NULL なら未定 |
| due_date | TEXT | 日付で決めた締切。入っていれば逆算より優先する(8.2) |
| 共通列 | | |

#### songs(楽曲)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| release_id | INTEGER NOT NULL → releases | |
| track_no | INTEGER | |
| title | TEXT NOT NULL | 仮題でもよい。空文字なら「曲名未定」と出す |
| memo | TEXT | |
| 共通列 | | |

#### drive_files(Drive のファイル)

読み込んだときの Drive のファイルの写し。読み込むたびに作品ごとに入れ替えるので、共通列と論理削除は持たない。

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| release_id | INTEGER NOT NULL → releases | |
| drive_id | TEXT NOT NULL | Drive のファイルの ID |
| name | TEXT NOT NULL | ファイル名 |
| song_id | INTEGER → songs | 紐づけた楽曲。紐づけられなければ NULL |
| step_id | INTEGER → release_steps | 紐づけた工程 |
| version | INTEGER | ファイル名の版 |
| modified_at | TEXT | Drive の更新日時 |
| problem | TEXT | 紐づけられなかった理由 |
| note | TEXT | 紐づけたが、曲名や工程名が違うこと |
| synced_at | TEXT NOT NULL | 読み込んだ日時 |

`release_id` と `song_id` に索引を付ける。紐づけた楽曲を消したら、表示では紐づけていないものとして扱う。

#### song_originals(原曲)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| song_id | INTEGER NOT NULL → songs | |
| original_work | TEXT NOT NULL | 原作の作品名(例: 東方紅魔郷) |
| original_title | TEXT NOT NULL | 原曲名 |
| sort_order | INTEGER NOT NULL | |

#### song_credits(楽曲の担当者)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| song_id | INTEGER NOT NULL → songs | |
| role | TEXT NOT NULL | 編曲 / ボーカル / 作詞 / ミックス / 演奏(〇〇) など。候補から選ぶか自由入力 |
| user_id | INTEGER → users | メンバーのとき |
| vendor_id | INTEGER → vendors | 取引先のとき |
| sort_order | INTEGER NOT NULL | |

`CHECK ((user_id IS NULL) <> (vendor_id IS NULL))` でどちらか一方だけを持つ。

#### tasks(タスク)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| release_id | INTEGER NOT NULL → releases | |
| song_id | INTEGER → songs | 楽曲 × 工程のタスクと、楽曲タスクのとき |
| step_id | INTEGER → release_steps | 楽曲 × 工程のタスクのとき |
| title | TEXT | 作品タスクと楽曲タスクの名前。楽曲 × 工程のタスクでは空(工程名を表示する) |
| assignee_id | INTEGER → users | 未定なら NULL |
| due_date | TEXT | いまの締切 |
| due_date_manual | INTEGER NOT NULL DEFAULT 0 | 1 なら手で決めた締切。逆算で上書きしない |
| days_before_deadline | INTEGER | 作品タスクと楽曲タスクの目安(入稿締切の何日前か)。NULL なら提案しない |
| status | TEXT NOT NULL | `todo` 未着手 / `doing` 進行中 / `review` 確認待ち / `done` 完了 |
| memo | TEXT | |
| ref_url | TEXT | 参考 URL(デモ、ステムなど) |
| completed_at | TEXT | |
| 共通列 | | |

- `CHECK (step_id IS NULL OR song_id IS NOT NULL)`。工程のあるタスクは必ず楽曲に付く。楽曲だけで工程のないものが楽曲タスク(0005 で、作品タスクと楽曲 × 工程のタスクしか許さなかった制約を緩めた)
- `CREATE UNIQUE INDEX ... ON tasks(song_id, step_id) WHERE deleted_at IS NULL AND step_id IS NOT NULL`

#### vendors(取引先)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| name | TEXT NOT NULL | 活動名 |
| contact | TEXT | 連絡手段 |
| memo | TEXT | |
| 共通列 | | |

子テーブル `vendor_roles(vendor_id, role)`、`vendor_links(id, vendor_id, label, url, sort_order)`。

#### commissions(外注依頼)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| vendor_id | INTEGER NOT NULL → vendors | |
| release_id | INTEGER → releases | |
| song_id | INTEGER → songs | |
| title | TEXT NOT NULL | 例: ジャケットイラスト |
| description | TEXT | 依頼内容 |
| owner_id | INTEGER → users | 窓口のメンバー |
| due_date | TEXT | 納期 |
| status | TEXT NOT NULL | 7.2 を参照 |
| credit_text | TEXT | クレジット表記 |
| secondary_use | TEXT NOT NULL DEFAULT 'unknown' | `allowed` 可 / `denied` 不可 / `ask` 要相談 / `unknown` 未確認 |
| rights_memo | TEXT | その他の権利条件 |
| deliverable_url | TEXT | 納品物の場所 |
| delivered_on | TEXT | 納品日 |
| accepted_on | TEXT | 検収日 |
| cancel_reason | TEXT | |
| cancelled_from | TEXT | キャンセルする前のステータス。キャンセルを取り消すときの戻り先 |
| 共通列 | | |

#### commission_payments(外注依頼の支払い)

依頼1件につき1行(`commission_id` に一意制約)。編集できる人が違うため、また将来 Phos会計と連携するため、依頼の本体と分ける。

| 列 | 型 | 内容 |
| --- | --- | --- |
| commission_id | INTEGER PK → commissions | |
| amount | INTEGER | 円、税込の総額。未定なら NULL |
| payment_due_date | TEXT | 支払予定日 |
| paid_on | TEXT | 支払日 |
| accounting_ref | TEXT | Phos会計の支出 ID(v1 は使わない) |
| memo | TEXT | 支払いに関するメモ(振込先は書かない旨を画面に出す) |
| updated_at, updated_by | | |

#### meetings(会議)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| held_on | TEXT NOT NULL | 日付 |
| title | TEXT NOT NULL | |
| agenda | TEXT | 議題 |
| body_md | TEXT | 議事録の本文 |
| guests | TEXT | メンバー以外の参加者(自由記述) |
| 共通列 | | |

子テーブル `meeting_attendees(meeting_id, user_id)`。

#### decisions(決定事項)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| content | TEXT NOT NULL | 決定の要約 |
| detail_md | TEXT | 補足 |
| decided_on | TEXT NOT NULL | 決定日 |
| kind | TEXT NOT NULL | `new` 新規 / `change` 変更 / `revoke` 撤回 |
| supersedes_id | INTEGER → decisions | 変更・撤回の対象。`new` では NULL、それ以外では必須 |
| meeting_id | INTEGER → meetings | |
| 共通列 | | |

- `CREATE UNIQUE INDEX ... ON decisions(supersedes_id) WHERE deleted_at IS NULL AND supersedes_id IS NOT NULL`(置き換えは1件だけ)
- 子テーブル `decision_releases(decision_id, release_id)`、`decision_tags(decision_id, tag)`
- 置き換えた側の決定事項を論理削除すると、置き換えられた側は元の状態(有効)に戻る。その操作は確認ダイアログを出し、操作ログに残す

#### action_items(アクションアイテム)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| content | TEXT NOT NULL | |
| assignee_id | INTEGER → users | |
| due_date | TEXT | |
| status | TEXT NOT NULL | `open` 未完了 / `done` 完了 / `cancelled` 取り消し |
| meeting_id | INTEGER → meetings | |
| decision_id | INTEGER → decisions | |
| task_id | INTEGER UNIQUE → tasks | 変換したタスク |
| 共通列 | | |

#### notifications(通知)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| user_id | INTEGER NOT NULL → users | 受け取る人 |
| kind | TEXT NOT NULL | `assigned` / `due_soon` / `overdue` / `delivered` |
| title | TEXT NOT NULL | |
| link | TEXT NOT NULL | 開く画面のパス |
| dedupe_key | TEXT UNIQUE | 締切の通知の重複を防ぐキー。操作で出す通知は NULL |
| created_at | TEXT NOT NULL | |
| read_at | TEXT | |

#### audit_logs(操作ログ)

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | INTEGER PK | |
| at | TEXT NOT NULL | |
| user_id | INTEGER → users | cron のときは NULL |
| entity_type | TEXT NOT NULL | `release` / `task` / `commission` など |
| entity_id | INTEGER NOT NULL | |
| action | TEXT NOT NULL | `create` / `update` / `delete` / `restore` / `status` |
| summary | TEXT NOT NULL | 人が読む要約 |
| changes | TEXT | 変わった列の変更前後(JSON) |

`(entity_type, entity_id)` と `at` に索引を付ける。

### 5.2 ER 図

```mermaid
erDiagram
  users ||--o{ tasks : "担当"
  users ||--o{ song_credits : "担当"
  users ||--o{ commissions : "窓口"
  users ||--o{ meeting_attendees : "参加"
  users ||--o{ action_items : "担当"
  users ||--o{ notifications : "受け取る"
  users ||--o{ audit_logs : "操作"

  releases ||--o{ release_steps : "工程"
  releases ||--o{ songs : "収録"
  releases ||--o{ tasks : "持つ"
  release_steps ||--o{ tasks : "工程"
  songs ||--o{ tasks : "楽曲"
  songs ||--o{ song_originals : "原曲"
  songs ||--o{ song_credits : "担当者"
  releases ||--o{ drive_files : "Drive"
  songs ||--o{ drive_files : "紐づく"
  release_steps ||--o{ drive_files : "工程"

  vendors ||--o{ vendor_roles : "役割"
  vendors ||--o{ vendor_links : "リンク"
  vendors ||--o{ song_credits : "担当"
  vendors ||--o{ commissions : "依頼"
  releases ||--o{ commissions : "紐づく"
  songs ||--o{ commissions : "紐づく"
  commissions ||--|| commission_payments : "支払い"

  meetings ||--o{ meeting_attendees : "参加者"
  meetings ||--o{ decisions : "決めた"
  meetings ||--o{ action_items : "出た"
  decisions ||--o| decisions : "supersedes"
  decisions ||--o{ decision_releases : "関連作品"
  releases ||--o{ decision_releases : ""
  decisions ||--o{ decision_tags : "タグ"
  decisions ||--o{ action_items : "出た"
  action_items |o--o| tasks : "変換"
```

## 6. 日付の扱い

- 保存する日付は日本時間の暦日(`YYYY-MM-DD`)。時刻を持たない
- 「今日」は `todayJst()`(UTC の現在時刻に9時間を足した日付)で求める
- 締切の判定(未完了のものだけが対象)
  - **期限切れ**: 締切 < 今日
  - **7日以内**: 今日 ≤ 締切 ≤ 今日 + 7日
  - 締切が今日のものは「7日以内」に入れ、「今日まで」と表示する
- 表示は `2026年12月30日(水)` の形。一覧では `12/30(水)` と残り日数(「あと3日」「2日超過」)を添える
- cron は日本時間 9:00 前後に1日1回動かす(`7 0 * * *` UTC。`wrangler.jsonc` の `triggers`)

## 7. ステータス遷移

遷移の可否は `src/domain/status.ts` の表で決め、表にない遷移はサーバーで断る。

### 7.1 制作工程(タスク)

```mermaid
stateDiagram-v2
  [*] --> todo
  todo --> doing : 着手
  doing --> todo : 未着手に戻す
  doing --> review : 確認を依頼
  review --> doing : 差し戻し
  review --> done : 完了
  doing --> done : 完了(確認なし)
  done --> doing : 再開
```

- `todo` 未着手 / `doing` 進行中 / `review` 確認待ち / `done` 完了
- `done` になったら `completed_at` を入れ、`done` から出たら消す
- 確認を省いて `doing` から `done` にしてもよい(小さな作品タスク向け)。`todo` から直接 `done` にはできない

### 7.2 外注依頼

```mermaid
stateDiagram-v2
  [*] --> proposed
  proposed --> agreed : 合意
  agreed --> in_progress : 制作開始
  in_progress --> delivered : 納品
  delivered --> in_progress : リテイク
  delivered --> accepted : 検収
  accepted --> paid : 支払い
  proposed --> cancelled
  agreed --> cancelled
  in_progress --> cancelled
  delivered --> cancelled
  paid --> [*]
  cancelled --> [*]
```

- `proposed` 打診中 / `agreed` 合意 / `in_progress` 制作中 / `delivered` 納品済 / `accepted` 検収済 / `paid` 支払済 / `cancelled` キャンセル
- 遷移の条件
  - `delivered` にするとき、納品日を入れる(初期値は今日)
  - `accepted` にするとき、検収日を入れる(初期値は今日)
  - `paid` にするとき、金額と支払日が入っていなければ断る
  - `cancelled` にするとき、理由を入れる。検収済み以降はキャンセルできない(支払いの扱いが残るため)
- 誤操作を直すために、1つ前のステータスへ戻せる(操作ログに残す)。`cancelled` からは、キャンセルする前のステータス(`cancelled_from`)に戻す
- 納期をタスク一覧とマトリクスに出すのは、`agreed` と `in_progress` のあいだだけ。タスク一覧では、ステータスの絞り込みが「完了以外」か「すべて」のときに並べ、担当者で絞り込むときは窓口のメンバーを担当者とみなす

### 7.3 作品

- `planning` 企画中 → `production` 制作中 → `submitted` 入稿済 → `released` 頒布済
- どの段階からも `cancelled` 中止にでき、中止から `planning` に戻せる
- 1つ前に戻すことはできる。飛ばして進めることもできる(企画中のまま入稿済にするなど、記録が遅れた場合のため)
- 「入稿済」「頒布済」「中止」の作品はダッシュボードの「進行中の作品」に出さない

### 7.4 アクションアイテム

- `open` ⇄ `done`、`open` → `cancelled`、`cancelled` → `open`
- タスクに変換したあとは、アクションアイテムのステータスを直接変えられない(タスクの側で変える)

## 8. 締切の逆算

`src/domain/schedule.ts` の純粋関数で求める。工程ごとの提案日は `suggestStepDates`、作品タスクの提案日は `suggestReleaseTaskDate`、「締切の見直し」画面の行は `planSchedule` が返す。

### 8.1 基準日

作品の入稿締切を基準日にする。入稿締切がない作品では、締切日を決めた工程とそれより前の工程(8.2)にだけ提案する。

### 8.2 楽曲 × 工程のタスク

工程を並び順で 1, 2, …, n とし、工程 k の日数を d(k)、作品の余裕日数を b とする。

```
提案(n)   = 基準日 − b
提案(k)   = 提案(k+1) − d(k+1)    (k = n−1, …, 1)
着手目安(k) = 提案(k) − d(k)         (表示だけ。保存しない)
```

- 工程 k に締切日 D(k) を入れたときは、提案(k) = D(k) にする。工程 k より前の工程は、D(k) から同じ式で逆算する
- 日数が空欄の工程 j があると、提案(j−1) が求まらないので、工程 j より前の工程には提案しない。工程 j 自身と、それより後の工程には提案する。ただし、工程 j より前に締切日を入れた工程があれば、その工程から逆算をやり直す
- 締切日は作品ごとの値なので、前の作品から工程をコピーしても、締切日はコピーしない
- 日数と余裕の初期値は持たない(余裕の既定は0日)

例: 入稿締切が 2027-04-20、余裕が3日で、日数を次のように入れた作品。日数は説明用に置いた仮の値

| 工程 | 日数 | 提案される締切 |
| --- | --- | --- |
| 作曲・編曲 | 21 | 2027-03-17 |
| 録音 | 14 | 2027-03-31 |
| ミックス | 10 | 2027-04-10 |
| マスタリング | 7 | 2027-04-17 |

- 同じ作品の楽曲は、すべて同じ提案日になる(楽曲ごとにずらす機能は v1 では持たない)
- 土日・祝日は考えない

### 8.3 作品タスクと楽曲タスク

`days_before_deadline` が入っていれば、`提案 = 基準日 − days_before_deadline`。入っていなければ提案しない。

作品を作るときや作品タスク・楽曲タスクを追加するときに締切日を入れたら、その日を締切にして手で決めた締切(`due_date_manual = 1`)として扱う。日数より優先する。

### 8.4 適用のルール

- タスクを作ったときは、提案日を締切に入れる(`due_date_manual = 0`)
- 利用者が締切を手で変えたら `due_date_manual = 1` にする。以後、逆算で上書きしない。「自動に戻す」で 0 に戻し、その場で提案日を入れる
- 入稿締切、余裕日数、工程の日数・締切日・並び順を変えたら、「締切の見直し」画面(`/releases/:id/schedule`)を出す
  - `due_date_manual = 0` で未完了のタスクについて、今の締切と新しい提案日を並べて出す。適用するものを選んで「適用する」で更新する
  - 手で決めたタスクと完了したタスクは一覧に出すが、変更しない
- 提案日が今日より前になるタスクには「提案日がすでに過ぎています」と出す。それでも提案日をそのまま入れる(締切を今日にずらすことはしない)

### 8.5 テストすること

- 入稿締切あり / なし
- 日数が空欄の工程があるとき、それより前の工程だけ提案しないこと
- 締切日を決めた工程はその日になり、その前の工程はその日から逆算されること
- 工程の追加・削除・並べ替えのあとの再計算
- 手で決めた締切が上書きされないこと、「自動に戻す」で提案日に戻ること
- 完了したタスクが変更されないこと
- 月末・年末をまたぐ日付の計算、うるう年(2028-02-29)

## 9. 画面一覧

スマホでは、上部に作品の切り替えと通知、下部にタブバー(ホーム / タスク / 作品 / 決定事項 / その他)を置く。PC ではサイドバー。

| パス | 画面 | 主な要素 | 権限 |
| --- | --- | --- | --- |
| `/` | ダッシュボード | 3.1 のとおり。未ログインならログインボタンだけ | ログイン |
| `/notifications` | お知らせ | 未読・既読の一覧、すべて既読にする | ログイン |
| `/me` | 自分の設定 | 活動名、ログアウト | ログイン |
| `/releases` | 作品一覧 | ステータス別の一覧、イベント日、完了率 | ログイン |
| `/releases/new` | 作品の作成 | 基本情報、工程と日数(前の作品からコピーできる)、作品タスク | ログイン |
| `/releases/:id` | 作品の詳細 | 基本情報、楽曲 × 工程のマトリクス(セルに Drive の最新のファイル)、Drive のファイル、作品タスク、外注の納期、関連する決定事項 | ログイン |
| `/releases/:id/edit` | 作品の編集 | 基本情報、ステータス、削除 | ログイン |
| `/releases/:id/steps` | 工程の編集 | 工程の追加・削除・並べ替え、日数 | ログイン |
| `/releases/:id/schedule` | 締切の見直し | 今の締切と提案日の比較、適用するタスクの選択 | ログイン |
| `/songs/:id` | 楽曲の詳細 | 曲名、原曲、担当者、工程ごとのタスク、Drive のファイル、楽曲タスク、外注依頼 | ログイン |
| `/tasks` | タスク一覧 | 担当者・作品・ステータス・期限で絞り込み。外注の納期を含む | ログイン |
| `/tasks/:id` | タスクの詳細 | 担当者、締切(自動 / 手動)、ステータスの変更、メモ、履歴 | ログイン |
| `/vendors` | 取引先一覧 | 名前、役割で絞り込み | ログイン |
| `/vendors/:id` | 取引先の詳細 | 連絡手段、リンク、メモ、依頼の履歴、担当した楽曲 | ログイン |
| `/commissions` | 外注依頼の一覧 | ステータス、作品、取引先で絞り込み。金額と支払予定日の列 | ログイン |
| `/commissions/:id` | 外注依頼の詳細 | 依頼内容、権利条件、ステータスの変更、支払い、履歴 | ログイン |
| `/meetings` | 会議一覧 | 日付、題名、決定事項の数 | ログイン |
| `/meetings/:id` | 会議の詳細 | 参加者、議題、議事録の本文、この会議の決定事項とアクションアイテム | ログイン |
| `/decisions` | 決定事項の検索 | キーワード、タグ、作品、期間、履歴を含めるか | ログイン |
| `/decisions/:id` | 決定事項の詳細 | 内容、変更・撤回の履歴、「変更する」「撤回する」 | ログイン |
| `/action-items` | アクションアイテム | 担当者・ステータスで絞り込み | ログイン |
| `/action-items/:id` | アクションアイテムの詳細 | 編集、ステータスの変更、「タスクにする」、削除 | ログイン |
| `/admin/members` | メンバー管理 | 役割の変更、利用の停止・再開 | 管理者 |
| `/admin/members/import` | メンバーの取り込み | Discord のサーバーのメンバー、取り込む人の選択、サーバーにいない人 | 管理者 |
| `/admin/tools` | ツール一覧の設定 | 追加、並べ替え、削除 | 管理者 |
| `/admin/audit` | 操作ログ | 対象・人・期間で絞り込み | 管理者 |
| `/admin/trash` | 削除したデータ | 種類別の一覧、復元 | 管理者 |

作成・編集の画面(`/xxx/new`、`/xxx/:id/edit`)は、表に載せたもの以外も同じ形で用意する。

## 10. API 一覧

画面はサーバーレンダリングで、操作はフォームの POST とリダイレクトで行う。下の表はすべての HTTP ルート。

- 「ログイン」はログインしたメンバー全員、「管理者」は管理者だけ
- POST はすべて CSRF トークンと `Origin` を確かめ、成功したら詳細画面か一覧へリダイレクトする
- 削除は論理削除。HTML フォームは DELETE を送れないので、`POST .../delete` にする

### 認証

| メソッド | パス | 権限 | 内容 |
| --- | --- | --- | --- |
| GET | `/auth/login` | 誰でも | PhosSSO へ送る(`?next=` で戻り先) |
| GET | `/auth/callback` | 誰でも | PhosSSO からの戻り |
| POST | `/auth/logout` | ログイン | セッションを消して PhosSSO のログアウトへ送る |
| GET | `/dev/login` | `AUTH_MODE=dev` のときだけ | 開発用ログイン |

### ダッシュボード・通知・自分

| メソッド | パス | 権限 |
| --- | --- | --- |
| GET | `/` | ログイン |
| GET | `/notifications` | ログイン |
| POST | `/notifications/:id/read` | ログイン(自分の通知だけ) |
| POST | `/notifications/read-all` | ログイン(`next` があればその画面に戻る) |
| GET / POST | `/me` | ログイン |

### 制作進行

| メソッド | パス | 権限 | 内容 |
| --- | --- | --- | --- |
| GET | `/releases` | ログイン | |
| GET / POST | `/releases/new` | ログイン | 作成 |
| GET | `/releases/:id` | ログイン | |
| GET / POST | `/releases/:id/edit` | ログイン | 更新 |
| POST | `/releases/:id/status` | ログイン | ステータスの変更 |
| POST | `/releases/:id/delete` | ログイン | |
| GET / POST | `/releases/:id/steps` | ログイン | 工程の追加・削除・並べ替え |
| GET / POST | `/releases/:id/schedule` | ログイン | 締切の提案の表示と適用 |
| POST | `/releases/:id/songs` | ログイン | 楽曲の追加 |
| POST | `/releases/:id/tasks` | ログイン | 作品タスクの追加。`song_id` を付けると楽曲タスク |
| POST | `/releases/:id/drive` | ログイン | Drive のフォルダの設定。空なら外す |
| POST | `/releases/:id/drive/sync` | ログイン | Drive から読み込む |
| GET | `/songs/:id` | ログイン | |
| GET / POST | `/songs/:id/edit` | ログイン | 曲名、原曲、担当者 |
| POST | `/songs/:id/delete` | ログイン | |
| POST | `/songs/:id/tasks` | ログイン | 楽曲タスクの追加 |
| GET | `/tasks` | ログイン | |
| GET | `/tasks/:id` | ログイン | |
| POST | `/tasks/:id` | ログイン | 担当者、締切、メモの更新 |
| POST | `/tasks/:id/status` | ログイン | ステータスの変更 |
| POST | `/tasks/:id/auto-due` | ログイン | 締切を自動に戻す |
| POST | `/tasks/:id/delete` | ログイン | 作品タスクと楽曲タスクだけ。楽曲 × 工程のタスクは工程か楽曲を消す |

### 外注・ゲスト

| メソッド | パス | 権限 | 内容 |
| --- | --- | --- | --- |
| GET | `/vendors` | ログイン | |
| GET / POST | `/vendors/new` | ログイン | |
| GET | `/vendors/:id` | ログイン | |
| GET / POST | `/vendors/:id/edit` | ログイン | |
| POST | `/vendors/:id/delete` | ログイン | |
| GET | `/commissions` | ログイン | |
| GET / POST | `/commissions/new` | ログイン | |
| GET | `/commissions/:id` | ログイン | |
| GET / POST | `/commissions/:id/edit` | ログイン | 支払いの項目以外 |
| POST | `/commissions/:id/status` | ログイン | ステータスの変更 |
| POST | `/commissions/:id/payment` | ログイン | 金額、支払予定日、支払日 |
| POST | `/commissions/:id/delete` | ログイン | |

### 議事録・決定事項

| メソッド | パス | 権限 | 内容 |
| --- | --- | --- | --- |
| GET | `/meetings` | ログイン | |
| GET / POST | `/meetings/new` | ログイン | |
| GET | `/meetings/:id` | ログイン | |
| GET / POST | `/meetings/:id/edit` | ログイン | |
| POST | `/meetings/:id/delete` | ログイン | |
| GET | `/decisions` | ログイン | 検索(`q`、`tag`、`release`、`from`、`to`、`history`) |
| GET / POST | `/decisions/new` | ログイン | `?meeting=` で会議に紐づける |
| GET | `/decisions/:id` | ログイン | |
| GET / POST | `/decisions/:id/edit` | ログイン | タグ・関連作品・補足の修正(内容と決定日は変更・撤回で直す) |
| GET / POST | `/decisions/:id/supersede` | ログイン | 変更・撤回(`?kind=change` / `revoke`) |
| POST | `/decisions/:id/delete` | ログイン | 誤登録の取り消し |
| GET | `/action-items` | ログイン | 絞り込み(`who=me` / `all`、`status`) |
| GET | `/action-items/:id` | ログイン | 詳細と編集 |
| POST | `/action-items` | ログイン | 作成 |
| POST | `/action-items/:id` | ログイン | 更新 |
| POST | `/action-items/:id/status` | ログイン | |
| POST | `/action-items/:id/to-task` | ログイン | タスクに変換 |
| POST | `/action-items/:id/delete` | ログイン | |

### 管理

| メソッド | パス | 権限 |
| --- | --- | --- |
| GET | `/admin/members` | 管理者 |
| POST | `/admin/members/:id/role` | 管理者 |
| POST | `/admin/members/:id/disable`、`/enable` | 管理者 |
| GET / POST | `/admin/members/import` | 管理者 |
| GET / POST | `/admin/tools`、`/admin/tools/:id`、`/admin/tools/:id/delete` | 管理者 |
| GET | `/admin/audit` | 管理者 |
| GET | `/admin/trash` | 管理者 |
| POST | `/admin/trash/:type/:id/restore` | 管理者 |

### 将来の外部連携(v1 では作らない)

Phos会計との連携や Discord への通知を足すときは、`/api/v1/...` に JSON の API を別に設け、PhosSSO のアクセストークンかサービス間の鍵で認証する。画面のルートを JSON 用に流用しない。

## 11. 画面デザインの方針

見た目は Material 3 Expressive に合わせる。詳しい値は、m3-expressive スキル(https://github.com/abhixv/google-m3-expressive-design-skill)の資料から取って `docs/ui.md` に書く。方向性は次のとおり。

- 明るい地にする。表や議事録を長く読むため、また明るい場所でもスマホで読みやすくするため
- 色は、以前のアクセント `#0e7490` を元色にしたカラーロールで決める。グラデーション、光彩、絵文字は使わない
- ロゴは Phos'Prism のマークと「PhosHUB」の文字。ほかの Phos シリーズと同じ作り方にする
- 見せ場は作品の「楽曲 × 工程」マトリクスとホームの見出しの2か所にする

## 12. 実装フェーズ

各フェーズで、マイグレーション、シードデータ(架空の値)、主要ロジックのテストを書く。フェーズの終わりに動作確認の方法を伝え、次に進んでよいかを確認する。

### フェーズ0: 土台(フェーズ1の最初に行う)

- `package.json`、`tsconfig.json`、`wrangler.jsonc`、`.dev.vars.example`、`test/helpers/fake-d1.ts`
- 共通の枠(レイアウト、ナビ、スマホのタブバー)、`docs/ui.md`、セキュリティヘッダー
- D1 `phoshub` の作成、カスタムドメイン `hub.phosprism.com` の設定、PhosSSO へのクライアント登録の依頼(管理者に `redirect_uri` の `https://hub.phosprism.com/auth/callback` を伝える)

### フェーズ1: 認証、メンバー管理、制作進行管理

- PhosSSO ログイン、セッション、開発用ログイン、利用の停止
- メンバー管理、ツール一覧の設定(表示はフェーズ4のダッシュボード)
- 作品、工程、楽曲(原曲・担当者)、タスク、マトリクス、タスク一覧、締切の逆算と見直し
- 操作ログと論理削除の共通処理(`audit.ts`)、削除したデータの一覧と復元(`/admin/trash`。作品、楽曲、工程、作品タスク、ツール)
- テスト: 締切の逆算(8.5)、タスクと作品のステータス遷移、権限(管理者のみの操作、停止した人、最後の管理者)、日本時間の日付、操作ログが同じ batch で書かれること

### フェーズ2: 外注・ゲスト管理

- 取引先台帳、外注依頼、支払い、楽曲の担当者に取引先を選べるようにする
- 外注の納期をタスク一覧とマトリクスに出す
- 削除したデータの一覧と復元に、取引先と外注依頼を加える
- 外注依頼の通知(窓口の割り当て、納品済)は、通知の仕組みを作るフェーズ4で加える
- テスト: 外注依頼のステータス遷移と条件(7.2)、メンバーも支払いの項目を変えて「支払済」にできること

### フェーズ3: 議事録・決定事項ログ

- 会議と議事録(Markdown)、決定事項(変更・撤回の履歴)、検索、アクションアイテムとタスクへの変換
- テスト: 決定事項の状態の求め方、置き換えが1件に限られること、置き換えた側を消したときの扱い、検索の条件、アクションアイテムの変換

### フェーズ4: ダッシュボード

- ダッシュボードの各欄、ツール一覧、通知(画面表示、cron による締切の通知)、削除したデータの復元画面
- テスト: 「期限切れ」「7日以内」の判定、通知の二重作成の防止、ダッシュボードの集計

## 13. 未決事項・質問

人間に確認すること。決まったら本文に反映してここから消す。

いまは未決の事項はない。

### 決まったこと(2026-12-04)

- メンバーも外注の金額・支払い情報を見られ、編集して「支払済」にもできる。当初は編集と「支払済」への変更を管理者だけとしていたが、2026-12-04 に変えた
- 管理者だけの操作は、メンバー管理、ツール一覧の設定、操作ログの閲覧、削除したデータの一覧と復元に限る。外注依頼のステータスを1つ前に戻す操作は、2026-12-04 にメンバーもできるようにした
- デプロイは push のあとに `wrangler deploy` で行う
- ドメインは `hub.phosprism.com`
- PhosSSO でログインできた人は、自動でメンバーとして登録する
- 初期の管理者は1人決まっている。Discord ID はリポジトリに書かず、`ADMIN_DISCORD_IDS` の secret に登録する
- 標準工程と工程の日数は決まっていない。工程と日数は作品ごとに入れる(3.2、8 章)
- 作品タスクの雛形はない。作品ごとに自由に足す
- 外注の金額は税込の総額1つで持つ。源泉徴収や内訳は持たず、必要ならメモに書く
- GitHub のリポジトリは public のままでよい
- 画面は明るい地にする。見た目は Material 3 Expressive に合わせる(当初は unslop スキルで決めたが、2026-12-07 に切り替えた)
