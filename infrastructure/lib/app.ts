import * as fs from 'node:fs';
import * as path from 'node:path';
import { App, Tags } from 'aws-cdk-lib';
import { AccountStack } from './account-stack.js';
import { AppStack } from './app-stack.js';
import { DataStack } from './data-stack.js';
import { ENV_NAMES, REGION } from './env.js';

const DEFAULT_FRONTEND_DIST = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'packages',
  'frontend',
  'dist',
);

function requireContext(app: App, key: string): string {
  const value: unknown = app.node.tryGetContext(key);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`CDK のコンテキスト ${key} が必要です（例: -c ${key}=...）`);
  }
  return value;
}

/** コンテキストの値。数字で渡されても文字列にそろえる。なければ undefined */
function optionalContextString(app: App, key: string): string | undefined {
  const value: unknown = app.node.tryGetContext(key);
  if (value === undefined || value === '') return undefined;
  return String(value);
}

/** 4 つのスタックと、あれば Housework-Account を組み立てる。bin/app.ts とテストが使う */
export function buildApp(app: App = new App()): App {
  const account = process.env.CDK_DEFAULT_ACCOUNT;
  const env = { account, region: REGION };
  Tags.of(app).add('application', 'gengen0719:housework-calendar');

  const originVerifySecret = requireContext(app, 'originVerifySecret');
  const frontendDistPath: string =
    (app.node.tryGetContext('frontendDistPath') as string | undefined) ?? DEFAULT_FRONTEND_DIST;
  if (!fs.existsSync(frontendDistPath)) {
    throw new Error(
      `画面のビルド結果がありません: ${frontendDistPath}（先に packages/frontend をビルドしてください）`,
    );
  }

  const devinOrgId = optionalContextString(app, 'stagingDevinOrgId');
  if (devinOrgId !== undefined && !/^[a-zA-Z0-9_-]+$/.test(devinOrgId)) {
    throw new Error('stagingDevinOrgId には Devin の組織 ID だけを指定してください');
  }

  const rawConcurrency: unknown = app.node.tryGetContext('reservedConcurrency');
  const reservedConcurrency =
    rawConcurrency === undefined || rawConcurrency === '' ? undefined : Number(rawConcurrency);
  if (
    reservedConcurrency !== undefined &&
    (!Number.isInteger(reservedConcurrency) || reservedConcurrency < 1)
  ) {
    throw new Error('reservedConcurrency は 1 以上の整数にしてください');
  }

  // 不正なアカウント設定はLambdaのバンドルより前に検出する。
  const githubOwner: unknown = app.node.tryGetContext('githubOwner');
  const githubRepo: unknown = app.node.tryGetContext('githubRepo');
  const budgetEmail: unknown = app.node.tryGetContext('budgetEmail');
  const githubOwnerId = optionalContextString(app, 'githubOwnerId');
  const githubRepoId = optionalContextString(app, 'githubRepoId');
  if (
    typeof githubOwner === 'string' &&
    typeof githubRepo === 'string' &&
    typeof budgetEmail === 'string'
  ) {
    const accountStack = new AccountStack(app, 'Housework-Account', {
      env,
      githubOwner,
      githubRepo,
      githubOwnerId,
      githubRepoId,
      budgetEmail,
    });
    Tags.of(accountStack).add('environment', 'production');
    Tags.of(accountStack.stagingRole).add('environment', 'develop');
  }

  for (const envName of ENV_NAMES) {
    const data = new DataStack(app, `Housework-${envName}-Data`, { env, envName });
    const application = new AppStack(app, `Housework-${envName}-App`, {
      env,
      envName,
      devinOrgId: envName === 'staging' ? devinOrgId : undefined,
      users: data.users,
      families: data.families,
      processedLineEvents: data.processedLineEvents,
      requestRecords: data.requestRecords,
      invitations: data.invitations,
      notificationGroups: data.notificationGroups,
      choreTypes: data.choreTypes,
      calendar: data.calendar,
      notificationDispatches: data.notificationDispatches,
      notificationPayloads: data.notificationPayloads,
      adjustments: data.adjustments,
      backupsEnabled:
        optionalContextString(app, `${envName}BackupsEnabled`) === undefined
          ? undefined
          : optionalContextString(app, `${envName}BackupsEnabled`) === 'true',
      notificationsEnabled:
        app.node.tryGetContext(`${envName}NotificationsEnabled`) === true ||
        app.node.tryGetContext(`${envName}NotificationsEnabled`) === 'true',
      notificationEmail: optionalContextString(app, `${envName}NotificationEmail`),
      notificationChecksPassed:
        app.node.tryGetContext(`${envName}NotificationChecksPassed`) === true ||
        app.node.tryGetContext(`${envName}NotificationChecksPassed`) === 'true',
      notificationBudgetVerified:
        app.node.tryGetContext(`${envName}NotificationBudgetVerified`) === true ||
        app.node.tryGetContext(`${envName}NotificationBudgetVerified`) === 'true',
      notificationEstimatedJpy: Number(
        app.node.tryGetContext(`${envName}NotificationEstimatedJpy`),
      ),
      originVerifySecret,
      frontendDistPath,
      reservedConcurrency,
    });
    const environment = envName === 'staging' ? 'develop' : envName;
    Tags.of(data).add('environment', environment);
    Tags.of(application).add('environment', environment);
  }

  return app;
}
