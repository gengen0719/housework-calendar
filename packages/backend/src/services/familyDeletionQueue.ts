import { randomUUID } from 'node:crypto';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { requireEnv } from '../lib/config';

const sqs = new SQSClient({});
export const deletionJob = z.strictObject({
  familyId: z.string().min(1),
  requestId: z.uuid(),
});

// キューの遅延はAPIのタイムアウトより長い。送信後に受付が失敗しても、
// Families に同じ依頼IDがなければ処理しない。再送・DLQからの再投入でもIDを維持する。
export async function enqueueFamilyDeletion(familyId: string): Promise<string> {
  const job = { familyId, requestId: randomUUID() };
  await sqs.send(
    new SendMessageCommand({
      QueueUrl: requireEnv('FAMILY_DELETION_QUEUE_URL'),
      MessageBody: JSON.stringify(job),
    }),
    { abortSignal: AbortSignal.timeout(5000) },
  );
  return job.requestId;
}
