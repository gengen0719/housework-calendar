import { jstDateOf, type NotificationTrigger } from '@housework/shared';
export const COMPLETION_CHECK_DELAY_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function parseTrigger(value: unknown): NotificationTrigger {
  if (!value || typeof value !== 'object') throw new Error('INVALID_NOTIFICATION');
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).sort().join(',') !== 'kind,targetDate' ||
    !['dailyReminder', 'monthlySummary'].includes(String(input.kind)) ||
    typeof input.targetDate !== 'string' ||
    !DATE.test(input.targetDate)
  )
    throw new Error('INVALID_NOTIFICATION');
  const date = new Date(`${input.targetDate}T00:00:00+09:00`);
  if (!Number.isFinite(date.getTime()) || jstDateOf(date) !== input.targetDate)
    throw new Error('INVALID_NOTIFICATION');
  if (
    input.kind === 'monthlySummary' &&
    jstDateOf(new Date(date.getTime() + DAY_MS)).slice(0, 7) === input.targetDate.slice(0, 7)
  )
    throw new Error('NOT_MONTH_END');
  return { kind: input.kind as NotificationTrigger['kind'], targetDate: input.targetDate };
}
export function configuredScheduledTime({ kind, targetDate }: NotificationTrigger): string {
  const time =
    kind === 'dailyReminder'
      ? (process.env.NOTIFICATION_DAILY_TIME ?? '16:00')
      : (process.env.NOTIFICATION_MONTHLY_TIME ?? '09:00');
  const deliveryDate =
    kind === 'dailyReminder'
      ? targetDate
      : jstDateOf(new Date(Date.parse(`${targetDate}T00:00:00+09:00`) + DAY_MS));
  return `${deliveryDate}T${time}:00+09:00`;
}

export interface NotificationTiming {
  scheduledAt?: number;
}

export function notificationWindow(trigger: NotificationTrigger & NotificationTiming, now: Date) {
  const scheduledAt = trigger.scheduledAt ?? Date.parse(configuredScheduledTime(trigger));
  const expiresAt = scheduledAt + 15 * 60 * 1000;
  return {
    scheduledAt,
    expiresAt,
    status:
      now.getTime() < scheduledAt
        ? ('early' as const)
        : now.getTime() >= expiresAt
          ? ('expired' as const)
          : ('active' as const),
  };
}
/** Schedulerだけのアダプター。月次通知の対象日は、配信日の前月末。 */
export function fromScheduledTime(
  kind: NotificationTrigger['kind'],
  scheduledTime: string,
): (NotificationTrigger & { scheduledAt: number }) | undefined {
  const instant = new Date(scheduledTime);
  if (!Number.isFinite(instant.getTime())) throw new Error('INVALID_EVENT');
  const deliveryDate = jstDateOf(instant);
  if (kind === 'monthlySummary' && !deliveryDate.endsWith('-01')) return undefined;
  const targetDate =
    kind === 'monthlySummary' ? jstDateOf(new Date(instant.getTime() - DAY_MS)) : deliveryDate;
  return { ...parseTrigger({ kind, targetDate }), scheduledAt: instant.getTime() };
}
