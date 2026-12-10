import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { handler } from '../../lib/handlers/publish-alarm';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/client-sns', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aws-sdk/client-sns')>()),
  SNSClient: class {
    send = send;
  },
}));

const topicArn = 'arn:aws:sns:ap-northeast-1:123456789012:alert';
const event = { alarmData: { alarmName: 'ApiErrors', state: { value: 'ALARM' } } };

beforeEach(() => {
  send.mockReset().mockResolvedValue({});
  vi.stubEnv('ALERT_TOPIC_ARN', topicArn);
});
afterEach(() => vi.unstubAllEnvs());

it('CloudWatch アラームの内容を通知トピックに発行する', async () => {
  await handler(event);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0].input).toEqual({
    TopicArn: topicArn,
    Subject: 'CloudWatch: ApiErrors',
    Message: JSON.stringify(event),
  });
});

it('SNS への発行失敗を Lambda に返して再試行できるようにする', async () => {
  const error = new Error('Publish failed');
  send.mockRejectedValueOnce(error);
  await expect(handler(event)).rejects.toBe(error);
});
