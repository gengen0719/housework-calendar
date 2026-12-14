# housework-calendar

家族のお手伝いを、LINE の中のカレンダーで決めて、記録して、お小遣いまで数えるアプリです。LINE の公式アカウントと、LINE の中で開く画面（LIFF）、AWS の小さな裏側（Lambda、DynamoDB、CloudFront）でできています。費用は 0 円を目標にしています。

## 著作権

このリポジトリの独自のコードおよび文書は、全著作権所有（All Rights Reserved）です。第三者の著作物には、それぞれのライセンスが適用されます。

## 構成

| 場所                          | 中身                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `packages/shared`             | 画面と裏側で共有する型、理由の印、文言                                                    |
| `packages/backend`            | Lambda の入口（`entries/api.ts` と `entries/line.ts`）、業務の決まり、DynamoDB            |
| `packages/frontend`           | Vite + React + MUI の画面（LIFF）                                                         |
| `infrastructure`              | AWS CDK（TypeScript）。`Housework-Account`、`Housework-<env>-Data`、`Housework-<env>-App` |
| `.github/workflows`           | `ci.yml`、`deploy-staging.yml`、`deploy-production.yml`                                   |
| `scripts/smoke-check.sh`      | 反映後の確かめ（全 24 件）                                                                |
| `docs/contract-changes-u1.md` | U1 で足した契約の一覧                                                                     |

リージョンは東京（`ap-northeast-1`）です。環境はステージング（`staging`）と本番（`production`）の 2 つで、同じ AWS アカウントの中に別のスタックで置きます。

### ブラウザでのセッショントークンの扱い

`POST /v1/sessions` は LINE の ID トークンを検証し、1 時間有効なアプリ独自の JWT を `Cache-Control: no-store` 付きで返します。画面は JWT を `useRef` に保持し、API 呼び出しの `Authorization: Bearer` ヘッダーで送ります。ページの再読み込みに備えて JWT を `localStorage` などに保存することは避けてください。Web Storage にある値は同一オリジンで実行される JavaScript から読めます。メモリ保持でも、XSS が成立すると認証済みの通信を悪用されるおそれがあります。

LINE の ID トークンは別の認証情報です。現在の LIFF SDK（2.31.2）はこれを LINE アプリ内では `sessionStorage`、外部ブラウザでは `localStorage` に保持します。XSS で有効な ID トークンが漏れると、アプリのセッションを再発行されるおそれがあります。

アプリのセッションをサーバー発行の `HttpOnly; Secure; SameSite` Cookie に移すと、JavaScript による Cookie の値の直接読み取りを防げます。Cookie の自動送信に対する CSRF 対策と、XSS 対策は引き続き必要です。LINE の ID トークンの保存とセッション発行の経路もあわせて見直してください。

## 最初にやること（作り手が 1 回だけ）

秘密の情報（チャネルシークレット、トークン、鍵）は、リポジトリには絶対に置きません。AWS のパラメータストアにだけ入れます。AWS の操作に使う権限は、手元の AWS CLI のプロファイルを使います。

### 全体の順番と、つまずきやすいところ

CloudFront のドメイン（`xxxx.cloudfront.net`）は、AWS に反映するまで決まりません。一方で、LINE の設定には URL が要り、画面のビルドには LIFF ID が要ります。そのため、次の順番で進めます。

1. LINE のチャネルを作る。Webhook URL は空のまま、LIFF のエンドポイント URL は仮の値（`https://example.com` など）で作り、LIFF ID をもらう（手順 1）
2. パラメータストアに値を入れる。LIFF の URL は LIFF ID だけで決まるので、この時点で入れられる（手順 2）
3. CDK の bootstrap、`Housework-Account` の反映、GitHub の設定（手順 3〜6）
4. ステージングに反映し、CloudFront のドメインを知る（手順 7）
5. LINE の Webhook URL と LIFF のエンドポイント URL を、本物のドメインに入れ直す（手順 8）

手順 8 が終わるまでは、友だち登録しても返事は届きません。CloudFront のドメインは、スタックを消して作り直さない限り変わらないので、手順 8 は最初の 1 回だけです。

### 用意するもの（どれを自分で作り、どこに入れるか）

| もの                                             | 入手のしかた                                            | 入れる場所          | 秘密か                               |
| ------------------------------------------------ | ------------------------------------------------------- | ------------------- | ------------------------------------ |
| Messaging API のチャネルシークレット             | LINE Developers で表示されるものを写す                  | パラメータストア    | 秘密                                 |
| Messaging API のチャネルアクセストークン（長期） | LINE Developers で発行して写す                          | パラメータストア    | 秘密                                 |
| LINE ログインのチャネル ID                       | LINE Developers で表示されるものを写す                  | パラメータストア    | 秘密ではないが、ほかの値と一緒に置く |
| LIFF の URL                                      | `https://liff.line.me/<LIFF ID>` の形で自分で組み立てる | パラメータストア    | 秘密ではない                         |
| セッション用の鍵（JWT の鍵）                     | **自分で作る**（ランダムな文字列）                      | パラメータストア    | 秘密                                 |
| CloudFront の秘密のヘッダーの値                  | **自分で作る**（ランダムな文字列。JWT の鍵とは別の値）  | パラメータストア    | 秘密                                 |
| 反映用のロールの ARN（ステージング用、本番用）   | 手順 4 の反映の出力を写す                               | GitHub の Variables | 秘密ではない                         |
| LIFF ID                                          | 手順 1 で LIFF アプリを作ると表示される                 | GitHub の Variables | 秘密ではない                         |
| 公式アカウントの ID（`@xxxx`）                   | LINE Official Account Manager で表示される（任意）      | GitHub の Variables | 秘密ではない                         |

自分で作る必要があるのは、**セッション用の鍵**と **CloudFront の秘密のヘッダーの値**の 2 つだけです。どちらも環境ごと（ステージングと本番）に別の値を作ります。

**デプロイ用の GitHub Actions Secrets は不要です。** AWS の権限は OIDC で一時的に受け取り、秘密の値はパラメータストアから読みます。

### 1. LINE のチャネルを作る

LINE Developers で、プロバイダーの下にチャネルを 3 つ作ります（環境ごとに別のものを用意するのが安全です。ステージングと本番で 2 セット）。

1. **Messaging API チャネル**（公式アカウント）: 友だち登録のあいさつと返事を送るもの。
   - 「チャネルシークレット」と「チャネルアクセストークン（長期）」を控えます。
   - Webhook の使用を有効にし、**Webhook の再送を有効にします**（反映に失敗したときの取りこぼしを防ぎます）。
   - Webhook URL は、この時点では空のままで構いません。手順 8 で `https://<CloudFront のドメイン>/line/webhook` を入れます。
   - 応答メッセージ（自動応答）は無効にします。
2. **LINE ログイン チャネル**: 画面でログインするためのもの。「チャネル ID」を控えます。
3. **LIFF アプリ**（LINE ログイン チャネルの中に作ります）: サイズは Full、スコープは `openid` と `profile`。LINE ログイン チャネルと公式アカウントを「リンク」して、友だち追加の案内が出るようにします。
   - **エンドポイント URL は、仮の値（`https://example.com` など、`https://` で始まる URL なら何でもよい）で作ります。** 本物の URL は AWS に反映するまで決まりませんが、LIFF ID がないと画面をビルドできないためです。エンドポイント URL は、あとから LINE Developers の画面で変えられます（手順 8）。
   - 作ると「LIFF ID」（`1234567890-abcdefgh` のような形）が表示されます。これを控えます。LIFF の URL は `https://liff.line.me/<LIFF ID>` です。

### 2. パラメータストアに値を入れる

環境ごと（`<env>` は `staging` か `production`）に、SecureString で次の 6 つを入れます。値は手元で入力し、チャットやファイルには書かないでください。

| 名前                                                        | 値                                                                                  |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `/housework-calendar/<env>/line/channel-secret`             | Messaging API のチャネルシークレット                                                |
| `/housework-calendar/<env>/line/channel-access-token`       | Messaging API のチャネルアクセストークン                                            |
| `/housework-calendar/<env>/line/login-channel-id`           | LINE ログインのチャネル ID                                                          |
| `/housework-calendar/<env>/line/liff-url`                   | LIFF の URL（`https://liff.line.me/<LIFF ID>`。CloudFront のドメインではない）      |
| `/housework-calendar/<env>/jwt/signing-secret`              | セッション用の鍵（**自分で作る**。長いランダムな文字列）                            |
| `/housework-calendar/<env>/cloudfront/origin-verify-secret` | CloudFront と Lambda の間の秘密のヘッダーの値（**自分で作る**。JWT の鍵とは別の値） |

自分で作る 2 つの値は、手元のその場で作って入れます（履歴に残したくなければ、コマンドの先頭にスペースを入れます）。

```bash
# セッション用の鍵
aws ssm put-parameter --region ap-northeast-1 --type SecureString \
  --name /housework-calendar/staging/jwt/signing-secret \
  --value "$(openssl rand -base64 48)"

# CloudFront の秘密のヘッダーの値（英数字だけにする）
aws ssm put-parameter --region ap-northeast-1 --type SecureString \
  --name /housework-calendar/staging/cloudfront/origin-verify-secret \
  --value "$(openssl rand -hex 32)"
```

CloudFront の秘密のヘッダーの値は、CloudFront のヘッダーに入り、反映のときは `cdk deploy -c originVerifySecret=...` のコマンドの引数でも渡ります。`+`・`/`・`=` を含まないよう、英数字だけ（`openssl rand -hex 32` で 64 文字の 0-9 と a-f）にしてください。

LINE から写す 4 つの値も、同じ `aws ssm put-parameter --type SecureString` で入れます。

値はあとから入れ替えられます。パラメータストアの値を変えてから、反映（手順 7）をもう一度動かしてください。Lambda は起動するときに新しい値を読み、CloudFront も新しい値で作り直されます。本番を用意するときは、`<env>` を `production` にして、すべて別の値で入れます。

### 3. CDK の bootstrap

```bash
npm ci
npx --no-install cdk bootstrap aws://<アカウント ID>/ap-northeast-1   # infrastructure/ で実行してもよい
```

### 4. `Housework-Account` を手元から反映する（1 回だけ）

GitHub の OIDC のプロバイダー、反映用のロール 2 つ、AWS Budgets（月 1 ドル）ができます。

```bash
npm run build -w packages/frontend      # VITE_LIFF_ID を付ける（下の「画面のビルド」）
cd infrastructure
npx --no-install cdk deploy Housework-Account \
  -c originVerifySecret=unused \
  -c githubOwner=<GitHub のユーザー名または組織> \
  -c githubRepo=<リポジトリ名> \
  -c githubOwnerId=<持ち主の ID（数字）> \
  -c githubRepoId=<リポジトリの ID（数字）> \
  -c budgetEmail=<予算の知らせを受けるメール>
```

**`githubOwnerId` と `githubRepoId` は必ず渡してください。** GitHub は、OIDC のトークンの `sub` を `repo:<持ち主>@<持ち主の ID>/<リポジトリ>@<リポジトリの ID>:ref:refs/heads/main` のように、番号の入った形で出すことがあります。両方を渡すと、ロールは名前だけの形と番号の入った形のどちらにも完全一致で応じます。渡さないと名前だけの形にしか応じず、GitHub Actions の反映が `Not authorized to perform sts:AssumeRoleWithWebIdentity` で止まります。

番号は次のコマンドで調べられます（`gh` を使わないなら、`https://api.github.com/repos/<持ち主>/<リポジトリ>` をブラウザで開き、`owner.id` と `id` を見ます）。

```bash
gh api repos/<持ち主>/<リポジトリ> --jq '{githubOwnerId: .owner.id, githubRepoId: .id}'
```

反映が `AssumeRoleWithWebIdentity` で断られたときは、CloudTrail の「イベント履歴」（東京リージョン）でイベント名 `AssumeRoleWithWebIdentity` を開くと、`userIdentity.userName` に GitHub から届いた `sub` が出ます。ロールの条件（`aws iam get-role --role-name housework-calendar-github-staging-deploy`）と見比べてください。

反映の出力に出る `StagingDeployRoleArn` と `ProductionDeployRoleArn` を控えます（秘密の値ではありません）。

- ステージング用のロールは `repo:<owner>/<repo>:ref:refs/heads/main` の GitHub Actions だけが引き受けられます。
- 本番用のロールは `repo:<owner>/<repo>:environment:production` だけが引き受けられます。本番の環境を `main` に限る設定は、次の手順 6 で GitHub 側にかけます。

### 5. Lambda の同時実行数の枠を確かめる

作ったばかりの AWS アカウントは、Lambda の同時実行数の枠が 10 のことがあります。関数ごとに同時実行数を予約するには、予約していない数を 100 以上残す必要があるため、枠が 1000 でないと設定できません。

```bash
aws service-quotas get-service-quota --region ap-northeast-1 \
  --service-code lambda --quota-code L-B99A9384 --query Quota.Value
```

- 1000 以上: `-c reservedConcurrency=5` を付けて反映します（GitHub の変数 `RESERVED_CONCURRENCY` に `5` を入れると自動の反映にも付きます）。
- 10 のとき: 予約は付けずに反映できます（既定）。AWS サポートで枠の引き上げを申し込んでください（無料）。引き上げまでは、Budgets の知らせだけで備えます。

### 6. GitHub の設定

1. 環境 `production` を作ります（Settings → Environments）。
   - Required reviewers に作り手自身を入れます。
   - Deployment branches は「Selected branches」で `main` だけにします。
2. `main` のブランチ保護で、`ci.yml` の成功を必須にします。
3. Variables（Settings → Secrets and variables → Actions → **Variables** タブ）に次を入れます。秘密の値ではありません。Secrets のタブには何も入れません（上の「用意するもの」を参照）。ステージングを試すだけなら、`STAGING_DEPLOY_ROLE_ARN` と `STAGING_VITE_LIFF_ID` の 2 つで足ります。

| 変数                                                     | 値                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------- |
| `STAGING_DEPLOY_ROLE_ARN`                                | 手順 4 の `StagingDeployRoleArn`                                  |
| `PRODUCTION_DEPLOY_ROLE_ARN`                             | 手順 4 の `ProductionDeployRoleArn`                               |
| `STAGING_VITE_LIFF_ID` / `PRODUCTION_VITE_LIFF_ID`       | 環境ごとの LIFF ID                                                |
| `STAGING_VITE_LINE_OA_ID` / `PRODUCTION_VITE_LINE_OA_ID` | 環境ごとの公式アカウントの ID（任意。友だち追加の案内に使います） |
| `RESERVED_CONCURRENCY`                                   | 手順 5 で 1000 以上のときだけ `5`                                 |

### 7. ステージングに反映する

手順 2 のパラメータ（特に `cloudfront/origin-verify-secret`）を入れたうえで、`main` に取り込むと `deploy-staging.yml` が反映します。手元から行うなら、次のようにします。

```bash
export VITE_LIFF_ID=<LIFF ID>
npm run build -w packages/frontend
cd infrastructure
npx --no-install cdk deploy Housework-staging-Data Housework-staging-App \
  -c originVerifySecret="$(aws ssm get-parameter --name /housework-calendar/staging/cloudfront/origin-verify-secret --with-decryption --query Parameter.Value --output text)"
```

出力の `DistributionDomain`（`xxxx.cloudfront.net`）が CloudFront のドメインです。GitHub Actions で反映したときは、ワークフローのログの「反映」の出力に出ます。

### 8. LINE の URL を本物に入れ直す

手順 1 で空のまま・仮の値にした 2 つを、CloudFront のドメインで入れ直します。

1. LIFF アプリのエンドポイント URL: `https://xxxx.cloudfront.net/`
2. Messaging API の Webhook URL: `https://xxxx.cloudfront.net/line/webhook`。「Webhook の利用」をオンにし、「検証」ボタンで成功が返ることを確かめます

LIFF ID と LIFF の URL は変わらないので、パラメータストアと GitHub の Variables はそのままで構いません。

### Codex Cloud から staging を参照する

Codex Cloud の対象環境で **Advanced → OIDC** を開き、AWS 接続 `oic_6b05140f427c81a3af5fe5fd6c8c2a1d` を選びます。ロール ARN は `arn:aws:iam::160885291636:role/housework-calendar-codex-staging-read-only` です。[Codex Cloud の OIDC 設定](https://learn.chatgpt.com/docs/environments/cloud-environments#access-cloud-resources-with-oidc)

Issuer、Audience、Subject は CDK に定義しています。AWS アカウント `160885291636` の staging デプロイで IAM OIDC プロバイダーと読み取り専用ロールが作成され、`CodexStagingReadOnlyRoleArn` が出力されます。同じ Issuer の IAM OIDC プロバイダーがすでにある場合は、先にプロバイダーの管理方法を確認してください。

ロールには staging のスタックと関連リソースの構成、CloudWatch Logs のログ、配信用 S3 オブジェクトの参照権限があります。DynamoDB はテーブルの設定を参照できます。テーブルのレコード、SSM パラメータ値、アカウント全体の一覧やメトリクスの取得は権限の対象外です。CloudFront ディストリビューションの ID とドメインは CloudFormation で、タグは CloudFront で参照できます。オリジン検証ヘッダーを含むディストリビューション設定と、リソースの設定値を含む CloudFormation のイベントは権限の対象外です。

接続を環境に付けて公開し、新しいタスクで `aws sts get-caller-identity` と `aws cloudformation list-stack-resources --region ap-northeast-1 --stack-name Housework-staging-App` を実行します。必要に応じて接続のエイリアスを `AWS_PROFILE` に指定します。production のスタックに対する同じ操作が拒否されることも確認します。

### Devin から同じ staging ロールを使う

標準の Devin（発行元 `https://app.devin.ai`）では、[Cognition の AWS 設定](https://github.com/CognitionAI/actions/tree/main/setup-aws-oidc)の既定値を使います。信頼ポリシーは `aud` が `sts.amazonaws.com`、`sub` が `org_id:<組織ID>` に完全一致するセッションに限り、上記と同じ読み取り権限を付与します。独自ドメインの Devin Enterprise は発行元が異なるため、この設定の対象外です。

1. Devin の **Settings → General** で Organization ID を確認します。AWS アカウント `160885291636` に `app.devin.ai` の IAM OIDC プロバイダーがすでにある場合は、重複作成を避けるため先に管理方法を確認してください。
2. GitHub Actions のリポジトリ変数 `STAGING_DEVIN_ORG_ID` に `org_id:` を除いた ID を設定し、`main` から **Deploy staging** を実行します。手元から staging を反映する場合も `-c stagingDevinOrgId=<組織ID>` を渡します。未設定または空で再デプロイすると Devin の信頼設定とプロバイダーが削除され、Codex の接続は維持されます。
3. Devin の環境 Blueprint の `initialize` に次の設定を追加します。

```yaml
initialize:
  - uses: github.com/CognitionAI/actions/setup-aws-oidc@main
    with:
      role-arn: 'arn:aws:iam::160885291636:role/housework-calendar-codex-staging-read-only'
      region: 'ap-northeast-1'
```

新しい Devin セッションで `aws sts get-caller-identity` を実行し、ロール名を確認します。上記の Codex と同じ手順で staging を参照でき、production が拒否されることを確認します。

## 画面のビルド

`VITE_LIFF_ID`（必須）と `VITE_LINE_OA_ID`（任意）は、公開してよい値です。CI では GitHub の変数から入れます。

```bash
VITE_LIFF_ID=<LIFF ID> VITE_LINE_OA_ID=<@公式アカウント ID> npm run build -w packages/frontend
```

## テストの動かし方

```bash
npm ci
npx vitest run u1-skeleton-family --coverage \
  --coverage.include='packages/*/src/**' --coverage.include='infrastructure/lib/**'   # U1 のテストとカバレッジ
npx vitest run u2-invitation   # U2 のテスト
npx vitest run u5-assignment-calendar   # U5 のテスト
npx vitest run u6-recording    # U6 のテスト
npx vitest run u7-review-confirm   # U7 のテスト
npx vitest run u8-swap         # U8 のテスト
npx vitest run --coverage      # すべて（行 80% 以上が下限。下げません）
npx prettier --check .
npx eslint .
npx tsc --noEmit -p infrastructure
```

CDK の組み立ては、AWS の権限なしで確かめられます（先に画面をビルドしておく）。

```bash
cd infrastructure
npx --no-install cdk synth --quiet -c originVerifySecret=dummy -c githubOwner=o -c githubRepo=r -c budgetEmail=a@example.com
```

## テストの作り物の秘密の値と、push 前の秘密の情報の検査

CI の gitleaks は、値の「ランダムっぽさ」（エントロピー）で鍵を見つけます。そのため、テスト用の作り物の値でも、どれが検出されるかを事前には読めません。検出されると CI が止まるので、次の決まりで防ぎます。

- 秘密の値に見えるもの（鍵、トークン、印、パスワードなど。名前に `secret` / `token` / `key` などを含むものも）は、テストの中に直接書きません。
- 置く場所は、各パッケージの `test/fixtures/fakeSecrets.ts` だけです（`infrastructure`、`packages/backend`、`packages/frontend`）。`FAKE_*` の名前で export し、テストから import します。
- `fakeSecrets.ts` の各行の終わりには `// gitleaks:allow テスト用の作り物の値` を付けます。本物の値は絶対に置きません。
- ESLint（`eslint.config.js` の最後のブロック）が、`test/` 以下（`fakeSecrets.ts` を除く）での直書きを error にします。`npm run lint` と CI で止まります。
- `.gitleaksignore` には足しません。

### ESLint は補助です。最終の防御は `npm run secrets:scan`

ESLint が止めるのは、TypeScript のテスト（`**/test/**`）にある次のものだけです。

- 名前が `secret` / `token` / `password` / `passwd` / `credential` / `api_key` / `authorization` を含む、または `key` で始まる・終わる・`_key` を含む変数やプロパティ（`'Idempotency-Key'` のような文字列のキーも）に、直接書いた文字列（8 文字以上）、式のないテンプレートリテラル、文字列の連結を入れたもの。
- UUID の形の文字列（名前によらない）。
- 20 文字以上で、英数字と `_ - + / = .` だけでできていて、英字と数字の両方を含み、先頭が `/` でない文字列（名前によらない）。`import` / `require` / `vi.mock` / `loadFeature` の引数は除きます。

最後の「20 文字以上」の絞り込みは、意図して狭めています。英数字と記号だけの 20 文字以上を全部止めると、CDK のスタック名（`Housework-staging-App`）、エラーの理由（`SERVICE_TEMPORARILY_UNAVAILABLE`）、API のパス、`describe` の名前など、無害な文字列が 200 件以上も止まり、使えなくなるためです。英字だけの値や、名前も形も秘密らしくない値は、ESLint では止まりません。

次のものは ESLint の対象外です。**`.feature`（例の表）、シェルスクリプト、YAML（`.github/workflows/*.yml` の `originVerifySecret=ci-dummy-…` など）、JSON、README は gitleaks に任せます。** ESLint が通ったことは、gitleaks が通ることを意味しません。

push の前に、手元で次を実行して確かめます。

```bash
brew install gitleaks   # 1 回だけ（8.19 以上が必要。古ければ brew upgrade gitleaks）
npm run secrets:scan
```

`secrets:scan` は次の 2 つを調べます（検出された値は伏せて表示されます）。

1. Git の履歴（コミット済みの内容）: `gitleaks git --redact --no-banner -v`。CI の gitleaks と同じ範囲です。
2. 作業ツリー全体（まだ `git add` していない新しいファイルも含む）: `gitleaks dir . --redact --no-banner -v`。

どちらも、リポジトリ直下の `.gitleaks.toml` を読みます。この設定は既定のルールを使い（`[extend] useDefault = true`）、`node_modules`・`dist`・`cdk.out`・`coverage` のフォルダを読み飛ばします（`[allowlist] paths`）。CI 相当の検査では Git の履歴を検査します。未コミットの内容も調べる場合は `npm run secrets:scan` を実行します。

## 実装の完了前に行う検査

`.nvmrc` の Node.js と Gitleaks 8.30.1（CI と同じバージョン）を用意します。初回やロックファイル変更後は `npm ci` を実行します。最後の変更後、リポジトリのルートで次のコマンドを実行し、全項目の成功を確認します。

```bash
npm run check:ci
```

このコマンドは GitHub Actions でも使います。Prettier、ESLint、4 パッケージの型チェック、全テストとカバレッジ、Gitleaks、フロントエンドのビルド、CDK synth を順に実行します。ビルドと synth にはダミー値を使い、生成物は一時ディレクトリに出します。

クローンごとに次の設定を一度実行すると、push 対象のコミットごとに一時 worktree で `npm ci` と同じ検査を実行し、失敗した場合は push が止まります。

```bash
git config --local core.hooksPath .githooks
```

GitHub 側でマージを強制的に止めるには、`main` の保護ルールで CI の `check` ジョブを必須ステータスチェックに指定します。

## SonarCloud の設定

SonarCloud（sonarcloud.io）でこの GitHub リポジトリをインポートし、PR に解析結果を表示できるように連携します。プロジェクトの **Automatic Analysis** が有効なら無効にして、GitHub Actions による解析に切り替えます。

GitHub の **Settings → Secrets and variables → Actions** に以下を登録します。

| 種別                | 名前                 | 値                                           |
| ------------------- | -------------------- | -------------------------------------------- |
| Repository variable | `SONAR_ORGANIZATION` | SonarCloud の Organization Key               |
| Repository variable | `SONAR_PROJECT_KEY`  | SonarCloud の Project Key                    |
| Repository secret   | `SONAR_TOKEN`        | 対象プロジェクトの解析実行権限を持つトークン |

- `main` を対象とする同一リポジトリの PR を作成・再オープン・更新すると、SonarCloud が差分の指摘と Quality Gate を GitHub の PR に表示します。フォークと Dependabot の PR は SonarCloud の対象外で、通常の CI が実行されます。
- SonarCloud のジョブは、PR では作業ブランチの最新コミット、`main` への push ではそのコミットを対象に全テストを実行します。通常の CI とは別の環境で実行するため、同じジョブで `coverage/lcov.info` を生成し、行ごとの実行回数（`DA:`）が記録されていることを確認してから解析に渡します。
- PR の Quality Gate は変更したコードのカバレッジを判定します。通常の CI に表示される全体の行カバレッジとは集計範囲が異なります。初回は GitHub の **Actions → SonarCloud → Run workflow** で `main` を選ぶと、次のマージを待たずに基準となる解析を登録できます。

## 反映の流れ

変更作業では GitHub に PR を作成し、最新コミットの必須 CI がすべて成功し、レビュー指摘がすべて解消されるまで修正と確認を繰り返します。コミットから完了報告までの手順は [AGENTS.md の変更作業の完了条件](AGENTS.md#変更作業の完了条件) を参照してください。

- `ci.yml`: プルリクエストと `main` への push。`npm run check:ci` を実行します。AWS の権限は付けません。
- `deploy-staging.yml`: `main` への push で自動実行します。手動で実行する場合は、GitHub の Actions で `Deploy staging` を開き、`Run workflow` から `main` を選びます。どちらも同じ検査が通ったらステージングに反映し、`scripts/smoke-check.sh` で確かめます。
- `deploy-production.yml`: 作り手が手動で実行します（`ref` に反映するコミットを入れる）。`main` にあるコミットだけが対象で、環境 `production` の承認を待ちます。
- GitHub Actions の外部アクションはコミット SHA で固定しています。Dependabot が毎週更新を確認し、更新があれば PR を作成します。
- 前の版に戻すとき: 問題のコミットを `git revert` して `main` に取り込み、ステージングで確かめてから本番を手動で実行します。DynamoDB のデータは戻しません（項目やテーブルを足すだけにして、消したり名前を変えたりしません）。

## ステージングで B1 を確かめる（4 つの手順）

1. スマホの LINE で、ステージングの公式アカウントを友だち追加します。あいさつ、「アプリを開く」ボタン、使い方の説明が届きます。
2. ボタンから画面を開きます。LINE のログインが通り、家族に入っていない人向けの「家族を作る」「招待を待つ」が出ます。
3. 「家族を作る」で名前（1〜20 文字）を入れて保存します。今月のカレンダーの枠が出ます。作った人は管理者になります。
4. 画面を閉じて開き直します。同じ家族の枠が出ます。ブロックして友だち登録し直しても、家族と役割は変わりません。

うまくいかないときは、`scripts/smoke-check.sh <CloudFront の URL> <api の関数 URL>` を手で動かして、配信と振り分けを先に確かめます。

## U2（招待）の反映と運用

### shareTargetPicker を有効にする（環境ごとに 1 回）

「LINE で送る」は LIFF の shareTargetPicker を使います。反映の前に、ステージングと本番の LIFF アプリそれぞれで有効にします（本番の `deploy-production.yml` を動かす前に本番の分も）。

1. [LINE Developers](https://developers.line.biz/console/) で、その環境のプロバイダー、LINE ログインのチャネルを開きます。
2. 「LIFF」のタブで、画面を開くのに使っている LIFF アプリを開きます。
3. 「shareTargetPicker」を有効にして保存します。

有効でないときや使えない端末では、画面が LINE のシェアの URL を開く形に切り替わります。

### 使えない招待の数を確認する

ステージングでは通知有効時に、直近 1 時間で 20 回を超えると CloudWatch の NotifyHealth が異常になります。ほかの監視項目と調査方法は [ステージングの CloudWatch 監視](docs/notification-runbook.md#ステージングの-cloudwatch-監視) を参照してください。本番と通知停止中は週に 1 回、次の手順で確認します。

使えない招待のリンクを開こうとした回数は、CloudWatch のメトリクス `InvitationInvalidCount`（名前空間 `Housework/staging`、`Housework/production`）に出ます。週に 1 回、AWS コンソールの CloudWatch の「メトリクス」で、期間を 1 週間にして合計を見ます。ふだんは 0 に近い数です。1 時間に 20 回を超える日があれば、リンクの当てずっぽうを疑って、次の手順で止めることを考えます。データのない時間は 0 として数えます。

### 濫用されたときに止める（画面用の Lambda だけ）

CDK を通さず、作り手が AWS CLI で画面用の Lambda（`api`）の予約された同時実行数を 0 にします。関数名は、CloudFormation のスタック `Housework-<env>-App` のリソースの `ApiFunction...` の物理 ID です。

```bash
aws lambda put-function-concurrency \
  --function-name <api の関数名> --reserved-concurrent-executions 0
```

- LINE 用の受け口（`line`）は止めません。友だち登録とブロックは届き続けます。
- 戻すとき: 次の反映（`deploy-staging.yml` か `deploy-production.yml`）で CDK の値に戻ります。急ぐときは `aws lambda delete-function-concurrency --function-name <api の関数名>` で予約を外します。
- アカウントの同時実行数の枠が小さい（10 など）環境では、`aws lambda get-account-settings` で枠を確かめてください。

### ログインしての確かめ（ステージング、作り手が手で行う）

1. 管理者の LINE アカウントで画面を開き、「家族の設定」に進みます。メンバーの一覧に自分が「管理者」で出ます。
2. 「招待用のリンクを作る」を押し、「LINE で送る」で別の LINE アカウント（友だち登録済み、家族に入っていない）に送ります。
3. 別のアカウントでリンクを開きます。「（家族の名前）に参加しますか？」が出ます。「参加する」を押すと、カレンダーの枠に進みます。
4. 管理者の画面で「家族の設定」を開き直します。メンバーの一覧に、新しい人が「子供」で出ます。
5. 「招待用のリンクを作り直す」を押したあと、前のリンクを開くと「この招待は使えません…」になることも確かめます。

`scripts/smoke-check.sh` は、セッションなしで U2 の 5 つの操作が 401 になることも確かめます。

## U3（お知らせ先）の反映と運用

### 公式アカウントがグループに参加できるようにする（環境ごとに 1 回）

反映の前に、ステージングと本番の公式アカウントそれぞれで設定します（本番の `deploy-production.yml` を動かす前に本番の分も）。

1. [LINE Developers Console](https://developers.line.biz/console/) で、その環境の公式アカウントの Messaging API チャネルを開きます。
2. 「Messaging API」タブの「Allow bot to join group chats」（グループトーク・複数人トークへの参加を許可）を有効にします。既定では無効です。
3. グループに別の公式アカウントが入っていないことを確認してから、招待し直します。同じグループに参加できる公式アカウントは1つだけなので、ステージングと本番には別のテスト用グループを使います。

[LINE公式の参加条件](https://developers.line.biz/en/docs/messaging-api/group-chats/)を参照してください。この設定はLINE側で行うもので、アプリの配備では切り替わりません。

画面の場所は LINE 側の変更で変わることがあります。反映の前に実際の画面で確かめ、見つからなければこの手順を直してください。

### お知らせ先の登録の手順

1. 公式アカウントを、家族のグループ LINE に招待します。
2. 公式アカウントが案内とボタン「このグループをお知らせ先にする」を送ります。管理者がボタンを押します。
3. ボタンが見えないときは、管理者がグループで「登録」と送ります（前後の空白以外は付けません）。
4. 「このグループを（家族の名前）のお知らせ先にしました」と返ってきたら完了です。画面の「家族の設定」に「お知らせ先: （グループの名前）」が出ます。
5. 別のグループで登録し直すと、新しいグループに置き換わります。公式アカウントをお知らせ先のグループから外すと、登録が外れます。

### 困ったとき

- **招待直後に公式アカウントが退会する:** 上記の参加許可と、別の公式アカウント（ステージング用を含む）が入っていないかを確認してください。このアプリは退会APIを呼び出しません。両方を満たしても再現する場合は、招待した環境・時刻とWebhookのjoin/leave受信を確認します。
- **グループに招待しても案内が届かない:** まず上の「グループ・複数人チャットへの参加を許可する」の設定を確かめます。設定がないと公式アカウントがグループに参加せず、イベントが来ないのでログにも何も出ません。
- **「お知らせ先を登録できるのは管理者だけです」と返ってきた:** 子供のアカウント、家族に入っていない人、記録のない人のときの返事です。管理者でも、公式アカウントをブロックしていると同じ返事になります。ブロックを解除してから、もう一度登録します。
- **「このグループはほかの家族のお知らせ先になっています」と返ってきた:** 同じグループにいる別の家族の管理者が先に登録しています。先の家族が別のグループを登録するか、公式アカウントをグループから外して招待し直してから、登録します。
- **「お知らせ先の登録は、家族のグループ LINE の中で行ってください」と返ってきた:** 1 対 1 のトークで「登録」と送ったときの返事です。家族のグループで送ります。

### ステージングでの手の確かめ（作り手が手で行う）

1. 作り手だけのグループに、ステージングの公式アカウントを招待します。案内とボタンが届きます。
2. 管理者がボタンを押します。登録の返事が届きます。
3. 画面の「家族の設定」に、グループの名前が出ます。
4. 子供のアカウントでグループに「登録」と送ると、「お知らせ先を登録できるのは管理者だけです」と返ります。
5. 公式アカウントをグループから外します。画面を開き直すと、「お知らせ先: 登録されていません」と出ます（管理者のカレンダーの枠の画面には「お知らせ先のグループが登録されていません」が出ます）。

`scripts/smoke-check.sh` は、セッションなしで `GET /v1/family/notification-group` が 401 になることも確かめます（U4 のあとは全 15 件のうちの 1 件）。LINE の join・登録・leave は署名のある Webhook が必要なので、スクリプトでは確かめません。

### テーブルまで前の版に戻すとき（2 回に分ける）

CDK では Data スタックのテーブルを App スタックに渡すため、Data が書き出し、App が取り込みます。1 回の `git revert` で戻すと、Data が先に反映されて、App がまだ使っている書き出しを消そうとし、CloudFormation に断られます。次の 2 回に分けます。

1. まず、App が `NotificationGroups` を使わない形のコミットを `main` に取り込み、反映します。
2. そのあとで、Data から `NotificationGroups` を外すコミットを取り込みます。

U2 の `Invitations` を戻すときも同じ手順です。

- `NotificationGroups` は本番では `RETAIN` なので、戻してもスタックから外れるだけで消えません。もう一度反映すると、新しい空のテーブルができ、前のお知らせ先は引き継がれません。
- `Families.notificationGroupId` に古い値が残っても、管理者がグループで登録し直すと置き換わります。ステージングは `DESTROY` なので、戻すとテーブルは消えますが、同じく登録し直しで置き換わります。

## U4（お手伝いの種類）の反映と運用

### お手伝いの種類の画面の使い方

「家族の設定」の「お手伝いの種類」を押すと、種類の一覧が出ます。管理者は次のことができます。子供は一覧を見るだけで、ボタンは出ません。

- **追加:** 名前（1〜20 文字）、単価（0 円以上の整数）、説明（なくてもかまいません。100 文字まで）を入れて保存します。
- **変更:** 名前・単価・説明を直します。単価を変えても、すでに付いた記録の金額は変わらず、このあとに付く記録から新しい単価になります。
- **使わない／使う:** 「使わない」にすると、新しい割り当てで選べなくなります。過去の記録とお小遣いはそのまま残ります。「使う」で戻せます。
- **消す:** 割り当てに一度も使われていない種類だけ消せます。使われたことがある種類は消せず、自動で「使わない」になります。

名前は、同じ家族の中で重ねられません。1 日に 2 回以上あるお手伝いは、「皿洗い」と「皿洗い（追加分）」のように、別の名前の種類に分けて登録します。同じ名前の「使わない」種類があるときは、新しく登録せず「使う」に戻すか、別の名前にします。

### ステージングでの手の確かめ（作り手が手で行う）

1. 管理者のアカウントで「家族の設定」→「お手伝いの種類」を開き、「皿洗い 100 円」を説明つきで追加します。一覧に「皿洗い　100 円」が出ます。
2. 同じ名前でもう一度追加すると、「皿洗い（追加分）」のように別の名前で登録するよう案内が出て、入力が残ります。
3. 単価に `-1` や `1.5` を入れて保存すると、「単価は 0 円以上の整数で入力してください」と出ます。
4. 「皿洗い」の単価を 120 円に変えます。一覧が 120 円になります。
5. 「使わない」を押して確かめに答えると、一覧の下の「使わない」に移ります。「使う」で戻ります。
6. 「消す」を押して確かめに答えると、一覧からなくなります（U5 以降は、割り当てに使っている種類は消せません）。
7. 子供のアカウントで同じ画面を開くと、一覧だけが見え、ボタンは出ません。
8. PUT・PATCH・DELETE が CloudFront を通って届くことは、上の 4〜6 の操作で確かめられます（`scripts/smoke-check.sh` はセッションなしの 401 だけを確かめます）。

`scripts/smoke-check.sh` は、セッションなしで `GET`・`POST /v1/chore-types` と、`PUT`・`PATCH`・`DELETE /v1/chore-types/{id}` が 401 になることも確かめます（全 23 件。U5・U6・U7 の分は次の節以降）。

### U5 を反映したあとの戻し方（前に進んで直す）

U5 を反映したあとは、`ChoreTypes` のテーブルも U4 のコードも前の版に戻しません。U5 の割り当てが、`ChoreTypes` の種類を使います。戻すと、割り当てが指している種類が消え、お小遣いの内訳が壊れます。`ChoreTypes` は本番では `RETAIN` ですが、スタックから外すと、もう一度反映したときに新しい空のテーブルができ、前の種類は引き継がれません。

問題が起きたときは、U4 を含む新しい修正のコミットを `main` に取り込み、前に進んで直します（U2 の `Invitations`、U3 の `NotificationGroups` のテーブルを戻すときの 2 回に分ける手順も、U5 を反映する前の話です）。

## U5（割り当てとカレンダー）の反映と運用

### カレンダーと割り当ての画面の使い方

家族のメンバーは全員、月のカレンダーを見られます。日を押すと、その日の担当（お手伝いの名前、子供、未・済・×）が出ます。割り当ての入力と、日ごとの担当の変更ができるのは管理者だけです。子供の画面には「割り当てを入力する」と「担当を変える」は出ません。

- **割り当てを入力する:** お手伝いの種類ごとに、子供と曜日を選んで保存します。割り当てを入力できるのは**今月と来月だけ**です（それ以外の月は「割り当てを入力できるのは今月と来月だけです」）。
- **保存したときの担当:** 今月は今日から月末まで、来月は 1 日から月末までの担当ができます。過ぎた日の担当は作られません。
- **保存し直したとき:** 変わるのは、明日以降で「未」の担当だけです。今日の担当、過ぎた日の担当、「済」「×」になった担当は変わりません。割り当てから消した行の「未」の担当は消えます。
- **同じ日の同じ種類に担当が 2 人いるとき:** 「1月4日(月) の皿洗いに担当が 2 人います」のような一覧が出て、保存されません。入力を直してから保存します。
- **日ごとの「担当を変える」:** 日の詳細で、「未」の担当の子供を 1 人選び直せます。「済」「×」の担当と、確定済みの月は変えられません。
- **上書きの確かめ:** 日ごとに変えた担当（や、ほかの人が引き受けた担当）があるまま割り当てを保存し直すと、「次の担当が上書きされます」の一覧（例: 「1月22日 皿洗い: 太郎 → 花子」）が出ます。「この内容で保存する」を押すと保存されます。一覧が出てから内容が変わったときは、もう一度一覧が出ます。
- **先月と同じにする:** 先月の割り当てを入力欄に写します（保存はしません）。「使わない」になった種類は入れず、「使わないお手伝いは入れませんでした」と出ます。先月の割り当てがなければ「先月の割り当てはありません」と出ます。写したあとに内容を見て、保存します。

### 保存の途中で失敗したとき

担当が多いと、保存は何回かに分けて書きます。途中で失敗すると、「保存できませんでした。もう一度保存してください」と出て、一部の担当だけが書き換わっていることがあります。**もう一度保存してください。** 何度保存しても今の割り当てに対して同じ結果にそろいます。手でデータを直す必要はありません。

### ステージングでの手の確かめ（作り手が手で行う）

| #   | 操作                                                                                         | 期待                                                                                            |
| --- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | 管理者でアプリを開く（割り当てのない今月）                                                   | 「この月の割り当てはまだありません」と「割り当てを入力する」が出る                              |
| 2   | 種類ごとに子供と曜日を入れて保存（今月）                                                     | 今日から月末まで担当ができる。過ぎた日は作られない                                              |
| 3   | 来月に切り替えて保存                                                                         | 1 日から月末まで担当ができる                                                                    |
| 4   | 同じ曜日に同じ種類の担当を 2 人入れて保存                                                    | 「担当が 2 人います」の一覧が出て、保存されない                                                 |
| 5   | 保存し直す（子供を変える）                                                                   | 明日以降の「未」だけが変わる。今日と過ぎた日は変わらない                                        |
| 6   | 日の詳細で「担当を変える」から子供を変え、そのあと割り当てを保存し直す                       | 上書きの確かめの一覧が出て、「この内容で保存する」で保存できる                                  |
| 7   | 子供のアカウントで開く                                                                       | カレンダーは見られる。「割り当てを入力する」と「担当を変える」は出ない                          |
| 8   | 管理者で、割り当てに使っている種類を消そうとする（U4 の「消す」）                            | 409 の案内が出て消えない                                                                        |
| 9   | 割り当てに使っていない種類を消す                                                             | 消える                                                                                          |
| 10  | `api` のログを見る                                                                           | `ASSIGNMENT_SAVED` に `dutyCount` などが出る。`REQUEST_END` に `coldStart` が出る。名前は出ない |
| 11  | 速さを測る（コールドスタートを含めて 20 回ずつ）                                             | 95% が 3 秒以内。結果は `build-and-test` の記録に残す                                           |
| 12  | CloudWatch で `Calendar` の `ConsumedWriteCapacityUnits`・`ConsumedReadCapacityUnits` を見る | 確かめの量に見合う。見込みから大きく外れていない                                                |

`scripts/smoke-check.sh` は、セッションなしで `GET`・`PUT /v1/months/{month}/assignment`、`GET /v1/months/{month}/calendar`、`PATCH /v1/duties/{dutyId}` が 401 になることも確かめます（U5 の 4 件。全 23 件）。書き込みはしません。

### コールドスタートの測り方（手 11 の補足）

コールドスタートを含めるには、新しい実行環境を作ります。次のどちらかにします。

- **コードが変わる反映**（ステージングへの配備）をする。
- **数十分以上、要求を送らずに待つ**。

**Lambda の環境変数は書き換えません。** `update-function-configuration --environment` は変数の一覧を丸ごと置き換えるので、`CALENDAR_TABLE` などの既存の変数が消えて壊れます。測りは本番ではやりません（本番にテストデータを入れないため）。`REQUEST_END` の `coldStart` が `true` の要求が、コールドスタートです。

### 費用の確認（最初の請求）

DynamoDB のオンデマンドの読み書きは無料枠の対象外なので、U5 は毎月わずかな金額（見込み約 0.002 ドル）がかかります。「請求額 0 円」が成り立つのは、これが端数の丸めで 0.00 ドルになる前提のときです。次の手順で確かめます。

1. **基準を控える:** U5 を本番に反映する前に、直近の月次の請求の DynamoDB の行（`ap-northeast-1`）の金額を控えます。
2. **量で確かめる:** 本番に反映して 1〜2 週間後と、反映した月の終わりに、CloudWatch で `Calendar`（本番）の `ConsumedWriteCapacityUnits`・`ConsumedReadCapacityUnits` の期間の合計を見ます。書き込み約 1100、読み取り約 7000 ユニット / 月の見込みと比べます。
3. **請求で確かめる:** 反映した最初の月が終わり、請求が確定したあと（翌月の初め）に、Billing の請求書で DynamoDB の行を開き、Cost Explorer で使用タイプ別・日別に見て、手順 1 の控えと比べます。表ごとの内訳は出ないので、増分で見ます。DynamoDB 以外に新しい行がないことも見ます。

結果は、`build-and-test` の記録に残し、次の表に書き足します。判断の目安は、0.00 ドルか増えていなければ前提どおり、増分が 0.01 ドル程度で量が見込みどおりなら丸めの結果（言い方を「ほぼ 0 円」に直すかは作り手が決める）、量が見込みの 10 倍以上か増分が 0.10 ドルを超えるなら原因を調べます。月 1 ドルの Budgets は、別の最後の見張りとして残ります。

| 確かめた日 | 段階（量・請求） | 結果 | 判断 |
| ---------- | ---------------- | ---- | ---- |
| （未実施） |                  |      |      |

### U5 を反映したあとの戻し方（前に進んで直す）

U5 を反映したあとは、`Calendar` のテーブルも U5 のコードも前の版に戻しません。戻すと次のことが起きます。

- U5 以前のコードに戻ると、割り当てに使っている種類を消せてしまい、カレンダーが種類の名前を引けなくなります。
- テーブルを外して作り直すと、`RETAIN` のテーブルは残りますが、新しい空のテーブルが使われ、それまでの担当と割り当てが見えなくなります。U6 以降の記録も同じ状態になります。

問題が起きたときは、修正のコミットを `main` に取り込み、前に進んで直します。**本番の `Calendar` のデータは、手で書き換えません。** 割り当てが壊れたと思ったときは、まず管理者が割り当てを保存し直します。収まらないときは、直す手順をコードとして用意し、プルリクエスト、CI、ステージングでの確認を通してから本番に反映します。

例外として、U5 を本番に反映する前、または本番の `Calendar` に項目が 1 件もないと読み取りだけで確かめられたとき（`aws dynamodb scan --select COUNT --consistent-read` で 0 件）は、U3・U4 と同じく 2 回に分けて戻せます。1 回目に App が `Calendar` を使わない形（`CALENDAR_TABLE`、権限、`AppStackProps` の `calendar`）を反映し、2 回目に Data から `Calendar` を外します。0 件と確かめられないときは「前に進んで直す」にします。ステージングは `DESTROY` なので、テーブルごと作り直せます。

## U6（記録）の反映と運用

U6 は、子供が LINE のリッチメニュー「やった」と画面から、今日（画面は過去の日も）の担当を記録できるようにします。記録すると担当が「済」になり、お手伝いの名前と記録した時刻、そのときの単価を担当に書き写します。配備で足すのは `line` の Lambda の環境変数 2 つ（`CALENDAR_TABLE`・`CHORE_TYPES_TABLE`）と権限 2 文だけで、テーブル・Lambda・索引・指標・アラームは足しません。

### NFCタグから記録する

1. 管理者が「家族の設定」で「NFCタグ用のURLをコピー」を押します。コピーできない端末では表示されたURLを長押しします。
2. タグ書き込みアプリで、コピーした `https://liff.line.me/<LIFF ID>?action=complete` を URL（NDEF URI）として書き込みます。同じ環境では家族や担当にかかわらず全タグで共通です。
3. 子供がスマホでタグを読み、端末の案内に従ってリンクを開きます。日本時間で今日の本人の担当が全部で1件で、かつ未完了なら自動で記録します。複数の日は「済」「×」も件数に含め、残り1件でも本人が選んだものだけ記録します。完了画面には名前、時刻と金額が残ります。

URLを直接開いても同じ動作になります。タグを読んだことや作業場所の証明には使えません。管理者が開くと通常のカレンダーが表示されます。誤って記録した場合は、管理者が日の詳細から取り消せます。

### リッチメニューを設定する（環境ごとに 1 回）

LINE のリッチメニュー（画面の下の「やった」ボタン）は、CDK ではなく `scripts/setup-rich-menu.ts` で設定します。チャネルアクセストークンは、スクリプトが実行時にパラメータストア（`/housework-calendar/<env>/line/channel-access-token`）から読みます。**トークンの値は、コマンドにもファイルにも書きません**（値は `<作り物の値>`）。手元の AWS CLI のプロファイルにそのパラメータを読む権限が要ります。

リポジトリのルートで `npm ci` を実行し、ロック済みの `tsx` をインストールしてから操作するコマンドを選びます。

```bash
node --import tsx scripts/setup-rich-menu.ts --env staging set      # メニューを作って全員に適用する
node --import tsx scripts/setup-rich-menu.ts --env staging get      # 今の設定を確認する
node --import tsx scripts/setup-rich-menu.ts --env staging delete   # 設定を取り消す
```

- **`--env staging|production` は必須です。** 指定がないとスクリプトは止まります（既定で本番を選ばないため）。本番に設定するときは `--env production` にします。
- `set` はメニューを作って全員に適用します。メニューの画像はまだ付かないので、作成後に表示される案内に従い、LINE Developers のコンソールか `POST /v2/bot/richmenu/{id}/content` で画像を登録します。
- ボタンを押すと postback `action=record.list` が LINE から届き、`line` の Lambda が今日の記録できる担当の選択肢を本人にだけ返します。
- スクリプトは Calendar にも ChoreTypes にも触れません（記録のデータは読み書きしません）。

### 返事の速さを測る（NFR7.30。3 秒の目標）

「記録する／やった」を押してから返事が届くまでを、**ステージングで 20 回**測り、95%（20 回中 19 回）が 3 秒以内であることを確かめます。測りは本番ではやりません（本番にテストデータを入れないため）。

1. ステージングのスマホの LINE で、子供のアカウントでリッチメニュー「やった」を押し、選択肢から 1 件を押します。画面録画をしておき、押した瞬間から返事の表示までの時間を読み取ります。
2. コールドスタートを含めるため、数十分以上あけるか、コードが変わる反映をはさんで、新しい実行環境でも測ります。`line` のログの `DUTY_RECORDED` に `durationMs` と `route = line` が出ます（LINE のユーザー ID・表示名は出ません）。
3. 結果は `build-and-test` の記録に残します。3 秒を超える回が多いときだけ、`line` の Lambda のメモリを 256 MB から 512 MB に上げることを検討します（無料枠に収まるかを先に確かめます）。

### ステージングでの手の確かめ（作り手が手で行う）

1. 子供のアカウントでリッチメニュー「やった」を押すと、今日の「未」の担当の選択肢が本人にだけ届きます（グループには何も届きません）。
2. 選択肢から 1 件を押すと「{お手伝い}を記録しました（{時:分}）」が返り、もう一度同じボタンを押しても記録は 1 件のまま、同じ時刻が返ります（二重押しの確かめ）。
3. 管理者のアカウントで「やった」を押すと、「お手伝いの記録は子供のメニューです。記録の修正は画面からできます」だけが返ります。家族に入っていない人には「先に家族に参加してください」だけが返ります。
4. 画面（LIFF）で、子供が自分の今日の「未」の担当の「やった」を押し、「{月}/{日} {お手伝い}を記録しますか」の確認で「記録する」を押すと、「済」に変わります。明日以降・「×」・確定済みの月の担当にはボタンが出ず、理由の文字が出ます。
5. `line` のログに `DUTY_RECORDED` が出ること、LINE への呼び出しが reply だけであることを確かめます。

`scripts/smoke-check.sh` は、セッションなしで `POST /v1/duties/{dutyId}/record` が 401 になることも確かめます（U6 の 1 件。全 23 件）。リッチメニューの押下は署名のある Webhook が要るので、スクリプトでは確かめません。

### U6 を反映したあとの戻し方

U6 を反映したあとは、記録済みの担当（`recordedAt`・`recordedBy`・`unitPrice`）が `Calendar` に残ります。前の版に戻すと `line` の環境変数と権限が消えますが、担当の項目の形は U5 のままなので、記録済みデータは壊れません。U5 と同じく、問題が起きたら修正のコミットを `main` に取り込み、前に進んで直します。**本番の `Calendar` のデータは、手で書き換えません。**

## U7（確認・修正と確定）の反映と運用

U7 は、管理者が日の詳細で担当の状態を直し（取り消す・済にする・やらなかったにする・やらなかったを外す）、カレンダーの月の見出しから月を確定・確定の取り消しができるようにします。**配備で足すものはありません。** テーブル・Lambda・環境変数・権限・指標・アラームは U6 のままで、`infrastructure/lib/` も変えません（`infrastructure/test/u7-review-confirm/stacks.test.ts` が前後で同じことを固定します）。契約の変更は `docs/contract-changes-u7.md` にあります。

### 状態の変更と月の確定の画面の使い方

状態を変える操作と月の確定は、管理者だけができます。子供の画面にはボタンが出ず、API を直接呼んでも 403 になります。

- **状態の変更:** 日の詳細の担当ごとに、状態に合うボタンが出ます。「済」には「取り消す」と「やらなかったにする」、「未」には「済にする」と「やらなかったにする」、「×」には「済にする」と「やらなかったを外す」です。押すと 1 行の確認が出て、「はい」を押すと書かれます（「やめる」なら何もしません）。「取り消す」と「済→×」には「お小遣いの回数から外れます」、「済にする」には「{単価} 円で数えます」が添えられます。
- **取り消したとき:** 担当が「未」に戻り、記録した時刻・記録した人・単価が消えて、お小遣いの回数から外れます。
- **月の確定:** カレンダーの月の見出しの「この月を確定する」を押すと確認が出ます。「未」の担当が残っていると、その件数が添えられます。確定すると「確定済み」と出て、その月の記録・状態の変更・割り当ての変更ができなくなります。
- **確定済みの月のボタン（承認済みの判断）:** 確定済みの月でも、状態変更のボタンは出たままです。押すと「この月は確定済みです」と出て、書き込みはされません。
- **確定の取り消し:** 「確定を取り消す」を押して確認で「はい」を押すと、また変更できるようになります。確定していない月は、月をまたいでも記録・修正できます。
- **別の人が先に変えていたとき:** 古い画面から押すと、断られて読み直されます（「この担当は先に変更されました」など）。もう一度ボタンを押してください。

### 返事の速さを測る（NFR7.33・NFR7.34。3 秒の目標）

「はい」を押してから、カレンダー（または日の詳細）が新しい状態に読み直されて表示されるまでを、**ステージングで 20 回**測り、95%（20 回中 19 回）が 3 秒以内であることを確かめます。測りは本番ではやりません（本番にテストデータを入れないため）。

1. **状態の変更（NFR7.33）:** 取引の項目が最も多い「済にする」（markDone）を代表に測ります。「済にする」は 1 回ごとにその担当が「済」になり同じ担当では測り直せないので、過ぎた日の「未」または「×」の担当を **20 件以上**用意します。データは画面（割り当ての保存、記録）で作り、直接書き換えません。
2. **確定・取り消し（NFR7.34）:** 確定と取り消しを、それぞれ 20 回測ります。記録のない月（行がまだ無い月）への初回の確定も 3 回含めます。
3. **冷たい起動を 10 回以上含める:** 20 回のうち 10 回以上は、新しい実行環境で測ります。`api` のログの `REPORT` の行に `Init Duration` があれば冷たい起動です。作り方は U5 の「コールドスタートの測り方」と同じで（コードが変わる反映をするか、数十分以上待つ）、**Lambda の環境変数は書き換えません。**
4. **時間の読み取り:** スマホまたはパソコンの画面録画（1 秒に 30 コマ以上）から、「はい」を押した瞬間と、新しい状態が出た瞬間の差を読み取ります。失敗した回も 1 回と数え、除きません。
5. サーバー側は `REQUEST_END` の `durationMs` を補助に見ます（95% が 2,000 ミリ秒以内を目安にします）。結果は `build-and-test` の記録に残します。19 回に届かないときは、目標を下げずに原因を調べて直し、新しい 20 回を測り直します。

この測定はまだ行っていません。ステージングで測るまで、3 秒以内は確かめられていません。

### ステージングでの手の確かめ（作り手が手で行う）

1. 管理者で日の詳細を開き、「済」の担当の「取り消す」を押して確認で「はい」を押すと、「未」に変わり、カレンダーが読み直されます。
2. 「未」の担当の「済にする」を押して確認で「はい」を押すと、「済」に変わり、記録した人と時刻が出ます。「やらなかったにする」と「やらなかったを外す」も、それぞれ「×」と「未」に変わります。
3. 子供のアカウントで日の詳細を開くと、状態を変えるボタンが出ません。
4. 「未」が残っている月で「この月を確定する」を押すと、未の件数つきの確認が出て、「はい」で「確定済み」になります。確定済みの月では、記録・状態の変更・割り当ての変更がすべて断られます。
5. 「確定を取り消す」を押すと「確定済み」が消え、また変更できます。記録のない月を確定して取り消しても、うまく動きます。
6. 確定していない先月の担当の状態も変えられます。
7. `api` のログに `DUTY_STATUS_CHANGED`・`MONTH_CONFIRMED_SET` が出ます（`durationMs` つき。名前・単価は出ません）。

`scripts/smoke-check.sh` は、セッションなしで `POST /v1/duties/{dutyId}/status`、`PUT`・`DELETE /v1/months/{month}/confirmation` が 401 になることも確かめます（U7 の 3 件。全 23 件）。`PUT`・`DELETE` が CloudFront を通って `api` に届くことも分かります。書き込みはしません。

### U7 を反映したあとの戻し方

U7 はインフラを変えないので、戻しても消える権限や環境変数はありません。コードの不具合は、`git revert` のコミットを `main` に取り込んで直します（ステージングは自動、本番は手で反映します）。確定済みの月は、画面の「確定を取り消す」で戻せます。**本番の `Calendar` のデータは、手で書き換えません。**

## U8（代わりにやる）の反映と運用

U8 は、子供どうしがお知らせ先のグループで担当を代わる機能です。**配備で足すものはありません。** テーブル・Lambda・環境変数・権限・指標・アラームは U7 のままで、`infrastructure/lib/` も変えません（`infrastructure/test/u8-swap/stacks.test.ts` が前後で同じことを固定します）。契約の変更は `docs/contract-changes-u8.md` にあります。

### 「家事交代」の使い方

- **申し出る:** 子供が、お知らせ先のグループで「家事交代」と送ります（前後の空白は除きます。「代わって」など、ほかの言い方は受け付けません）。自分の今日以降の「未」の担当が、日付の近い順に最大 10 件のボタンで出ます。11 件以上あるときは、近い日の分だけを出すと案内します。
- **担当を選ぶ:** ボタンを押すと、グループに「{名前}が {M}月{D}日 の{お手伝い}を代わってくれる人を探しています」と、「引き受ける」「申し出をやめる」のボタンが出ます。
- **引き受ける:** 別の子供が「引き受ける」を押すと、先着の 1 人だけが担当を引き受けられます。担当の子供が変わり、金額は変わりません。申し出た本人と管理者は引き受けられません。
- **やめる:** 申し出た本人だけが「申し出をやめる」を押せます。
- **自動でなくなるとき:** 担当の子供が変わる・担当が「済」などになる・日が過ぎる・月が確定すると、申し出はなくなります。
- **管理者と 1 対 1:** 管理者が「家事交代」と送ると「代わってもらう申し出は子供だけができます」と返ります。1 対 1 のトークでは、グループで送るよう案内するだけです。
- 返事はすべて reply で、push は使いません（月 200 通の無料枠に数えません）。

### 動作の確かめ

U8 の動作は、スモークチェックでは確かめません（LINE の署名つきの確かめにシークレットが要るため）。`scripts/smoke-check.sh` は U7 のまま**全 23 件**です。ステージングでの手の確かめ 14 件と速さの測り方は `docs/manual-check-u8.md` にあります。**まだ実行していません。**

### フックの並行数と測り直し

月の確定などで担当ごとに呼ばれるフックは、最大 `DUTY_HOOK_CONCURRENCY` 件（4。範囲 2〜5）ずつ並行に動きます。値を変えたら、`docs/manual-check-u8.md` の「確定とフックの測り方」で、確定の時間と `Calendar` のスロットル（0 のはず）を測り直します。

### U8 を反映したあとの戻し方

U8 はインフラを変えないので、戻しても消える権限や環境変数はありません。不具合は `git revert` のコミットを `main` に取り込んで直します。戻すと「家事交代」とボタンは反応しなくなり、引き受けた担当は画面からの担当の変更と同じ状態で残ります。`SWAP#` の項目は前の版から読まれず、無害で残ります。**本番の `Calendar` のデータは、手で書き換えません。**

## U9 お小遣いを見る

母親も子供も、カレンダーの「お小遣い」から家族全員の内訳を開けます。最初は裏側の日本時間の今日の月、前後のボタンで家族が作られた月から翌月まで移れます。済になった担当の単価と回数で毎回計算し、保存した合計は持ちません。自分の行には「（あなた）」が付きます。月の確定はカレンダーで行います。

`GET /v1/months/{month}/allowances` は `YYYY-MM` と完全一致の `current` を受け、成功200だけ `Cache-Control: no-store` を返します。APIにもLINEにも書込の操作は追加しません。U9のあとは反映後のスモークが**全24件**です。

テストは `npx vitest run u9-allowance`。画面のビルドは `npm run build --workspace @housework/frontend` です。ステージングでの [手での確認16件](docs/manual-check-u9.md) は**まだ実行していません**。

### 3秒の確認と見守り

ステージング用公式アカウントと作り手だけの家族を二つ使い、通常の月と、子供5人・種類10件・担当300件の月を通常操作で用意します。入口ごとに20回、冷たい起動10回以上を含め、1秒30コマ以上の画面録画から押してから描画までを読みます。250msの静まりも含め、遅い試行を除外しません。冷たい起動はLambdaの `REPORT` の `Init Duration` と `REQUEST_END.coldStart` で見分けます。設定や環境変数の手変更で冷たい起動を作りません。U9反映後はS1の3秒目標（NFR7.20）も測り直します。

CloudWatch Logs Insights は `api` のロググループを測定期間だけに絞ります。問い合わせは検索した量の従量課金です。次の1〜7を使います（`filter` は `stats` より前）。

```text
# 1 入口の時間
fields @timestamp, path, durationMs, dutyCount, coldStart
| filter event = "REQUEST_END" and path = "/v1/months/:month/allowances"
| stats pct(durationMs, 95) as p95, max(durationMs) as worst, count() as n by coldStart
```

```text
# 2 集計の時間
fields @timestamp, month, dutyCount, childCount, durationMs
| filter event = "ALLOWANCE_COMPUTED"
| stats pct(durationMs, 95) as p95, max(durationMs) as worst, max(dutyCount) as maxDuty, count() as n
```

```text
# 3 異常があった要求
fields @timestamp, familyId, month, anomalyCount, durationMs
| filter event = "ALLOWANCE_COMPUTED" and anomalyCount > 0
| sort @timestamp desc
| limit 50
```

```text
# 4 異常の種類
fields @timestamp, event
| filter event in ["ALLOWANCE_DUTY_WITHOUT_PRICE", "ALLOWANCE_CHORE_TYPE_MISSING", "ALLOWANCE_DUTY_OWNER_NOT_CHILD"]
| stats count() as n by event
```

```text
# 5 失敗
fields @timestamp, event, path, error
| filter event = "REQUEST_ERROR" and path = "/v1/months/:month/allowances"
| sort @timestamp desc
| limit 20
```

```text
# 6 認証や入力の断り
fields @timestamp, event, status, reason
| filter event = "REQUEST_REJECTED" and path = "/v1/months/:month/allowances"
| stats count() as n by status, reason
```

```text
# 7 生の行に名前や金額がないこと
fields @message
| filter event = "ALLOWANCE_COMPUTED"
| sort @timestamp desc
| limit 5
```

DynamoDBの呼出し回数は `AWS/DynamoDB` の `SuccessfulRequestLatency` の `SampleCount` を期間60秒、表×操作ごとの前後差で取ります。Usersの索引は `GlobalSecondaryIndexName=familyId-index` を別に数え、他の操作を止めて一回ずつ1〜2分あけます。通常5回、本人の補いで6回、抜けた子供k人でさらに最大2k回。書込は0回です。請求RRUは回数と同じではなくデータ量にも依存します。

戻すときはU9のコミットをrevertして通常の反映手順を通します。データの移行は不要です。U10が `getAllowances` を使い始めたあとは**U10を先に戻します**。

## 既知の課題

## U10 定時のお知らせと障害メール

毎日16時に全担当の状態つき一覧、翌月初日の午前9時（日本時間）に前月分の全員のお小遣い合計を1通ずつ送ります。管理者は「家族の設定」でお小遣いのまとめ通知をオン・オフできます。未設定の家族はオンです。未登録・担当なし・確定した月の日次通知・子供0人のまとめは正常省略です。0円や負額はそのまま表示します。配信受理後に記録へ保存できなかった場合も、同じ本文・宛先・再試行キーを使い、15分未満/最大3試行で照合します。

配備時はSchedulerとSQS連携が既定で無効です。[有効化・停止と復旧](docs/notification-runbook.md)、[実機確認（未実行）](docs/manual-check-u10.md)、[契約変更](docs/contract-changes-u10.md)を参照してください。検査は `npx vitest run u10-notifications`、既存の全体CIにも含まれます。通知用の公開URLはありません。既存の画面/LINEのスモーク24件を維持します。

費用目標は2環境合計で月100円です。設計の約56円は無料枠と利用量・200円/USD・税等10%の仮定による計画値です。実際の税込み見積もりと無料枠を確認するまで有効化しません。AWS Budgetsの0.50USD通知は請求を強制停止しません。メール購読確認、15分以内の実受信、実LINEの重複受理0回、清掃・復旧・費用の実測はまだ行っていません。

- 本番用の OIDC のロールは `environment:production` で絞っています。「`main` のコミットだけ」は、GitHub の環境の Deployment branches と、`deploy-production.yml` の確かめ（ref が `main` にあること）で守っています。
- ステージングと本番で LINE のチャネルを別にすると、公式アカウントごとに無料で送れるメッセージ数の枠があります。費用 0 円の条件との関係は、要件の段階で確かめてください。
