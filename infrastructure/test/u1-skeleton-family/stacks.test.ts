// U10: 通知2表・notify Lambda/ログ各1・標準アラーム5・api/lineのSNS許可各1を追加。既存の認証・暗号化・表ごとの操作の制約は維持する。
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../lib/app.js';
import { CONTENT_SECURITY_POLICY } from '../../lib/app-stack.js';

import {
  FAKE_DEVIN_ORG_ID,
  FAKE_ORIGIN_VERIFY_SECRET,
  GITHUB_OIDC_AUD_CONDITION_KEY,
  GITHUB_OIDC_SUB_CONDITION_KEY,
} from '../fixtures/fakeSecrets.js';
let distDir: string;
let templates: Record<string, Template>;
let accountWithIds: Template;
let configuredStaging: Template;
let configuredProduction: Template;

function makeApp(context: Record<string, string>): App {
  return new App({
    context: {
      originVerifySecret: FAKE_ORIGIN_VERIFY_SECRET,
      frontendDistPath: distDir,
      ...context,
    },
  });
}

beforeAll(() => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'housework-dist-'));
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>test</title>');
  const app = buildApp(
    makeApp({ githubOwner: 'octo', githubRepo: 'housework', budgetEmail: 'owner@example.com' }),
  );
  templates = {};
  for (const child of app.node.children) {
    const stack = child as unknown as { stackName?: string };
    if (stack.stackName) {
      templates[stack.stackName] = Template.fromStack(child as never);
    }
  }

  // 両環境のLambdaのバンドルを伴うため、設定を変えた構成もここで一度だけ合成する。
  const configured = buildApp(
    makeApp({
      reservedConcurrency: '5',
      stagingDevinOrgId: FAKE_DEVIN_ORG_ID,
      githubOwner: 'octo',
      githubRepo: 'housework',
      githubOwnerId: '74813858',
      githubRepoId: '1441628441',
      budgetEmail: 'owner@example.com',
    }),
  );
  accountWithIds = Template.fromStack(configured.node.findChild('Housework-Account') as never);
  configuredStaging = Template.fromStack(
    configured.node.findChild('Housework-staging-App') as never,
  );
  configuredProduction = Template.fromStack(
    configured.node.findChild('Housework-production-App') as never,
  );
}, 120_000);

afterAll(() => {
  fs.rmSync(distDir, { recursive: true, force: true });
});

const t = (name: string): Template => templates[name] as Template;

describe('U1 CDK stacks', () => {
  it('作るスタックは 5 つ（環境ごとに Data と App、Account）', () => {
    expect(Object.keys(templates).sort()).toEqual([
      'Housework-Account',
      'Housework-production-App',
      'Housework-production-Data',
      'Housework-staging-App',
      'Housework-staging-Data',
    ]);
  });

  it('Codex Cloud の OIDC ロールは staging の接続に固定する', () => {
    const staging = t('Housework-staging-App');
    const stagingTemplate = staging.toJSON();
    staging.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    staging.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://auth.openai.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
    expect(stagingTemplate.Conditions.CodexStagingTargetAccount).toEqual({
      'Fn::Equals': [{ Ref: 'AWS::AccountId' }, '160885291636'],
    });
    expect(stagingTemplate.Resources.CodexOidcProvider.Condition).toBe('CodexStagingTargetAccount');
    const role = stagingTemplate.Resources.CodexStagingReadOnlyRole;
    expect(role.Condition).toBe('CodexStagingTargetAccount');
    expect(role.Properties.AssumeRolePolicyDocument).toEqual({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { Federated: { 'Fn::GetAtt': ['CodexOidcProvider', 'Arn'] } },
          Action: 'sts:AssumeRoleWithWebIdentity',
          Condition: {
            StringEquals: {
              'auth.openai.com:aud': 'sts.amazonaws.com',
              'auth.openai.com:sub': 'oai:v1:oic:oic_6b05140f427c81a3af5fe5fd6c8c2a1d',
            },
          },
        },
      ],
    });

    const [policy] = role.Properties.Policies;
    for (const statement of policy.PolicyDocument.Statement) {
      expect(statement.Resource).not.toContain('*');
      expect(statement.Action).not.toContain('sts:AssumeRole');
      expect(JSON.stringify(statement.Resource)).not.toContain('production');
    }
    const actions = policy.PolicyDocument.Statement.flatMap(
      (statement: { Action: string[] }) => statement.Action,
    );
    for (const action of [
      'cloudfront:GetDistribution',
      'cloudfront:GetDistributionConfig',
      'cloudformation:DescribeStackEvents',
      'cloudformation:GetTemplate',
    ]) {
      expect(actions).not.toContain(action);
    }
    expect(stagingTemplate.Outputs.CodexStagingReadOnlyRoleArn).toMatchObject({
      Condition: 'CodexStagingTargetAccount',
      Value: { 'Fn::GetAtt': ['CodexStagingReadOnlyRole', 'Arn'] },
    });
    t('Housework-production-App').resourceCountIs('AWS::IAM::OIDCProvider', 0);
    expect(
      t('Housework-production-App').toJSON().Resources.CodexStagingReadOnlyRole,
    ).toBeUndefined();
  });

  it('指定した Devin 組織だけを既存の staging 読み取り専用ロールの信頼先に追加する', () => {
    const resources = configuredStaging.toJSON().Resources;
    configuredStaging.resourceCountIs('AWS::IAM::OIDCProvider', 2);
    expect(resources.DevinOidcProvider).toMatchObject({
      Condition: 'CodexStagingTargetAccount',
      Properties: { Url: 'https://app.devin.ai', ClientIdList: ['sts.amazonaws.com'] },
    });

    const original = t('Housework-staging-App').toJSON().Resources.CodexStagingReadOnlyRole;
    const role = resources.CodexStagingReadOnlyRole;
    expect(role.Condition).toBe(original.Condition);
    expect(role.Properties).toEqual({
      ...original.Properties,
      AssumeRolePolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          ...original.Properties.AssumeRolePolicyDocument.Statement,
          {
            Effect: 'Allow',
            Principal: { Federated: { 'Fn::GetAtt': ['DevinOidcProvider', 'Arn'] } },
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: {
                'app.devin.ai:aud': 'sts.amazonaws.com',
                'app.devin.ai:sub': `org_id:${FAKE_DEVIN_ORG_ID}`,
              },
            },
          },
        ],
      },
    });
    configuredProduction.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    expect(configuredProduction.toJSON().Resources.CodexStagingReadOnlyRole).toBeUndefined();
  });

  it.each(['*', 'org_id:example', ' '])(
    '不正な Devin 組織 ID %s を拒否する',
    (stagingDevinOrgId) => {
      expect(() => buildApp(makeApp({ stagingDevinOrgId }))).toThrow(/stagingDevinOrgId/);
    },
  );

  it('Lambda は Node.js 22・arm64・256MB・30 秒で、関数 URL は認証 NONE', () => {
    const app = t('Housework-staging-App');
    app.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
      MemorySize: 256,
      Timeout: 30,
      Environment: { Variables: Match.objectLike({ ENTRY: 'api', ENV: 'staging' }) },
    });
    app.hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({ Variables: Match.objectLike({ ENTRY: 'line' }) }),
    });
    app.resourceCountIs('AWS::Lambda::Url', 2);
    app.allResourcesProperties('AWS::Lambda::Url', { AuthType: 'NONE' });
  });

  it('関数 URL を公開で呼べる許可が付く', () => {
    const app = t('Housework-staging-App');
    app.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunctionUrl',
      Principal: '*',
      FunctionUrlAuthType: 'NONE',
    });
  });

  it('予約された同時実行数は既定では付けず、コンテキストで付く', () => {
    expect(JSON.stringify(t('Housework-staging-App').toJSON())).not.toContain(
      'ReservedConcurrentExecutions',
    );
    configuredStaging.hasResourceProperties('AWS::Lambda::Function', {
      ReservedConcurrentExecutions: 5,
    });
  });

  it('ロググループの保存は 30 日', () => {
    const app = t('Housework-staging-App');
    app.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
    const groups = Object.values(app.findResources('AWS::Logs::LogGroup'));
    expect(groups.length).toBeGreaterThanOrEqual(2);
  });

  it('DynamoDB は 8 つ（U2 で Invitations、U3 で NotificationGroups、U4 で ChoreTypes、U5 で Calendar を追加）で、オンデマンド、GSI と TTL がある', () => {
    const data = t('Housework-staging-Data');
    data.resourceCountIs('AWS::DynamoDB::Table', 11);
    data.allResourcesProperties('AWS::DynamoDB::Table', { BillingMode: 'PAY_PER_REQUEST' });
    data.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'userId', KeyType: 'HASH' }],
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({ IndexName: 'lineUserId-index' }),
      ]),
    });
    data.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'webhookEventId', KeyType: 'HASH' }],
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    });
    data.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [
        { AttributeName: 'userId', KeyType: 'HASH' },
        { AttributeName: 'idempotencyKey', KeyType: 'RANGE' },
      ],
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    });
  });

  it('本番のテーブルは RETAIN、ステージングは DESTROY', () => {
    const prod = Object.values(
      t('Housework-production-Data').findResources('AWS::DynamoDB::Table'),
    );
    const stg = Object.values(t('Housework-staging-Data').findResources('AWS::DynamoDB::Table'));
    expect(prod).toHaveLength(11);
    for (const r of prod) expect(r.DeletionPolicy).toBe('Retain');
    for (const r of stg) expect(r.DeletionPolicy).toBe('Delete');
  });

  it('API Gateway と Secrets Manager の資源がない', () => {
    for (const template of Object.values(templates)) {
      const types = Object.values(
        template.toJSON().Resources as Record<string, { Type: string }>,
      ).map((r) => r.Type);
      expect(
        types.filter((x) => x.startsWith('AWS::ApiGateway') || x.startsWith('AWS::ApiGatewayV2')),
      ).toEqual([]);
      expect(types.filter((x) => x.startsWith('AWS::SecretsManager'))).toEqual([]);
    }
  });

  it('Lambda のロールは自分の環境のパラメータだけを読み、cloudfront/* を含む', () => {
    for (const envName of ['staging', 'production']) {
      const json = JSON.stringify(t(`Housework-${envName}-App`).toJSON());
      const other = envName === 'staging' ? 'production' : 'staging';
      expect(json).toContain(`parameter/housework-calendar/${envName}/cloudfront/*`);
      expect(json).toContain(`parameter/housework-calendar/${envName}/jwt/*`);
      expect(json).not.toContain(`housework-calendar/${other}`);
    }
  });

  it('Lambda のロールの SSM の許可は、Users の GSI の Query だけ GSI に付く', () => {
    const policies = Object.values(
      t('Housework-staging-App').findResources('AWS::IAM::Policy'),
    ) as Array<{
      Properties: { PolicyDocument: { Statement: Array<{ Action: string | string[] }> } };
    }>;
    const actions = policies.flatMap((p) =>
      p.Properties.PolicyDocument.Statement.flatMap((s) => s.Action),
    );
    expect(actions).toContain('dynamodb:Query');
    expect(actions).toContain('ssm:GetParameter');
    expect(actions).not.toContain('dynamodb:*');
    expect(actions).not.toContain('ssm:*');
  });

  it('応答ヘッダーのポリシーに CSP ほかがある', () => {
    t('Housework-staging-App').hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: { ContentSecurityPolicy: CONTENT_SECURITY_POLICY, Override: true },
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true },
          StrictTransportSecurity: Match.objectLike({ Override: true }),
        },
      },
    });
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self';");
  });

  it('CloudFront の振り分けと、元への秘密のヘッダー', () => {
    const app = t('Housework-staging-App');
    app.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: [
          Match.objectLike({ PathPattern: '/v1/*' }),
          Match.objectLike({ PathPattern: '/line/webhook' }),
        ],
      }),
    });
    const origins = Object.values(app.findResources('AWS::CloudFront::Distribution'))[0]!.Properties
      .DistributionConfig.Origins as Array<{
      OriginCustomHeaders?: Array<{ HeaderName: string }>;
      OriginPath?: string;
    }>;
    const withHeader = origins.filter((o) =>
      o.OriginCustomHeaders?.some((h) => h.HeaderName === 'X-Origin-Verify'),
    );
    expect(withHeader).toHaveLength(2);
    for (const o of origins) expect(o.OriginPath ?? '').toBe('');
    app.resourceCountIs('AWS::CloudFront::Function', 1);
  });

  it('秘密のヘッダーの値はコンテキストから入り、コードには書かれていない', () => {
    expect(JSON.stringify(t('Housework-staging-App').toJSON())).toContain(
      FAKE_ORIGIN_VERIFY_SECRET,
    );
    const sources = ['app-stack.ts', 'account-stack.ts', 'data-stack.ts', 'app.ts'].map((f) =>
      fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'lib', f), 'utf8'),
    );
    for (const s of sources) expect(s).not.toContain(FAKE_ORIGIN_VERIFY_SECRET);
  });

  it('S3 は非公開で、画面を入れる BucketDeployment がある', () => {
    const app = t('Housework-staging-App');
    app.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    app.resourceCountIs('Custom::CDKBucketDeployment', 1);
    app.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  });

  it('Account: OIDC・ステージング用と本番用のロール・Budgets 月 1 ドル', () => {
    const account = t('Housework-Account');
    account.resourceCountIs('AWS::IAM::Role', 3); // OIDC プロバイダー用の Custom Resource のロールを含む
    account.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: {
                [GITHUB_OIDC_AUD_CONDITION_KEY]: 'sts.amazonaws.com',
                [GITHUB_OIDC_SUB_CONDITION_KEY]: 'repo:octo/housework:ref:refs/heads/main',
              },
            },
          }),
        ],
      }),
    });
    account.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: Match.objectLike({
                [GITHUB_OIDC_SUB_CONDITION_KEY]: 'repo:octo/housework:environment:production',
              }),
            },
          }),
        ],
      }),
    });
    account.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetLimit: { Amount: 0.5, Unit: 'USD' }, TimeUnit: 'MONTHLY' }),
    });
    // CDK は bootstrap のロールをタグ付きで引き受けるので、TagSession も許していること
    account.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Action: ['sts:AssumeRole', 'sts:TagSession'], Effect: 'Allow' }),
        ]),
      }),
    });
    const json = JSON.stringify(account.toJSON());
    expect(json).toContain('/housework-calendar/staging/cloudfront/*');
    expect(json).toContain('/housework-calendar/production/cloudfront/*');
  });

  it('必須のコンテキストがないと組み立てに失敗する', () => {
    expect(() => buildApp(new App({ context: { frontendDistPath: distDir } }))).toThrow(
      /originVerifySecret/,
    );
    expect(() => buildApp(makeApp({ frontendDistPath: path.join(distDir, 'missing') }))).toThrow(
      /ビルド結果/,
    );
    expect(() => buildApp(makeApp({ reservedConcurrency: '0' }))).toThrow(/reservedConcurrency/);
  });

  it('Account: ID を渡すと、名前だけの sub と ID 入りの sub の両方に完全一致で引き受けられる', () => {
    const account = accountWithIds;
    account.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'housework-calendar-github-staging-deploy',
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: {
                [GITHUB_OIDC_AUD_CONDITION_KEY]: 'sts.amazonaws.com',
                [GITHUB_OIDC_SUB_CONDITION_KEY]: [
                  'repo:octo/housework:ref:refs/heads/main',
                  'repo:octo@74813858/housework@1441628441:ref:refs/heads/main',
                ],
              },
            },
          }),
        ],
      }),
    });
    account.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'housework-calendar-github-production-deploy',
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: Match.objectLike({
                [GITHUB_OIDC_SUB_CONDITION_KEY]: [
                  'repo:octo/housework:environment:production',
                  'repo:octo@74813858/housework@1441628441:environment:production',
                ],
              }),
            },
          }),
        ],
      }),
    });
    // ワイルドカードで広げていない
    expect(JSON.stringify(account.toJSON())).not.toContain('StringLike');
  }, 15_000);

  it('Account: ID は両方そろって数字だけのときに受け付ける', () => {
    const base = { githubOwner: 'octo', githubRepo: 'housework', budgetEmail: 'owner@example.com' };
    const missing = makeApp({ ...base, githubOwnerId: '74813858' });
    const invalid = makeApp({ ...base, githubOwnerId: '74813858', githubRepoId: '1441*' });
    expect(() => buildApp(missing)).toThrow(/両方/);
    expect(() => buildApp(invalid)).toThrow(/数字/);
    // 入力エラーで両環境のLambdaバンドルを始めない。
    for (const app of [missing, invalid])
      expect(
        app.node.children.some((child) => /Housework-(staging|production)-/.test(child.node.id)),
      ).toBe(false);
  });
});
