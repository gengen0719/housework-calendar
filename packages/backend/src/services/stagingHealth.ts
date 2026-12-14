import { GetMetricStatisticsCommand, type CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { requireEnv } from '../lib/config';
import { failureCode } from '../lib/notificationFailure';
import { logger } from '../lib/logger';

interface Check {
  target: string;
  namespace: string;
  dimension?: [string, string];
  metric: string;
  threshold?: number;
  minutes?: number;
}

function checks(): Check[] {
  const result: Check[] = [];
  for (const [target, variable] of [
    ['api', 'MONITOR_API_FUNCTION'],
    ['line', 'MONITOR_LINE_FUNCTION'],
    ['notify', 'AWS_LAMBDA_FUNCTION_NAME'],
  ] as const) {
    const dimension: [string, string] = ['FunctionName', requireEnv(variable)];
    const fn = { target, namespace: 'AWS/Lambda', dimension };
    result.push({ ...fn, metric: 'Throttles' }, { ...fn, metric: 'Duration', threshold: 25000 });
    if (target !== 'notify') result.push({ ...fn, metric: 'Url5xxCount' });
  }
  for (const metric of ['ReadThrottleEvents', 'WriteThrottleEvents']) {
    result.push({
      target: 'calendar',
      namespace: 'AWS/DynamoDB',
      dimension: ['TableName', requireEnv('CALENDAR_TABLE')],
      metric,
    });
  }
  result.push(
    {
      target: 'alerts',
      namespace: 'AWS/SNS',
      dimension: ['TopicName', requireEnv('MONITOR_ALERT_TOPIC')],
      metric: 'NumberOfNotificationsFailed',
    },
    {
      target: 'invitation',
      namespace: 'Housework/staging',
      metric: 'InvitationInvalidCount',
      minutes: 60,
      threshold: 21,
    },
  );
  return result;
}

// 完了した分だけを集計。疎な指標の欠測は0、取得エラーは監視異常とする。
async function evaluate(client: CloudWatchClient, check: Check, end: number): Promise<boolean> {
  const { target, namespace, dimension, metric, minutes = 5, threshold = 1 } = check;
  const statistic = metric === 'Duration' ? 'Maximum' : 'Sum';
  try {
    const { Datapoints = [] } = await client.send(
      new GetMetricStatisticsCommand({
        Namespace: namespace,
        MetricName: metric,
        Dimensions: dimension ? [{ Name: dimension[0], Value: dimension[1] }] : [],
        Period: 60,
        Statistics: [statistic],
        StartTime: new Date(end - minutes * 60000),
        EndTime: new Date(end),
      }),
      { abortSignal: AbortSignal.timeout(3000) },
    );
    const value =
      statistic === 'Maximum'
        ? Math.max(0, ...Datapoints.map((p) => p.Maximum ?? 0))
        : Datapoints.reduce((sum, p) => sum + (p.Sum ?? 0), 0);
    if (value < threshold) return true;
    logger.warn({ event: 'STAGING_HEALTH_BREACH', target, metric, value, minutes, threshold });
  } catch (error) {
    logger.error({
      event: 'STAGING_HEALTH_READ_FAILED',
      target,
      metric,
      errorCode: failureCode(error),
    });
  }
  return false;
}

export async function stagingHealthy(client: CloudWatchClient, now: number): Promise<boolean> {
  if (process.env.ENV !== 'staging') return true;
  const end = Math.floor(now / 60000) * 60000;
  const results = await Promise.all(checks().map((check) => evaluate(client, check, end)));
  const healthy = results.every(Boolean);
  if (end % 300000 === 0)
    logger.info({ event: 'STAGING_HEALTH_CHECK', healthy, checked: results.length });
  return healthy;
}
