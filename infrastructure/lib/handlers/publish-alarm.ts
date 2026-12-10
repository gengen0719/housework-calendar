import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';

const sns = new SNSClient({});

export async function handler(event: { alarmData: { alarmName: string } }): Promise<void> {
  await sns.send(
    new PublishCommand({
      TopicArn: process.env.ALERT_TOPIC_ARN,
      Subject: `CloudWatch: ${event.alarmData.alarmName}`.slice(0, 99),
      Message: JSON.stringify(event),
    }),
  );
}
