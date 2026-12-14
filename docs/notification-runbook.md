# お知らせ運用手順

U11では外向き通知とバックアップを分離しました。`STAGING_BACKUPS_ENABLED` / `PRODUCTION_BACKUPS_ENABLED`を明示trueにすると、通知falseのまま既存03:00のバックアップだけ有効にできます。メール購読・実機試験・合算100円以下の予算確認はバックアップにも必要です。実行障害/DLQの警報アクションは有効、通知の欠測警報・SQS・日次/月次送信は無効のままです。省略時は従来の通知フラグを継承し、新規の既定は両方無効です。対象に調整表を追加し、表/prefixを分けて7日保存します。詳細と復元・読取互換な戻し方は[加算・減額の運用](adjustment-runbook.md)を参照してください。

## 有効化

初回はすべて無効で配備します。通知用の公開URLはありません。SSMの環境別 `line/channel-access-token` を設定し、環境別SNSのメール購読確認を終えます。CDKは環境ごとに `notifications/operational-hash-key` をランダムに生成し、初回配備時にSSMへ `SecureString` として保存します。再配備やスタック削除時も鍵は保持されます。

日次のお手伝い通知の末尾には、同じ環境のSSMパラメータ `/housework-calendar/<env>/line/liff-url` のURLが付きます。有効化前にその値が対象環境のLIFF URLであることを確認し、ステージングでは受信した通知からアプリを開きます。[実機確認の手順4](manual-check-u10.md)を参照してください。

GitHub変数の `STAGING_` / `PRODUCTION_` に続けて `NOTIFICATIONS_ENABLED`、`NOTIFICATION_EMAIL`、`NOTIFICATION_CHECKS_PASSED`、`NOTIFICATION_BUDGET_VERIFIED` を設定します。合算額は共通 `NOTIFICATION_TOTAL_ESTIMATED_JPY` です。有効化するにはメール、購読・実機試験の確認、費用確認、0〜100円の合算額がそろう必要があります。これらは秘密ではなく、実際の値をコードへ入れません。API/LINEの既存OIDCとproductionの手動承認を通して反映します。

検査は既存CIの全体VitestにU10も含まれます。`npx vitest run u10-notifications` が単位の確認です。現環境のgitleaks未導入は未実施として扱い、ツールを導入した端末で既存 `npm run secrets:scan` を配備前に実行します。

## 家族ごとの日次通知

AWS コンソールで対象環境の DynamoDB の Families テーブルを開き、対象の `familyId` の項目に Boolean 型の `dailyReminderEnabled` を設定します。 `false` で停止、`true` または属性なしで有効です。お小遣いのまとめ通知や LINE グループの登録には影響しません。

コードの配備後は、値の変更に再配備は不要です。通知処理が値を読み取った時点で反映されます。再開後は次の通常予定から配信対象になり、停止中にスキップした通知は再送されません。

## 家族ごとのお小遣いのまとめ通知

家族の管理者は「家族の設定」の「お小遣いのまとめ通知」でオン・オフを切り替えます。未設定の家族はオンです。毎月1日の午前9時（日本時間）に、前月分を登録済みのLINEグループへ送ります。

## ステージングの CloudWatch 監視

東京リージョンの `Housework-staging-App` で、既存の SNS メール購読を使います。ApiErrors、LineErrors、NotifyErrors は各 Lambda の Errors、DeadLetters は DLQ の可視件数を1分に1件以上で検知します。これらは欠測を正常として扱います。通知またはバックアップが有効な場合にメールを送ります。

通知が有効なときだけ、5分ごとに下表の12系列を読みます。通知の完了確認とSQSの滞留監視は別に実行します。1つでも該当すると `Housework/staging` の `NotifyHealth` を0にします。5分間の最小値が1未満、または監視値が欠測するとアラームになります。バックアップだけの運用ではこの監視とアクションは停止します。本番にはこの追加判定を適用しません。

| 対象              | 指標                                    | 判定                   | 最初に確認すること                                                                 |
| ----------------- | --------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------- |
| api・line・notify | Throttles                               | 5分合計1件以上         | 同時実行数、予約枠、再試行の集中                                                   |
| 同上              | Duration                                | 5分最大25秒以上        | 30秒のタイムアウトに近い REPORT と外部呼び出しの遅延                               |
| api・line         | Url5xxCount                             | 5分合計1件以上         | 関数URLの5xxと同時刻の例外・依存先障害。処理済みエラーは Errors に出ない場合がある |
| Calendar テーブル | ReadThrottleEvents・WriteThrottleEvents | それぞれ5分合計1件以上 | 読み書きの偏り、割り当て更新の集中                                                 |
| 運用 SNS          | NumberOfNotificationsFailed             | 5分合計1件以上         | 購読確認と配信失敗。同じ経路のためメールが届かない場合はコンソールで確認           |
| 招待              | InvitationInvalidCount                  | 60分合計21件以上       | 期限切れの共有リンク、連続した試行。README の手順を参照                            |

5分の区切りの1分後を起動予定時刻とし、その区切りまでの指標を集計します。実際の起動が遅れても集計窓は予定時刻を基準に固定します。データ点なしは0件、取得失敗は異常です。CloudWatch の反映遅延で窓外になった事象は拾えません。SNS は ALARM への遷移時に通知します。異常が重なった場合は同じアラームから再通知されないため、復旧まで notify のログを確認します。アプリからの直接通知と重なる場合があります。

1. 反映後に CloudFormation で NotifyHealth の更新、CloudWatch でアクションと購読、notify ログで5分ごとの `STAGING_HEALTH_CHECK`（checked が12）を確認します。これは追加判定だけの結果です。購読先での受信は別途確認します。
2. `STAGING_HEALTH_BREACH` の target・metric・value、`STAGING_HEALTH_READ_FAILED` の対象を確認します。読み取り失敗時はリージョン、関数の権限、CloudWatch API 制限を確認します。記録がなければ Scheduler、notify の Errors、キュー、予定の順に調べます。
3. 問題が解消し、集計期間とアラーム評価期間が過ぎて OK に戻ることを確認します。監視変更を戻すには変更コミットを revert して staging に再配備します。

ステージングの GetMetricStatistics は31日で約10.7万回（平常時、5分ごとに12回）です。SQS の滞留用に標準アラームが1件増えます。API 無料枠の他用途、Lambda 実行時間、ログ量を含む請求を確認します。CloudFront の 5xx は米国東部の監視が必要です。外形監視、他の10表と索引のスロットリング、バックアップ未作成の検知も今後の候補です。

## 停止と調査

異常時は該当環境の有効フラグをfalseにして通常のCDK反映でSchedulerとSQS連携を止めます。実行中の15分窓が過ぎるまで待ち、記録やキューを消して再送を誘発しません。送信済み・期限切れをpreparedへ書き換えたり、別キーで再投入したりしません。

調査は予定日・種類・familyRefで定型ログから始め、Dispatchesのstate/version/attempts/leaseを読みます。本文やLINEの応答そのものをログへ貼りません。送信済みは再送しません。送信結果が不明なら同じキーでしか照合せず、15分の期限を超えたら作り直しません。送信先が変わった仕事は新しいグループへ複製しません。

RUNは列挙完了とexpected/completedを持ち、0家族も完了になります。家族の完了マーカーで重複を数えません。本番では5分以上未完了、SQS最古年齢120秒以上、watchdog失敗をNotifyHealthと定型メールで追います。watchdogが止まると欠測アラームになります。DLQは自動再投入しません。不正入力と期限切れを区別して原因を直し、古い仕事を別キーで送り直さないでください。

ステージングはSQSの最古メッセージ年齢をCloudWatchの1分周期で直接監視し、120秒以上で警報を出します。定期通知の完了確認は予定時刻の5分後（日次と毎月1日の月次通知）に実行し、未完了は `runMissing`、確認の欠測は `completionCheckMissing` で通知します。欠測は既存の毎時クリーンアップから、確認予定時刻の20〜80分後に検査します。確認の実行結果は `NOTIFY_COMPLETION_CHECK` ログで追えます。

ステージングの追加監視の内部障害は `operation: stagingHealth` の起動ログと `NotifyHealth` の欠測から調べます。

watchdog の内部障害メール（`reason: internal`）が届いたら、同時刻の notify ログで `NOTIFY_ENTRY_DIAGNOSTIC` の `operation: watchdog` を探します。同じ Lambda リクエスト ID の `REPORT` と再試行結果も確認します。1回の実行で内部障害の通知を試みるのは1回です。再試行での失敗、キュー滞留、予定未完了、CloudWatch アラームは別途通知されます。

- `watchdogStage` が `queueAge` なら CloudWatch の SQS 指標取得、`getRun` なら予定判定と DynamoDB の実行記録、`queueAgeAlert` / `runMissingAlert` なら滞留・予定未完了の通知処理を調べます。
- `stagingHealth` は追加監視の設定、`putMetricData` は NotifyHealth の書き込みを確認します。個別指標の取得失敗は `STAGING_HEALTH_READ_FAILED` の `target`、`metric`、`errorCode` を確認します。
- `causeCode` は許可した原因コードです。`ThrottlingException` なら API 制限、`AbortError` なら処理の時間制限を確認します。未分類の例外は `UNKNOWN` とし、例外本文やスタックは記録しません。

通知時刻は [`infrastructure/cdk.json`](../infrastructure/cdk.json) の `context` にある `notificationDailyTime` と `notificationMonthlyTime` を JST の `HH:mm` で設定します（例 `17:30`）。既定値はそれぞれ `16:00` と `09:00` です。このファイルの値はステージングと本番の通常デプロイで使われ、Scheduler と watchdog に反映されます。通知の受付と送信期限は Scheduler が渡した予定時刻を起点に計算し、15分後に期限切れになります。

## 清掃と復旧

Payloadsは終端時削除、23時間以上を毎時清掃、24時間以後は読取窓口が拒否します。清掃カーソルは失敗した日を保持します。Dispatchesの35日TTLは日別の削除ポインタも使って補います。

バックアップはDispatchesだけ。作成ARNをBACKUPSパーティションの台帳へ保存し、台帳を失っても必ず自テーブル名付きListBackupsで照合します。表ARN・バックアップ名・ARNのprefixを確かめ、7日を過ぎた自分のバックアップだけDescribe後に削除します。作成応答不明や台帳保存失敗はメールで調査します。

復旧中は起動/SQS連携を無効にし、DynamoDBの正式な復元手順で別の表へ戻します。現在の15分窓を過ぎたことを確認し、CDKの参照を通常の変更手順で切り替えます。本文表は復元せず、失った本文を再計算して過去の通知を再送しません。次の通常予定から始めます。本番の記録の直接書換えはしません。

## 費用

上限目標はstagingとproductionを合算して月100円。設計の仮定は各環境1家族4人、SQS135万要求、DynamoDB30万RRU/2万WRU、バックアップ0.07GB月、無料枠に余裕がある既存アカウントです。設計時の計画換算200円/USDと税等10%の余裕では約56円ですが、実際の料金・為替・税ではありません。監視用のCloudWatch API、追加の標準アラーム、他の利用分を含めて無料枠の残りと費用を確認します。

予算は0.50USDで80%実績と100%予測の通知を使います。請求は強制停止されません。無料枠、実要求数、換算と税を検証して100円を超える構成は有効化しません。LINEは環境別の無料アカウントで家族あたり最大32通、4人の例で128通以内を確認します。未測定の空ポーリングや無料枠を0円と断言しません。
