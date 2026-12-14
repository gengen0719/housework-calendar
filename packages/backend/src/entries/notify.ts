import type { SQSEvent, SQSBatchResponse } from 'aws-lambda';
import {
  COMPLETION_CHECK_DELAY_MS,
  parseTrigger,
  fromScheduledTime,
  configuredScheduledTime,
} from '../services/notificationTime';
import {
  dispatchFamily,
  dispatchTrigger,
  type DispatchOptions,
  type TriggerStage,
} from '../services/notificationService';
import { parseJob, defer } from '../services/notificationQueueService';
import { completeRunFamily } from '../repositories/notificationRepository';
import { operationalAlert } from '../services/operationalAlertService';
import {
  operationalKey,
  watchdog,
  checkCompletion,
  checkStagingHealth,
  auditCompletionChecks,
  WatchdogFailure,
  cleanup,
  backup,
} from '../services/notificationMaintenanceService';
import { requireEnv } from '../lib/config';
import { failureCode } from '../lib/notificationFailure';
import { logger } from '../lib/logger';

export async function handler(event: unknown): Promise<SQSBatchResponse | void> {
  const backupOnly =
    event !== null &&
    typeof event === 'object' &&
    Object.keys(event).join(',') === 'operation' &&
    (event as { operation?: unknown }).operation === 'backup';
  if (backupOnly) {
    if ((process.env.BACKUPS_ENABLED ?? process.env.NOTIFICATIONS_ENABLED) !== 'true')
      throw new Error('BACKUPS_DISABLED');
    try {
      await backup(Date.now());
      return;
    } catch {
      await operationalAlert('notify', 'backup');
      throw new Error('NOTIFY_ENTRY_FAILED');
    }
  }
  if (process.env.NOTIFICATIONS_ENABLED !== 'true') throw new Error('NOTIFICATIONS_DISABLED');
  let operation = 'unknown';
  let stage:
    | TriggerStage
    | 'input'
    | 'environment'
    | 'operationalKey'
    | 'watchdog'
    | 'cleanup'
    | 'stagingHealth'
    | 'checkCompletion' = 'input';
  let kind: 'dailyReminder' | 'monthlySummary' | undefined;
  let targetDate: string | undefined;
  try {
    if (event && typeof event === 'object' && 'Records' in event) {
      operation = 'sqs';
      const records = (event as SQSEvent).Records;
      if (!Array.isArray(records) || records.length !== 1) throw new Error('INVALID_BATCH');
      const failures: { itemIdentifier: string }[] = [];
      for (const record of records) {
        try {
          if (
            record.eventSource !== 'aws:sqs' ||
            record.eventSourceARN !== requireEnv('NOTIFICATION_QUEUE_ARN')
          )
            throw new Error('INVALID_SOURCE');
          const job = parseJob(JSON.parse(record.body));
          const options: DispatchOptions = {
            env: requireEnv('ENV'),
            operationalKey: await operationalKey(),
          };
          const result = await dispatchFamily(job, options);
          if (result.outcome === 'retry') {
            await defer(record.receiptHandle, result.at, Date.now());
            failures.push({ itemIdentifier: record.messageId });
          } else await completeRunFamily(job, job.familyId);
        } catch {
          await operationalAlert('notify', 'internal');
          failures.push({ itemIdentifier: record.messageId });
        }
      }
      return { batchItemFailures: failures };
    }
    if (!event || typeof event !== 'object') throw new Error('INVALID_EVENT');
    const input = event as Record<string, unknown>;
    if (input.operation === 'watchdog') {
      operation = stage = 'watchdog';
      await watchdog(Date.now());
      return;
    }
    if (input.operation === 'stagingHealth' && process.env.ENV === 'staging') {
      operation = stage = 'stagingHealth';
      const scheduledAt =
        typeof input.scheduledTime === 'string' ? Date.parse(input.scheduledTime) : Number.NaN;
      if (!Number.isFinite(scheduledAt)) throw new Error('INVALID_EVENT');
      await checkStagingHealth(scheduledAt);
      return;
    }
    if (input.operation === 'cleanup') {
      operation = stage = 'cleanup';
      await cleanup(Date.now());
      if (input.scheduledTime !== undefined) {
        const cleanupAt =
          typeof input.scheduledTime === 'string' ? Date.parse(input.scheduledTime) : Number.NaN;
        if (!Number.isFinite(cleanupAt)) throw new Error('INVALID_EVENT');
        await auditCompletionChecks(cleanupAt);
      }
      return;
    }
    if (input.kind === 'dailyReminder' || input.kind === 'monthlySummary') kind = input.kind;
    let trigger;
    if (input.operation === 'scheduled' || input.operation === 'checkCompletion') {
      operation = input.operation;
      if (
        Object.keys(input).sort().join(',') !== 'kind,operation,scheduledTime' ||
        (input.kind !== 'dailyReminder' && input.kind !== 'monthlySummary') ||
        typeof input.scheduledTime !== 'string'
      )
        throw new Error('INVALID_EVENT');
      if (operation === 'checkCompletion') {
        stage = 'checkCompletion';
        const checkAt = Date.parse(input.scheduledTime);
        if (!Number.isFinite(checkAt)) throw new Error('INVALID_EVENT');
        const checkTrigger = fromScheduledTime(
          input.kind,
          new Date(checkAt - COMPLETION_CHECK_DELAY_MS).toISOString(),
        );
        if (checkTrigger) {
          targetDate = checkTrigger.targetDate;
          await checkCompletion(checkTrigger, checkAt);
        }
        return;
      }
      trigger = fromScheduledTime(input.kind, input.scheduledTime);
      if (!trigger) return;
    } else {
      operation = 'direct';
      const direct = parseTrigger(input);
      trigger = { ...direct, scheduledAt: Date.parse(configuredScheduledTime(direct)) };
    }
    targetDate = trigger.targetDate;
    stage = 'environment';
    const env = requireEnv('ENV');
    stage = 'operationalKey';
    const key = await operationalKey();
    await dispatchTrigger(trigger, { env, operationalKey: key }, (dispatchStage) => {
      stage = dispatchStage;
    });
  } catch (error) {
    logger.error({
      event: 'NOTIFY_ENTRY_DIAGNOSTIC',
      operation,
      stage,
      kind,
      targetDate,
      errorCode: failureCode(error),
      ...(error instanceof WatchdogFailure
        ? { watchdogStage: error.stage, causeCode: error.causeCode }
        : {}),
    });
    await operationalAlert(
      'notify',
      operation === 'watchdog' || operation === 'stagingHealth' ? 'internal' : 'invalid',
    );
    throw new Error('NOTIFY_ENTRY_FAILED');
  }
}
