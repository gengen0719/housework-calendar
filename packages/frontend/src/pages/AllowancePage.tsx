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
  type Role,
} from '@housework/shared';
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
      <Button onClick={onBack} data-testid="allowance-back" sx={{ alignSelf: 'flex-start' }}>
        戻る
      </Button>
      <MonthNavigation
        page="allowance"
        month={month}
        previous={range && month > range.firstMonth ? previous : undefined}
        next={range && month < range.lastMonth ? next : undefined}
      />
      {notice && <Typography role="status">{notice}</Typography>}
      {role === 'admin' && (
        <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
          <Button
            variant="outlined"
            onClick={() => setListing(true)}
            data-testid="allowance-adjustment-list"
          >
            加算・減額の一覧
          </Button>
          {state.kind === 'ready' && !state.value.confirmed && (
            <Button
              variant="outlined"
              onClick={() => setEditing(true)}
              data-testid="allowance-adjustments"
            >
              加算・減額
            </Button>
          )}
        </Stack>
      )}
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
          <Typography>
            {state.value.confirmed ? MONTH_CONFIRMED_LABEL : ALLOWANCE_UNCONFIRMED_LABEL}
          </Typography>
          {state.value.allowances.length === 0 && <Typography>{ALLOWANCE_NO_CHILDREN}</Typography>}
          {state.value.allowances.map((child) => {
            const own = role === 'child' && child.childUserId === currentUserId;
            return (
              <Box
                component="section"
                key={child.childUserId}
                sx={{
                  p: 2,
                  borderRadius: 2,
                  overflowWrap: 'anywhere',
                  border: own ? `2px solid ${colors.primaryMain}` : undefined,
                  fontWeight: own ? 'bold' : undefined,
                  bgcolor: colors.backgroundPaper,
                }}
              >
                <Typography
                  component="h2"
                  variant="h6"
                  sx={{ fontWeight: 'bold', fontSize: '1.25rem' }}
                >
                  {child.displayName}{' '}
                  <Box component="span" sx={{ display: 'inline-block' }}>
                    {formatYen(child.total)}
                    {own ? ALLOWANCE_YOU_SUFFIX : ''}
                  </Box>
                </Typography>
                {child.lines.length === 0 && child.adjustments.length === 0 && (
                  <Typography>
                    {state.value.month === monthOfDate(state.value.today)
                      ? ALLOWANCE_EMPTY_THIS_MONTH
                      : ALLOWANCE_EMPTY_OTHER_MONTH}
                  </Typography>
                )}
                {child.lines.length > 0 && (
                  <Box component="ul" sx={{ pl: 2.5, my: 1 }}>
                    {child.lines.map((line) => (
                      <li key={`${line.choreTypeId}:${line.unitPrice}`}>
                        {line.choreName} {formatYen(line.unitPrice)} x {line.count}回 ={' '}
                        {formatYen(line.amount)}
                      </li>
                    ))}
                  </Box>
                )}
                {child.adjustments.length > 0 && (
                  <Box component="ul" sx={{ pl: 2.5, my: 1 }}>
                    {child.adjustments.map((line) => (
                      <li key={line.adjustmentId}>
                        {line.reason} {formatYen(line.amount)}
                      </li>
                    ))}
                  </Box>
                )}
              </Box>
            );
          })}
        </>
      )}
    </Stack>
  );
}
