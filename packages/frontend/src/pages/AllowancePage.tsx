import { Box, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { AdjustmentPage } from './AdjustmentPage';
import { AdjustmentListPage } from './AdjustmentListPage';
import {
  ALLOWANCE_UNCONFIRMED_LABEL,
  ALLOWANCE_EMPTY_THIS_MONTH,
  ALLOWANCE_EMPTY_OTHER_MONTH,
  ALLOWANCE_NO_CHILDREN,
  ALLOWANCE_YOU_SUFFIX,
  ALLOWANCE_LOAD_FAILED_MESSAGE,
  MONTH_CONFIRMED_LABEL,
  MESSAGES,
  formatYen,
  monthOfDate,
  type AllowanceProgress as BonusProgress,
  type Role,
} from '@housework/shared';
import { AllowanceProgress } from '../components/AllowanceProgress';
import { MonthNavigation } from '../components/MonthNavigation';
import { useAllowanceMonth } from '../hooks/useAllowanceMonth';
import type { Authorized } from '../hooks/useSession';
import { colors } from '../theme';

interface Props {
  authorized: Authorized;
  initialMonth?: string;
  currentUserId?: string;
  role?: Role;
  onBack: () => void;
}

function BonusBanner({
  target,
  earned,
  progress,
}: {
  target: number;
  earned: number;
  progress: BonusProgress;
}) {
  const achieved = earned > 0;
  const missed = !achieved && (progress.skipped > 0 || progress.swappedOut > 0);
  const style = achieved
    ? { color: colors.bonusAchievedText, bgcolor: colors.bonusAchievedBackground }
    : missed
      ? { color: colors.disabledText, bgcolor: colors.disabledBackground }
      : { color: colors.bonusChallengeText, bgcolor: colors.bonusChallengeBackground };
  const headline = achieved ? '完全達成ボーナス獲得！' : '完全達成ボーナス';
  const amount = formatYen(achieved ? earned : target);
  const encouragement = achieved
    ? '全部やりきったね！すごい！'
    : missed
      ? '今月は対象外（来月また挑戦しよう！）'
      : progress.todo > 0
        ? `あと${progress.todo}回すべて達成でゲット！`
        : 'ぜんぶ達成してボーナスをゲット！';

  return (
    <Box
      data-testid="bonus-banner"
      sx={{
        ...style,
        mt: 1.5,
        px: 2,
        py: missed ? 1 : 1.5,
        borderRadius: 3,
      }}
    >
      <Typography
        component="h3"
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'baseline',
          columnGap: 0.75,
          rowGap: 0.25,
          fontWeight: 800,
          fontSize: missed ? '1rem' : '1.125rem',
        }}
      >
        <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
          {!missed && <span aria-hidden="true">{achieved ? '🏆 ' : '⭐ '}</span>}
          {headline}
        </Box>{' '}
        <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
          {!missed && '+'}
          {amount}
        </Box>
      </Typography>
      <Typography variant="body2" sx={{ mt: 0.25, textWrap: 'pretty' }}>
        {encouragement}
      </Typography>
    </Box>
  );
}

export function AllowancePage({ authorized, initialMonth, currentUserId, role, onBack }: Props) {
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [listing, setListing] = useState(false);
  const { month, state, range, previous, next, reload } = useAllowanceMonth(
    authorized,
    initialMonth,
  );
  if (listing)
    return (
      <AdjustmentListPage
        key={month}
        authorized={authorized}
        month={month}
        onBack={() => {
          setListing(false);
          reload();
        }}
      />
    );
  if (editing && state.kind === 'ready')
    return (
      <AdjustmentPage
        key={month}
        authorized={authorized}
        month={month}
        children={state.value.allowances
          .filter((c) => c.current)
          .map((c) => ({ userId: c.childUserId, displayName: c.displayName }))}
        onBack={() => {
          setEditing(false);
          reload();
        }}
        onSaved={() => {
          setEditing(false);
          setNotice('保存しました。表示を読み込み直します');
          reload();
        }}
      />
    );
  return (
    <Stack spacing={2} data-testid="allowance-page">
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Button onClick={onBack} data-testid="allowance-back">
          戻る
        </Button>
        {state.kind === 'ready' && (
          <Typography
            variant="body2"
            color={state.value.confirmed ? colors.confirmedText : 'text.secondary'}
          >
            {state.value.confirmed ? MONTH_CONFIRMED_LABEL : ALLOWANCE_UNCONFIRMED_LABEL}
          </Typography>
        )}
      </Stack>
      <MonthNavigation
        page="allowance"
        month={month}
        previous={range && month > range.firstMonth ? previous : undefined}
        next={range && month < range.lastMonth ? next : undefined}
      />
      {notice && <Typography role="status">{notice}</Typography>}
      {state.kind === 'loading' && <Typography role="status">読み込み中…</Typography>}
      {state.kind === 'error' && (
        <Stack role="alert" spacing={1}>
          <Typography>
            {state.reason === 'NOT_FAMILY_MEMBER' ||
            state.reason === 'NOT_FRIEND' ||
            state.reason === 'INVALID_MONTH'
              ? MESSAGES[state.reason]
              : ALLOWANCE_LOAD_FAILED_MESSAGE}
          </Typography>
          <Button onClick={reload} data-testid="allowance-reload">
            読み込み直す
          </Button>
        </Stack>
      )}
      {state.kind === 'ready' && (
        <>
          {state.value.allowances.length === 0 && <Typography>{ALLOWANCE_NO_CHILDREN}</Typography>}
          {state.value.allowances.map((child) => {
            const own = role === 'child' && child.childUserId === currentUserId;
            const earnedBonus = child.perfectCompletionBonus ?? 0;
            const bonusTarget = child.perfectCompletionBonusTarget ?? 0;
            return (
              <Box
                component="section"
                key={child.childUserId}
                sx={{
                  p: 2,
                  borderRadius: 4,
                  fontWeight: own ? 'bold' : undefined,
                  overflowWrap: 'anywhere',
                  border: own
                    ? `2px solid ${colors.primaryMain}`
                    : `1px solid ${colors.disabledBackground}`,
                  bgcolor: colors.backgroundPaper,
                }}
              >
                <Typography
                  component="h2"
                  variant="h6"
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: 0.5,
                    alignItems: 'baseline',
                    fontWeight: 'bold',
                    fontSize: '1.25rem',
                  }}
                >
                  <span>{child.displayName}</span>{' '}
                  <Box component="span" sx={{ color: colors.primaryMain, fontSize: '1.375rem' }}>
                    {formatYen(child.total)}
                    {own && (
                      <Box component="span" sx={{ whiteSpace: 'nowrap', fontSize: '1rem' }}>
                        {ALLOWANCE_YOU_SUFFIX}
                      </Box>
                    )}
                  </Box>
                </Typography>
                {bonusTarget > 0 && (
                  <BonusBanner
                    target={bonusTarget}
                    earned={earnedBonus}
                    progress={child.progress}
                  />
                )}
                {child.progress && (
                  <AllowanceProgress name={child.displayName} progress={child.progress} />
                )}
                <Box
                  sx={{
                    mt: 1.75,
                    pt: 1.25,
                    borderTop: `1px solid ${colors.disabledBackground}`,
                    color: 'text.secondary',
                    fontSize: '1rem',
                    '& ul': { listStyle: 'none', p: 0, m: 0 },
                    '& li + li, & ul + ul': { mt: 0.5 },
                  }}
                >
                  {child.lines.length === 0 &&
                    child.adjustments.length === 0 &&
                    earnedBonus === 0 && (
                      <Typography variant="body2" sx={{ textWrap: 'pretty' }}>
                        {state.value.month === monthOfDate(state.value.today)
                          ? ALLOWANCE_EMPTY_THIS_MONTH
                          : ALLOWANCE_EMPTY_OTHER_MONTH}
                      </Typography>
                    )}
                  {child.lines.length > 0 && (
                    <ul>
                      {child.lines.map((line) => (
                        <li key={`${line.choreTypeId}:${line.unitPrice}`}>
                          {line.choreName} {formatYen(line.unitPrice)} x {line.count}回 ={' '}
                          {formatYen(line.amount)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {child.adjustments.length > 0 && (
                    <ul>
                      {child.adjustments.map((line) => (
                        <li key={line.adjustmentId}>
                          {line.reason} {formatYen(line.amount)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {earnedBonus > 0 && (
                    <ul>
                      <li>完全達成ボーナス {formatYen(earnedBonus)}</li>
                    </ul>
                  )}
                </Box>
              </Box>
            );
          })}
        </>
      )}
      {role === 'admin' && (
        <Box
          sx={{
            display: 'grid',
            gap: 1,
            gridAutoFlow: 'column',
            gridAutoColumns: 'minmax(0, 1fr)',
            '& button': { minWidth: 0, px: 1, fontSize: '0.9375rem' },
          }}
        >
          <Button
            variant="outlined"
            onClick={() => setListing(true)}
            data-testid="allowance-adjustment-list"
          >
            加算・減額の一覧
          </Button>
          {state.kind === 'ready' && !state.value.confirmed && (
            <Button
              variant="contained"
              disableElevation
              onClick={() => setEditing(true)}
              data-testid="allowance-adjustments"
            >
              加算・減額
            </Button>
          )}
        </Box>
      )}
    </Stack>
  );
}
