# LINE家計簿ボット

LINEに「ランチ 800」と送るか、レシートの写真を送るだけで記録できる家計簿ボットです。グラフ・履歴・設定はLINEの中で開くLIFF画面で見ます。Claude などの AI アプリにつなぐと、記録をもとにお金の相談ができます。

家計簿を付けたいのに続かない人のために作っています。いちばんの目標は記入の手間を0にすることです。

Cloudflare Workers + D1 + TypeScript で動きます。レシートの読み取りには Gemini API の無料枠を使います。

<p>
  <img src="docs/images/talk.png" width="360" alt="トーク：「カフェ 360円」と送ると「記録しました ✓」と返り、「今月」と送ると月の収支が返る">
</p>

<p>
  <img src="docs/images/home.png" width="240" alt="ホーム：この月の支出・収入・予算の残りと、日ごとの支出のグラフ">
  <img src="docs/images/trend.png" width="240" alt="推移：この半年の支出と収入のグラフと、月ごとの比較">
  <img src="docs/images/shift.png" width="240" alt="シフト収入：この月の入金予定と、バイト先ごとの働いた分">
</p>

LIFF 画面の数字は手元で見るためのプレビュー（`node scripts/preview.mjs`）の架空のデータです。

## 特徴

- アプリを開かずに、LINEのトークに送るだけで記録できます。何行かまとめて送ることも、レシートを撮って送ることもできます。
- 給料・仕送り・固定費は決まった日の朝に自動で記録されます。
- 外の AI アプリ（Claude・Gemini・Muse）から、「今月コンビニでいくら使った？」と聞いたり、記録を足したりできます。AI が加えた変更は、1回の依頼ごとに元に戻せます。
- 予算の8割・9割・10割を超えたとき、記録していない日の夜、給料日、月末に LINE で知らせます。

## できること

| 機能             | 内容                                                                                                                                                                                                                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| テキスト入力     | 「ランチ 800」「スーパー 2,480」「800 ランチ」「食費 800」「趣味 ガンプラ 3000」                                                                                                                                                                                                                                |
| 収入             | 「+給料 50000」「収入 バイト 30000」「バイト代 42000」                                                                                                                                                                                                                                                          |
| 日付指定         | 「昨日 ランチ 800」「おととい …」「11/20 本 1200」                                                                                                                                                                                                                                                              |
| まとめて記録     | 改行して1行に1件ずつ送ると、まとめて記録（日付だけの行は次の行からの日付）                                                                                                                                                                                                                                      |
| レシート読取     | 写真を送るとAIが店名・合計・日付・カテゴリを判定して記録                                                                                                                                                                                                                                                        |
| 記録の返信       | カテゴリの予算の残りを添える。予算の8割・9割・10割を超えたら、別の吹き出しで知らせる                                                                                                                                                                                                                            |
| ボタン           | どの返信にも、クイックリプライの左端に「グラフ」「レシート撮影」を付ける。記録のあとは「取り消す」「カテゴリ変更」も出す                                                                                                                                                                                        |
| コマンド         | 今月 / 先月 / 予算 50000 / 予算 食費 30000 / 予算 / 取り消し / カテゴリ / グラフ / 収入 / 通知オン / 通知オフ / ヘルプ                                                                                                                                                                                          |
| カテゴリ         | 親と子の2段。キーワードで自動判定。「貯金・投資」の印を付けたカテゴリは支出に数えず、別に出す                                                                                                                                                                                                                   |
| 支払い方法       | 支出に払った口座（カード・PayPay・預金）を付ける。いつもの支払い方法は資産の画面で選ぶ。「ランチ 800 ペイペイ」のように行の頭か終わりに口座の名前か呼び名を書くと、その口座になる。メモや店名に口座の「店の言葉」があれば、その口座になる。呼び名と店の言葉、カードの締め日・支払日は、資産の画面の口座で入れる |
| 予算             | 月の予算と、親カテゴリごとの予算                                                                                                                                                                                                                                                                                |
| 固定費・サブスク | 登録、記録からの候補探し。「自動で記録する」にしたものは、払う日の朝に記録する                                                                                                                                                                                                                                  |
| 目標             | 金額・期限・今の額。期限までの毎月の額と、今のペースで届く月を出す                                                                                                                                                                                                                                              |
| 資産             | 口座（預金・NISA・iDeCo・証券・暗号資産・借金など）ごとの月の残高、純資産・分け方・推移。月末に残高の入力を知らせる                                                                                                                                                                                             |
| シフト収入       | Google カレンダーのシフトから、給料日ごとの入金予定・月の勤務・年間の支給額を計算。給料日・仕送りの日の朝に記録する（LIFF の `/app/shift`）                                                                                                                                                                     |
| 記録忘れ通知     | オンにすると、その日まだ記録していない夜9時に LINE で知らせる（最初はオフ）                                                                                                                                                                                                                                     |
| LIFF画面         | 月の収支・予算残り、日別・カテゴリ別のグラフ、6か月推移、月比較、履歴の追加・編集・削除、予算・カテゴリ・固定費・目標・資産の設定、AI による変更の取り消し、CSV書き出し                                                                                                                                         |
| AI（MCP）        | 下の「外の AI から使う」                                                                                                                                                                                                                                                                                        |

カテゴリの自動判定はカテゴリごとの「キーワード」で行います（例：食費 ← ランチ, コンビニ, スタバ…）。設定画面から自由に編集できます。

カテゴリは親と子の2段に分けられます（例：日用品 › 服・雑貨）。設定画面でカテゴリを追加するときに親を選ぶか、編集で親を変えます。トークでは「服 3000」「日用品 服 3000」のどちらでも子に記録でき、集計は親でまとめて子の内訳を出します。

使えるのは個別のトークだけです。グループに入れても記録しません。

## セットアップ

### 1. LINE側の準備

Messaging APIチャネルは、LINE Developers コンソールからは直接作れません（2024年9月から）。LINE公式アカウントを作ってから、Messaging APIを有効にします。

1. **LINE公式アカウント**を作る
   - [LINE Business ID](https://account.line.biz/signup) に登録し、[作成フォーム](https://entry.line.biz/form/entry/unverified)からアカウントを作る
2. [LINE Official Account Manager](https://manager.line.biz/) で **Messaging APIを有効にする**（設定 → Messaging API）
   - プロバイダーを選ぶ（新しく作ってよい）。**あとから変えられない**。次のLINEログインチャネルも同じプロバイダーに作る
   - 応答設定で「応答メッセージ」と「あいさつメッセージ」をオフにする（ボットの返信と二重になるため）
3. [LINE Developers コンソール](https://developers.line.biz/console/)で、そのプロバイダーの Messaging APIチャネルを開く
   - 「チャネル基本設定」のチャネルシークレットと、「Messaging API設定」のチャネルアクセストークン（長期・発行する）を控える
4. 同じプロバイダーに **LINEログインチャネル**を作る
   - 「チャネル基本設定」のチャネルIDを控える
   - LIFFタブでLIFFアプリを追加：サイズ `Full`、エンドポイントURL `https://<デプロイ先>.workers.dev/app`（デプロイ前は仮のURLでよい）、Scope `openid` と `profile`
   - 「LIFF ID」を控える
   - ※ プロバイダーが違うと同じ人でもuserIdが変わり、トークで記録したものがLIFF画面に出ません

### 2. レシート読み取りのAPIキー

[Google AI Studio](https://aistudio.google.com/) で Gemini API のキーを作る（無料枠）。無料枠では送った画像が Google の製品改善に使われることがあります（`docs/adr/0002-receipt-gemini.md`）。

### 3. Cloudflare側

```bash
npm install
npx wrangler login
npx wrangler d1 create kakeibo          # 出てきた database_id を wrangler.toml に貼る
npm run db:init                         # テーブル作成

npx wrangler secret put LINE_CHANNEL_SECRET
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
npx wrangler secret put GEMINI_API_KEY
```

`wrangler.toml` の `LIFF_ID` と `LOGIN_CHANNEL_ID` を書き換えてから、デプロイします。

```bash
npm run deploy
```

### 既存のDBを新しい版に合わせる

前の版から使っている DB には、`migrations/` の SQL を番号順に1回ずつ流してからデプロイします（流し済みのものは飛ばす）。新しく `npm run db:init` で作った DB には要りません。

```powershell
npx wrangler d1 execute kakeibo --remote --file=migrations/0001_shift_income.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0002_shift_one_calendar.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0003_payday_record.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0004_remind.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0005_subcategory.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0006_edit_count.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0007_feedback.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0008_changes.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0009_fixed_costs.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0010_fixed_auto_record.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0011_goals.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0012_assets.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0013_goal_accounts.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0014_balance_remind.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0015_saving.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0016_category_budgets.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0017_card_account.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0018_default_payment.sql
npx wrangler d1 execute kakeibo --remote --file=migrations/0019_payment_words.sql
npm run deploy
```

### 4. 接続

- Messaging APIチャネルの「Messaging API設定」で Webhook URL に `https://<デプロイ先>.workers.dev/webhook` を設定して「検証」し、「Webhookの利用」をオン
- LIFFのエンドポイントURLをデプロイ先に合わせる

## シフト収入

バイトのシフトをひとつの Google カレンダーに入れておくと、時給・深夜手当・休憩・締め日・給料日から収入を計算します。家計簿の「設定」→「シフト収入を開く」、または `https://liff.line.me/<LIFF ID>/shift` で開きます。

- 予定のタイトルにバイト先の名前を書きます（例：「珈琲館 早番」）。名前以外の言葉で分けたいときは、バイト先の設定の「タイトルに含まれる言葉」に足します。どのバイト先にも当てはまらない予定は数えません
- 予定の説明欄に「休憩60」「休憩:30」と書くと、その回だけ休憩の分数を変えられます
- 終日の予定は数えません。祝日は [holidays-jp](https://holidays-jp.github.io/) から取ります
- トークで「収入」と送ると、今月の入金予定を返します
- 給料日の朝8時に「今日は◯◯の給料日です。見込み ◯円」と届きます。LINE の無料プランはこちらから送れる通数に月の上限（200通）があり、この通知もそれに数えます
- 給料日・仕送りの日の朝に、見込み額を家計簿に収入（給与・仕送り）として記録します。実際の金額と違うときは、通知の「金額を直す」を押してから数字だけ送るか、家計簿の履歴で直します。記録しないようにするには、シフト収入の設定でオフにします

### 使い始めるとき（1回だけ）

カレンダーの非公開URLは暗号化して保存します。その鍵を作って登録し、既存のDBにテーブルを足します。

```powershell
# 鍵を作る（表示された文字列を次のコマンドで貼る。ほかの人に見せない・どこにも保存しない）
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
npx wrangler secret put ICAL_ENCRYPTION_KEY
npm run deploy
```

既存のDBには先に「既存のDBを新しい版に合わせる」の SQL を流しておきます。

鍵を作り直すと、登録済みのカレンダーURLが読めなくなります。そのときは設定画面でURLを貼り直してください。

### カレンダーのURL

パソコンの Google カレンダーで「設定」→ 左の一覧でシフトを入れたカレンダー →「カレンダーの統合」にある「iCal 形式の非公開アドレス」を、シフト収入の設定画面の「シフトのカレンダー」に貼ります。このURLを知っている人は誰でも予定を読めるので、ほかの人に見せたりコミットしたりしないでください。漏れたときは、同じ画面の「リセット」でURLを変えられます。

## 外の AI から使う（MCP）

Claude などの AI アプリに家計簿をつなぐと、チャットで「今月コンビニでいくら使った？」「先月と比べて何が増えた？」「このペースだと月末いくら？」のように聞けます。「昨日の飲み会4000円とタクシー1800円つけて」のように記録や修正もできます。ボットとは別の Worker（`mcp/`、名前は `kakeibot-mcp`）で動きます（Issue #10）。

### 使い始めるとき（1回だけ）

1. KV を作り、出てきた `id` を `mcp/wrangler.toml` の `OAUTH_KV` に貼る
   ```powershell
   npx wrangler kv namespace create OAUTH_KV
   ```
2. LINE ログインチャネルの「LINEログイン設定」→「コールバックURL」に、改行して `https://kakeibot-mcp.<サブドメイン>.workers.dev/callback` を足す（LIFF の設定はそのまま）
3. `mcp/wrangler.toml` の `PUBLIC_URL` を、この Worker の URL にする
4. シークレットを登録してデプロイする
   ```powershell
   npx wrangler secret put LOGIN_CHANNEL_SECRET -c mcp/wrangler.toml   # LINE ログインチャネルの「チャネルシークレット」
   npx wrangler secret put ICAL_ENCRYPTION_KEY -c mcp/wrangler.toml    # ボットと同じ値
   npx wrangler secret put OWNER_LINE_USER_ID -c mcp/wrangler.toml     # 自分の LINE userId（LINE Developers の LINE ログインチャネル →「チャネル基本設定」→「あなたのユーザーID」）。ほかの人も許すときは、自分を先頭にしてカンマで区切る
   npx wrangler secret put EXTRA_REDIRECT_URIS -c mcp/wrangler.toml    # Gemini でつなぐなら、自分の Gemini の戻り先（下の「AI アプリに登録する」）
   npm run deploy:mcp
   ```

AI とつなげるのは、`OWNER_LINE_USER_ID` に入れた LINE アカウントだけです。それぞれ自分の家計簿だけを読み書きします。ほかの人がログインしても断ります（ADR 0028）。ほかの人の userId は、その人がボットを友だち追加したあと、D1 の `users` テーブルで調べます。LINE ログインチャネルが「開発中」の場合は、公開するか、その人を Tester に足します。ログインのあとに戻ってよい先も、URL 全体で決めています。Claude と Muse の戻り先は `mcp/access.ts` に書いてあり、Gemini の戻り先は Google アカウントごとに違うので、シークレット `EXTRA_REDIRECT_URIS` に入れます。ここに入れた戻り先は、`OWNER_LINE_USER_ID` の先頭の人だけが使えます。ほかの人は Claude か Muse でつなぎます。ほかの AI アプリをつなぐときは、その戻り先を足します（ADR 0016）。許可の画面の「書き込み」は、初めはオフです。

### AI アプリに登録する

- Claude：「設定」→「コネクタ」→「カスタムコネクタを追加」に `https://kakeibot-mcp.<サブドメイン>.workers.dev/mcp` を入れる。つなぐと許可の画面と LINE ログインが出る
- Gemini・Muse：設定のカスタムアプリ・コネクタの追加に、同じ URL を入れる（地域やアカウントによっては、その項目がないことがある）
- Gemini の戻り先は `https://oauth-redirect.googleusercontent.com/r/...` の形で、アカウントごとに違う。はじめてつなぐときは許可の画面が出ずに断られる。`npx wrangler tail -c mcp/wrangler.toml` を動かしたままつなぎ直すと、ログに `redirect not allowed https://oauth-redirect.googleusercontent.com/r/...` と出るので、その URL をそのまま `EXTRA_REDIRECT_URIS` に入れる（リクエストの URL に入っている `redirect_uri=` の値はエンコードされているので使わない）
- つながらなくなったら、AI アプリでコネクタ（カスタムアプリ）を削除して、追加し直す。Gemini は接続の解除だけだと古い登録を使い回して、許可のあとに止まることがある

### できること

| ツール                    | 内容                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_categories`         | カテゴリの一覧（親子つき）                                                                                                                                                         |
| `search_entries`          | 期間・カテゴリ・言葉・金額で記録を探す（件数と合計つき）                                                                                                                           |
| `get_summary`             | 月の収支とカテゴリ別の支出・割合                                                                                                                                                   |
| `compare_months`          | 2つの月のカテゴリ別の差                                                                                                                                                            |
| `get_budget_status`       | 予算に対するペースと、月末の見込み                                                                                                                                                 |
| `get_shift_income`        | シフト収入の入金予定・年間の給与・バイト先の設定                                                                                                                                   |
| `add_entries`             | 記録をまとめて追加（30件まで）。書き込みの許可が要る                                                                                                                               |
| `update_entry`            | 記録の日付・カテゴリ・金額・メモを直す。書き込みの許可が要る                                                                                                                       |
| `delete_entry`            | 記録を消す（AI アプリが消す前に確かめる）。書き込みの許可が要る                                                                                                                    |
| `get_usage_insights`      | 使い方の分析（記録の付け方・「その他」・よく直す記録・記録のない日）。アプリの直しどころを考える                                                                                   |
| `send_feedback`           | アプリへの要望を、開発者に届くよう非公開で残す                                                                                                                                     |
| `set_budget`              | 月の予算を変える。書き込みの許可が要る                                                                                                                                             |
| `list_fixed_costs`        | 固定費・サブスクの一覧と、毎月かかる額の合計                                                                                                                                       |
| `find_recurring_payments` | 記録から、毎月のように出ている支払い（固定費の候補）を探す                                                                                                                         |
| `save_fixed_cost`         | 固定費・サブスクを登録・変更する。「自動で記録する」にしたものは、払う日の朝に家計簿へ記録される（手では記録しない）。書き込みの許可が要る                                         |
| `delete_fixed_cost`       | 固定費を消す。書き込みの許可が要る                                                                                                                                                 |
| `list_goals`              | 貯金の目標と見通し（期限までの毎月の額、今のペースで届く月）                                                                                                                       |
| `save_goal`               | 目標を登録・変更する（今貯まっている額の更新にも使う。口座をつなぐと、その残高の合計を使う）。書き込みの許可が要る                                                                 |
| `delete_goal`             | 目標を消す。書き込みの許可が要る                                                                                                                                                   |
| `get_assets`              | 口座ごとの残高、資産・借金・純資産、資産の分け方、月ごとの推移（積み立てた分と値動き）                                                                                             |
| `save_account`            | 口座（預金・NISA・iDeCo・証券・暗号資産・借金など）を登録・変更する。書き込みの許可が要る                                                                                          |
| `record_balances`         | 口座ごとの月の残高と、投資の口座で入れた額を入れる。書き込みの許可が要る                                                                                                           |
| `get_financial_overview`  | お金の相談のまとめ：収入・支出・余りの平均、カテゴリ別、固定費、予算、生活費の何か月分を預金で持っているか、目標、資産。数字がずれていそうなところ（収入の記録がない月など）も返す |
| `list_changes`            | AI が加えた変更の履歴（1回の依頼ごと）                                                                                                                                             |
| `undo_changes`            | AI が加えた変更を、1回の依頼ごとに元に戻す。その後に自分で直した記録は戻さない。書き込みの許可が要る                                                                               |

つなぐときの許可の画面で「家計簿に記録する・直す・消す、予算・固定費・目標・口座と残高を変える」を外すと、見るだけになります。カテゴリとシフト収入の設定は、AI からは変えられません。AI が加えた変更は、家計簿の画面の「設定」→「AI による変更」からも元に戻せます。

### 届いた要望を見る（持ち主）

要望は D1 の `feedback` にたまります（リポジトリが公開なので、Issue には直接作りません）。読んで Issue にするかを決めたら、`done` にします。

```powershell
npx wrangler d1 execute kakeibo --remote --command "SELECT id, body, created_at FROM feedback WHERE status = 'new' ORDER BY id"
npx wrangler d1 execute kakeibo --remote --command "UPDATE feedback SET status = 'done' WHERE id = 1"
```

## ローカル開発

```bash
cp .dev.vars.example .dev.vars   # 中身を埋める
npm run db:init:local
npm run dev
node scripts/preview.mjs          # LIFF画面を架空のデータで開く（http://localhost:8790/app）
npm test                          # テスト（vitest）
npm run check                     # 整形・lint・knip・型・テスト・2つの Worker のバンドル。PR の前に通す
npm run dev:mcp                   # MCP サーバー（http://localhost:8791）。mcp/.dev.vars に LOGIN_CHANNEL_SECRET・OWNER_LINE_USER_ID などを書く
RECEIPT_IMAGE=./receipt.jpg npm run try:receipt   # 本物のGemini APIでレシート画像を読む（.dev.vars の GEMINI_API_KEY を使う）
```

## 構成

```
src/
  index.ts      ルーティング（/webhook, /app, /api/*）と Cron
  bot.ts        LINEイベント処理（テキスト・画像・ポストバック）と返信文
  parse.ts      「ランチ 800」の解析、日付指定、初期カテゴリ
  category.ts   カテゴリの親子と、親でまとめた集計
  budget.ts     予算の残りと警告
  receipt.ts    レシート画像 → Gemini API → JSON
  db.ts         D1 アクセス（すべてここを通す）
  api.ts        LIFF画面用API（IDトークンで本人確認）
  line.ts       署名検証・返信・画像取得・クイックリプライ・プッシュ
  changes.ts    AI が加えた変更の履歴と取り消し
  fixed.ts      固定費・サブスク（fixedDaily.ts は払う日の自動記録）
  goals.ts      貯金の目標と見通し
  assets.ts     口座と月の残高、純資産
  overview.ts   AI に渡す相談のまとめ
  remind.ts     記録忘れと月末の残高の通知
  app.html      LIFF画面（Chart.js）
  ui.css        LIFF画面で共通の見た目
  shift.html    シフト収入のLIFF画面
  shift/        シフト収入（計算・iCal読み込み・URLの暗号化・祝日・給料日の記録・API）
mcp/            外の AI 向けの MCP サーバー（別の Worker。mcp/wrangler.toml）
migrations/     既存DB向けの移行SQL
schema.sql      テーブル定義
scripts/        開発用のスクリプト（Webhook の送信・画面のプレビューなど）
docs/adr/       設計の決定（1件1ファイル）
docs/HANDOFF.md 今の状態と次にすること
```

## 開発の進め方

ひとりで、AI（Claude Code）と一緒に開発しています。

- 決まりは `CLAUDE.md` に書いています。AI もこれに従います。
- 設計の決定は理由とあわせて `docs/adr/` に1件ずつ残しています。
- PR は小さく分け、CI と、作った経緯を知らない AI のレビューを通してからマージします。
- デプロイと本番のデータの操作は、人が手で行います。

## 次にやること

候補は [GitHub Issues](https://github.com/nakamu-10/kakeibot/issues) と `docs/HANDOFF.md` の「次にすること」にあります。主なものは次のとおりです。

- カードの利用通知メールや iPhone のショートカットからの自動記録
- PayPay やカード明細の CSV の取り込み
- 割り勘の立て替え（#45）と、カードの引き落とし予定（#44）
- 週のふりかえりの通知
