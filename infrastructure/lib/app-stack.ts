import * as path from 'node:path';
import { ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import type * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';
import { addCodexStagingReadOnly } from './codex-staging-read-only.js';
import { ssmPrefix, type EnvName } from './env.js';
import { NotificationConstruct } from './notification-construct.js';

/**
 * 応答ヘッダーの CSP。MUI（emotion）が内側のスタイルを使うため style-src に
 * 'unsafe-inline' を許す（承認済みの逸脱）。script-src は厳しいまま。
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://api.line.me https://access.line.me",
  "img-src 'self' data: https://profile.line-scdn.net",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** 画面の道（拡張子のない道）を /index.html に書き換える。/v1/ と /line/ は触らない */
export const SPA_REWRITE_FUNCTION_CODE = `function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri.indexOf('/v1/') === 0 || uri.indexOf('/line/') === 0) {
    return request;
  }
  if (uri.lastIndexOf('.') > uri.lastIndexOf('/')) {
    return request;
  }
  request.uri = '/index.html';
  return request;
}
`;

export interface AppStackProps extends StackProps {
  envName: EnvName;
  devinOrgId?: string;
  users: dynamodb.ITable;
  families: dynamodb.ITable;
  processedLineEvents: dynamodb.ITable;
  requestRecords: dynamodb.ITable;
  invitations: dynamodb.ITable;
  notificationGroups: dynamodb.ITable;
  choreTypes: dynamodb.ITable;
  calendar: dynamodb.ITable;
  notificationDispatches: dynamodb.ITable;
  notificationPayloads: dynamodb.ITable;
  adjustments: dynamodb.ITable;
  backupsEnabled?: boolean;
  notificationsEnabled?: boolean;
  notificationEmail?: string;
  notificationChecksPassed?: boolean;
  notificationBudgetVerified?: boolean;
  notificationEstimatedJpy?: number;
  /** CloudFront が元に付ける秘密のヘッダー `X-Origin-Verify` の値（CDK のコンテキストから） */
  originVerifySecret: string;
  /** ビルド済みの画面（packages/frontend/dist）のあるフォルダ */
  frontendDistPath: string;
  /** 関数ごとの予約された同時実行数。未指定なら予約しない（新しいアカウントの枠が 10 でも反映できる） */
  reservedConcurrency?: number;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ENTRIES_DIR = path.join(REPO_ROOT, 'packages', 'backend', 'src', 'entries');
const LOCK_FILE = path.join(REPO_ROOT, 'package-lock.json');

/** `Housework-<env>-App`: Lambda、CloudFront、S3、権限、ログ */
export class AppStack extends Stack {
  readonly distribution: cloudfront.Distribution;
  readonly apiFunction: nodejs.NodejsFunction;
  readonly lineFunction: nodejs.NodejsFunction;

  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);

    const { envName } = props;
    const prefix = ssmPrefix(envName);
    const paramArn = (suffix: string): string =>
      this.formatArn({
        service: 'ssm',
        resource: 'parameter',
        resourceName: `${prefix.slice(1)}/${suffix}`,
        arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
      });

    const api = this.createFunction('Api', 'api', props, {
      SSM_PREFIX: prefix,
      USERS_TABLE: props.users.tableName,
      FAMILIES_TABLE: props.families.tableName,
      REQUEST_RECORDS_TABLE: props.requestRecords.tableName,
      ADJUSTMENTS_TABLE: props.adjustments.tableName,
      INVITATIONS_TABLE: props.invitations.tableName,
      NOTIFICATION_GROUPS_TABLE: props.notificationGroups.tableName,
      CHORE_TYPES_TABLE: props.choreTypes.tableName,
      CALENDAR_TABLE: props.calendar.tableName,
      ENV: envName,
      ENTRY: 'api',
    });
    this.apiFunction = api.fn;
    const familyDeletionDlq = this.createFamilyPurgeWorker(props);
    this.lineFunction = this.createFunction('Line', 'line', props, {
      SSM_PREFIX: prefix,
      USERS_TABLE: props.users.tableName,
      FAMILIES_TABLE: props.families.tableName,
      PROCESSED_LINE_EVENTS_TABLE: props.processedLineEvents.tableName,
      NOTIFICATION_GROUPS_TABLE: props.notificationGroups.tableName,
      // U6: line から Calendar・ChoreTypes を読み書きするための環境変数（テーブル名。秘密ではない）
      CALENDAR_TABLE: props.calendar.tableName,
      CHORE_TYPES_TABLE: props.choreTypes.tableName,
      ENV: envName,
      ENTRY: 'line',
    }).fn;

    // 使えない招待を開こうとした回数（濫用の目安。アラームは U10）。データのない時間は 0
    new logs.MetricFilter(this, 'InvitationInvalidMetricFilter', {
      logGroup: api.logGroup,
      metricNamespace: `Housework/${envName}`,
      metricName: 'InvitationInvalidCount',
      filterPattern: logs.FilterPattern.literal(
        '{ $.event = "INVITATION_REJECTED" && $.reason = "INVITATION_INVALID" }',
      ),
      metricValue: '1',
      defaultValue: 0,
    });

    // --- 権限（自分の環境のテーブルとパラメータだけ） ---
    const usersIndexArn = `${props.users.tableArn}/index/lineUserId-index`;
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [props.users.tableArn],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [usersIndexArn],
      }),
    );
    // U2: 作り直し・参加の取引で使う操作（Families は Update と ConditionCheck を足す）
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [props.families.tableArn],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
        resources: [props.requestRecords.tableArn],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [props.invitations.tableArn],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [`${props.users.tableArn}/index/familyId-index`],
      }),
    );
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
        resources: [props.users.tableArn],
      }),
    );
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [usersIndexArn],
      }),
    );
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:DeleteItem',
        ],
        resources: [props.processedLineEvents.tableArn],
      }),
    );
    // U3: お知らせ先の登録・解除（TransactWriteItems は項目ごとの Put/Update/Delete の許可で確かめられる）。
    // ConditionCheck は使わないので ConditionCheckItem は足さない
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
        resources: [props.notificationGroups.tableArn],
      }),
    );
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
        resources: [props.families.tableArn],
      }),
    );
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [props.notificationGroups.tableArn],
      }),
    );

    // U4: お手伝いの種類（api だけ。Scan は足さない。line には足さない）。
    // ConditionCheckItem は U5 で足した（割り当ての保存の取引で「使う」の確かめに使う）
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:Query',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:DeleteItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [props.choreTypes.tableArn],
      }),
    );

    // U5: 割り当てと日ごとの担当（api だけ。Scan・BatchGetItem・BatchWriteItem は足さない。索引なし。line には U6 で足す）
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:Query',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:DeleteItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [props.calendar.tableArn],
      }),
    );

    // U6: line から記録するための Calendar への権限（新しい文 1 つ。索引の ARN は含めない）。
    // 取引は UpdateItem（担当）＋ ConditionCheck（月の状態）で確かめる。
    // PutItem・DeleteItem・Scan・BatchGetItem・BatchWriteItem は足さない（担当を作る・消すのは api（U5）だけ。NFR4.64）
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:Query',
          'dynamodb:UpdateItem',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [props.calendar.tableArn],
      }),
    );

    // U6: line が ChoreTypes を読むための権限（新しい文 1 つ。読むだけ）。
    // 種類の名前の取得（GetItem・Query）と、取引での単価の確かめ（ConditionCheck）に使う。
    // Scan・PutItem・DeleteItem・UpdateItem は足さない（NFR4.64）
    this.lineFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:ConditionCheckItem'],
        resources: [props.choreTypes.tableArn],
      }),
    );

    const grantParameters = (fn: nodejs.NodejsFunction, suffixes: string[]): void => {
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['ssm:GetParameter', 'ssm:GetParameters'],
          resources: suffixes.map((s) => paramArn(s)),
        }),
      );
      // SecureString の復号（AWS 管理の SSM 用のキー。SSM 経由に限る）
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['kms:Decrypt'],
          resources: ['*'],
          conditions: {
            StringEquals: { 'kms:ViaService': `ssm.${this.region}.amazonaws.com` },
          },
        }),
      );
    };
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
        resources: [props.adjustments.tableArn],
      }),
    );
    grantParameters(this.apiFunction, ['jwt/*', 'line/*', 'cloudfront/*']);
    grantParameters(this.lineFunction, ['line/*', 'cloudfront/*']);

    new NotificationConstruct(this, 'Notifications', {
      ...props,
      familyDeletionDlq,
      api: this.apiFunction,
      line: this.lineFunction,
    });

    // --- 関数 URL（認証 NONE。公開で呼べる許可は CDK が付ける。秘密のヘッダーで守る） ---
    const apiUrl = this.apiFunction.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });
    const lineUrl = this.lineFunction.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });

    // --- S3（非公開）と CloudFront ---
    const bucket = new s3.Bucket(this, 'WebBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: { contentSecurityPolicy: CONTENT_SECURITY_POLICY, override: true },
        contentTypeOptions: { override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(730),
          includeSubdomains: true,
          override: true,
        },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
      },
    });

    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      code: cloudfront.FunctionCode.fromInline(SPA_REWRITE_FUNCTION_CODE),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    });

    const originVerifyHeaders = { 'X-Origin-Verify': props.originVerifySecret };
    const apiBehavior: cloudfront.BehaviorOptions = {
      origin: new origins.FunctionUrlOrigin(apiUrl, { customHeaders: originVerifyHeaders }),
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      responseHeadersPolicy: securityHeaders,
    };
    const lineBehavior: cloudfront.BehaviorOptions = {
      ...apiBehavior,
      origin: new origins.FunctionUrlOrigin(lineUrl, { customHeaders: originVerifyHeaders }),
    };

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      defaultRootObject: 'index.html',
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [
          { function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        '/v1/*': apiBehavior,
        '/line/webhook': lineBehavior,
      },
    });

    new s3deploy.BucketDeployment(this, 'WebDeployment', {
      sources: [s3deploy.Source.asset(props.frontendDistPath)],
      destinationBucket: bucket,
      distribution: this.distribution,
      distributionPaths: ['/*'],
    });

    if (envName === 'staging') {
      addCodexStagingReadOnly(
        this,
        bucket,
        this.distribution,
        securityHeaders,
        spaRewrite,
        props.devinOrgId,
      );
    }

    new CfnOutput(this, 'DistributionDomain', { value: this.distribution.distributionDomainName });
    new CfnOutput(this, 'ApiFunctionUrl', { value: apiUrl.url });
  }

  private createFamilyPurgeWorker(props: AppStackProps) {
    const dlq = new sqs.Queue(this, 'FamilyDeletionDLQ', {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
    });
    const queue = new sqs.Queue(this, 'FamilyDeletionQueue', {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      // 受付API（最大30秒）の終了後も、実行中の操作が終わるまで最低60秒待つ。
      deliveryDelay: Duration.seconds(90),
      visibilityTimeout: Duration.seconds(660),
      retentionPeriod: Duration.days(4),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 10 },
    });
    this.apiFunction.addEnvironment('FAMILY_DELETION_QUEUE_URL', queue.queueUrl);
    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['sqs:SendMessage'],
        resources: [queue.queueArn],
      }),
    );

    const worker = new nodejs.NodejsFunction(this, 'FamilyPurge', {
      entry: path.join(ENTRIES_DIR, 'purgeFamilies.ts'),
      handler: 'handler',
      depsLockFilePath: LOCK_FILE,
      projectRoot: REPO_ROOT,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: Duration.seconds(110),
      memorySize: 256,
      logGroup: new logs.LogGroup(this, 'FamilyPurgeLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      environment: {
        USERS_TABLE: props.users.tableName,
        FAMILIES_TABLE: props.families.tableName,
        REQUEST_RECORDS_TABLE: props.requestRecords.tableName,
        ADJUSTMENTS_TABLE: props.adjustments.tableName,
        INVITATIONS_TABLE: props.invitations.tableName,
        NOTIFICATION_GROUPS_TABLE: props.notificationGroups.tableName,
        CHORE_TYPES_TABLE: props.choreTypes.tableName,
        CALENDAR_TABLE: props.calendar.tableName,
        NOTIFICATION_DISPATCHES_TABLE: props.notificationDispatches.tableName,
        NOTIFICATION_PAYLOADS_TABLE: props.notificationPayloads.tableName,
      },
      bundling: {
        minify: true,
        target: 'node22',
        format: nodejs.OutputFormat.CJS,
        bundleAwsSDK: true,
      },
    });
    const partitions = [props.calendar, props.choreTypes, props.adjustments];
    const shared = [
      props.users,
      props.requestRecords,
      props.invitations,
      props.notificationGroups,
      props.notificationDispatches,
    ];
    const grant = (operation: string, resources: string[]) =>
      worker.addToRolePolicy(
        new iam.PolicyStatement({ actions: ['dynamodb:' + operation], resources }),
      );
    grant('GetItem', [props.families.tableArn]);
    grant(
      'Query',
      partitions.map((t) => t.tableArn),
    );
    grant(
      'Scan',
      shared.map((t) => t.tableArn),
    );
    grant(
      'DeleteItem',
      [...partitions, ...shared, props.families, props.notificationPayloads].map((t) => t.tableArn),
    );
    grant('UpdateItem', [props.notificationDispatches.tableArn]);
    worker.addEventSource(
      new sources.SqsEventSource(queue, { batchSize: 1, enabled: true, maxConcurrency: 2 }),
    );
    return dlq;
  }

  private createFunction(
    logicalId: string,
    entry: 'api' | 'line',
    props: AppStackProps,
    environment: Record<string, string>,
  ): { fn: nodejs.NodejsFunction; logGroup: logs.LogGroup } {
    const logGroup = new logs.LogGroup(this, `${logicalId}LogGroup`, {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const fn = new nodejs.NodejsFunction(this, `${logicalId}Function`, {
      entry: path.join(ENTRIES_DIR, `${entry}.ts`),
      handler: 'handler',
      depsLockFilePath: LOCK_FILE,
      projectRoot: REPO_ROOT,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(30),
      reservedConcurrentExecutions: props.reservedConcurrency,
      logGroup,
      environment,
      bundling: {
        minify: true,
        target: 'node22',
        format: nodejs.OutputFormat.CJS,
        bundleAwsSDK: true,
      },
    });
    return { fn, logGroup };
  }
}
