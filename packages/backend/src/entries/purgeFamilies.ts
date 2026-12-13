import type { SQSRecord } from 'aws-lambda';
import { failureCode } from '../lib/notificationFailure';
import { purgeFamily } from '../repositories/familyDeletionRepository';
import { deletionJob } from '../services/familyDeletionQueue';

// 1件ずつ配信。失敗をLambdaに伝えてSQSで再試行し、本文はログに出さない。
export async function handler(event: { Records: Pick<SQSRecord, 'body'>[] }) {
  for (const record of event.Records) {
    try {
      const { familyId, requestId } = deletionJob.parse(JSON.parse(record.body));
      await purgeFamily(familyId, requestId);
    } catch (error) {
      throw new Error(`FAMILY_DELETION_FAILED ${failureCode(error)}`);
    }
  }
}
