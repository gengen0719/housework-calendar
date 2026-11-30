import { describe, expect, it } from 'vitest';
import {
  parseTrigger,
  notificationWindow,
  fromScheduledTime,
} from '../../src/services/notificationTime';
describe('通知の時刻', () => {
  it.each(['2027-01-31', '2027-04-30', '2027-02-28', '2028-02-29', '2027-12-31'])(
    '月末%sを受け付ける',
    (targetDate) => {
      expect(parseTrigger({ kind: 'monthlySummary', targetDate })).toEqual({
        kind: 'monthlySummary',
        targetDate,
      });
    },
  );
  it.each([
    '2027-01-30',
    '2027-04-29',
    '2028-02-28',
    '2027-12-30',
    '2027-02-29',
    '2027-13-01',
    'abc',
  ])('不正な月末%sを拒否', (targetDate) => {
    expect(() => parseTrigger({ kind: 'monthlySummary', targetDate })).toThrow();
  });
  it.each([-1, 0, 1, 899999, 900000, 900001])('予定との差%sミリ秒を分類', (offset) => {
    const t = parseTrigger({ kind: 'dailyReminder', targetDate: '2027-01-31' });
    const start = Date.parse('2027-01-31T07:00:00Z');
    expect(notificationWindow(t, new Date(start + offset)).status).toBe(
      offset < 0 ? 'early' : offset >= 900000 ? 'expired' : 'active',
    );
  });
  it.each([
    ['2028-01-01T00:00:00Z', '2027-12-31'],
    ['2027-03-01T00:00:00Z', '2027-02-28'],
    ['2028-03-01T00:00:00Z', '2028-02-29'],
  ])('配信日%sの前月末%sを対象にする', (scheduledTime, targetDate) => {
    const trigger = { kind: 'monthlySummary' as const, targetDate };
    const scheduledAt = Date.parse(scheduledTime);
    expect(fromScheduledTime(trigger.kind, scheduledTime)).toEqual({ ...trigger, scheduledAt });
    expect(notificationWindow(trigger, new Date(scheduledAt - 1)).status).toBe('early');
    expect(notificationWindow(trigger, new Date(scheduledAt)).status).toBe('active');
    expect(notificationWindow(trigger, new Date(scheduledAt + 900000)).status).toBe('expired');
  });
  it.each(['2027-12-31T12:00:00Z', '2028-01-02T00:00:00Z'])('初日以外は正常省略', (time) => {
    expect(fromScheduledTime('monthlySummary', time)).toBeUndefined();
  });
  it.each([-1, 0, 899999, 900000])('変更後の予定時刻との差%sミリ秒を分類', (offset) => {
    const scheduledTime = '2027-01-30T15:30:00Z';
    const scheduledAt = Date.parse(scheduledTime);
    const trigger = fromScheduledTime('dailyReminder', scheduledTime)!;
    expect(trigger.targetDate).toBe('2027-01-31');
    expect(notificationWindow(trigger, new Date(scheduledAt + offset))).toEqual({
      scheduledAt,
      expiresAt: scheduledAt + 900000,
      status: offset < 0 ? 'early' : offset >= 900000 ? 'expired' : 'active',
    });
  });
  it.each([
    null,
    {},
    { kind: 'backup', targetDate: '2027-01-31' },
    { kind: 'dailyReminder', targetDate: 3 },
  ])('不正な形を拒否', (value) => {
    expect(() => parseTrigger(value)).toThrow();
  });
});
