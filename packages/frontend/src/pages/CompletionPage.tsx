import { useCallback, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import {
  formatYen,
  getMessage,
  jstDateOf,
  type Duty,
  type SelectableDuty,
  type TodayRecordableList,
} from '@housework/shared';
import { ApiFailure, getTodayDuties, recordTodayDuty } from '../api/client';
import { formatTimeJst, longDayLabel } from '../calendar/format';
import type { Authorized } from '../hooks/useSession';

type View =
  | { kind: 'loading' }
  | { kind: 'choose'; list: TodayRecordableList }
  | { kind: 'recording'; name: string }
  | { kind: 'done'; duty: Duty }
  | { kind: 'error'; message: string };

interface Props {
  authorized: Authorized;
  onCalendar: () => void;
}

function label(duty: Pick<Duty, 'choreName' | 'adhoc'>): string {
  return duty.adhoc ? `${duty.choreName}（臨時）` : duty.choreName;
}

function failure(error: unknown): View {
  if (error instanceof ApiFailure && error.status > 0 && error.status < 500) {
    return { kind: 'error', message: getMessage(error.reason) };
  }
  return { kind: 'error', message: '通信できませんでした。今日の記録を確認してください。' };
}

export function CompletionPage({ authorized, onCalendar }: Props) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  const record = useCallback(
    async (choice: SelectableDuty) => {
      setView({ kind: 'recording', name: label(choice) });
      try {
        const duty = await authorized((token) => recordTodayDuty(token, choice));
        setView({ kind: 'done', duty });
      } catch (error) {
        setView(failure(error));
      }
    },
    [authorized],
  );

  useEffect(() => {
    let active = true;
    void authorized(getTodayDuties).then(
      (list) => {
        if (!active) return;
        const [first] = list.selectable;
        // 済・×も担当の総数に含める。通信失敗後の確認やバックグラウンドでは自動記録しない。
        if (
          attempt === 0 &&
          !document.hidden &&
          first &&
          list.selectable.length === 1 &&
          list.notSelectable.length === 0
        ) {
          void record(first);
        } else {
          setView({ kind: 'choose', list });
        }
      },
      (error) => active && setView(failure(error)),
    );
    return () => {
      active = false;
    };
  }, [authorized, attempt, record]);

  const busy = view.kind === 'loading' || view.kind === 'recording';
  const targetDate =
    view.kind === 'choose' ? view.list.date : view.kind === 'done' ? view.duty.date : undefined;
  const previousDayLabel =
    targetDate && targetDate < jstDateOf(new Date()) ? longDayLabel(targetDate) : undefined;
  return (
    <Stack
      component="main"
      spacing={3}
      sx={{ maxWidth: 440, mx: 'auto', pt: 3, textAlign: 'center' }}
    >
      <Typography component="h1" variant="h6">
        {previousDayLabel ? `前日（${previousDayLabel}）のお手伝い` : '今日のお手伝い'}
      </Typography>
      {busy && (
        <Stack role="status" spacing={2} sx={{ alignItems: 'center' }}>
          <CircularProgress aria-hidden />
          <Typography>
            {view.kind === 'recording' ? `${view.name}を記録中…` : '担当を確認中…'}
          </Typography>
        </Stack>
      )}
      {view.kind === 'done' && <Receipt duty={view.duty} />}
      {view.kind === 'choose' && (
        <Choices list={view.list} previousDayLabel={previousDayLabel} onRecord={record} />
      )}
      {view.kind === 'error' && (
        <Stack spacing={2}>
          <Typography role="alert" color="error">
            {view.message}
          </Typography>
          <Button
            variant="contained"
            onClick={() => {
              setView({ kind: 'loading' });
              setAttempt((count) => count + 1);
            }}
          >
            今日の記録を確認する
          </Button>
        </Stack>
      )}
      {!busy && (
        <Button variant="outlined" onClick={onCalendar}>
          カレンダーを見る
        </Button>
      )}
    </Stack>
  );
}

function Receipt({ duty }: { duty: Duty }) {
  return (
    <Paper variant="outlined" role="status" sx={{ p: 3, borderRadius: 4 }}>
      <Stack spacing={2} sx={{ alignItems: 'center' }}>
        <Box
          aria-hidden
          sx={{
            display: 'grid',
            placeItems: 'center',
            width: 72,
            height: 72,
            borderRadius: '50%',
            bgcolor: 'primary.main',
            color: 'primary.contrastText',
          }}
        >
          <svg width="44" height="44" viewBox="0 0 44 44" fill="none">
            <path
              d="M9 22l9 9 17-19"
              stroke="currentColor"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Box>
        <Typography component="h2" variant="h5" sx={{ fontWeight: 'bold' }}>
          お手伝い完了！
        </Typography>
        <Typography color="text.secondary">
          {longDayLabel(duty.date)} {duty.recordedAt && formatTimeJst(duty.recordedAt)}
        </Typography>
        <Typography variant="h6" component="p">
          {label(duty)}
        </Typography>
        {duty.unitPrice !== null && (
          <Typography variant="h4" component="p" color="primary" sx={{ fontWeight: 'bold' }}>
            ＋{formatYen(duty.unitPrice)}
          </Typography>
        )}
        <Typography>おつかれさまでした！</Typography>
      </Stack>
    </Paper>
  );
}

function Choices({
  list,
  previousDayLabel,
  onRecord,
}: {
  list: TodayRecordableList;
  previousDayLabel?: string;
  onRecord: (choice: SelectableDuty) => void;
}) {
  const { selectable, notSelectable } = list;
  const emptyLabel = previousDayLabel
    ? `${previousDayLabel}は担当のお手伝いがありません`
    : '今日は担当のお手伝いがありません';
  return (
    <Stack spacing={2}>
      {selectable.length > 0 ? (
        <>
          <Typography>終わったお手伝いをタップすると記録します。</Typography>
          {selectable.map((choice) => (
            <Button
              key={choice.dutyId}
              variant="contained"
              size="large"
              sx={{ py: 2 }}
              onClick={() => onRecord(choice)}
            >
              {label(choice)}を完了
            </Button>
          ))}
        </>
      ) : (
        <Typography role="status">
          {notSelectable.length ? '未完了のお手伝いはありません' : emptyLabel}
        </Typography>
      )}
      {notSelectable.map((item) => (
        <Typography
          key={`${item.adhoc ? 'adhoc' : 'regular'}:${item.choreName}`}
          color="text.secondary"
        >
          {label(item)}{' '}
          {item.status === 'done' ? `完了済み ${item.recordedTime ?? ''}` : '対象外（×）'}
        </Typography>
      ))}
    </Stack>
  );
}
