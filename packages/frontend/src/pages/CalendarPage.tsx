import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  ListItemButton,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material';
import {
  MESSAGES,
  MONTH_CONFIRMED_LABEL,
  getMessage,
  NOTIFICATION_GROUP_HOWTO,
  NO_ASSIGNMENT_MESSAGE,
  NO_DUTY_LABEL,
  datesOfMonth,
  isEditableMonth,
  type Duty,
  type MonthCalendar,
  type Role,
} from '@housework/shared';
import { ApiFailure, confirmMonth, unconfirmMonth } from '../api/client';
import { STATUS_LABEL, childName, dayLabel, monthHeading } from '../calendar/format';
import { DutyRecordAction } from '../components/DutyRecordAction';
import { MonthNavigation } from '../components/MonthNavigation';
import { MonthConfirmDialog } from '../components/MonthConfirmDialog';
import { useMonthCalendar } from '../hooks/useMonthCalendar';
import type { NotificationGroupState } from '../hooks/useNotificationGroup';
import type { Authorized } from '../hooks/useSession';
import { colors } from '../theme';
import { DayDetail } from './DayDetail';
import { ErrorRetry } from './ErrorRetry';

// 割り当ての画面は、使うときだけ読み込む（NFR1.x のバンドルの大きさ）
const AssignmentPage = lazy(() =>
  import('./AssignmentPage').then((m) => ({ default: m.AssignmentPage })),
);

const STATUS_COLOR = {
  todo: colors.statusTodo,
  done: colors.statusDone,
  skipped: colors.statusSkipped,
} as const;

interface Props {
  familyName: string;
  authorized: Authorized;
  /** いまログインしている利用者の ID（子供は自分の担当だけ記録できる。U6） */
  currentUserId?: string;
  /** 「家族の設定」へ進む（U2）。渡さなければボタンは出さない */
  onOpenSettings?: (month: string) => void;
  initialMonth?: string;
  onOpenAllowance?: (month: string) => void;
  /** 自分の役割とお知らせ先の読み込み結果（U3）。管理者で、お知らせ先がないと分かったときだけ登録の案内を出す */
  role?: Role;
  notificationGroup?: NotificationGroupState;
}

/** 日ごとの縦のカレンダー（BR1.10、BR6.11〜BR6.16）。今日の位置や今月・来月の判断は、応答の today だけを使う。 */
export function CalendarPage({
  familyName,
  authorized,
  currentUserId,
  initialMonth,
  onOpenSettings,
  onOpenAllowance,
  role,
  notificationGroup,
}: Props) {
  const { month, state, previous, next, reload, refresh, replace } = useMonthCalendar(
    authorized,
    initialMonth,
  );
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const isAdmin = role === 'admin';
  const canChangeAssignment =
    state.kind === 'ready' &&
    state.value.hasAssignment &&
    isAdmin &&
    !state.value.confirmed &&
    isEditableMonth(month, state.value.today);
  const [confirming, setConfirming] = useState<'confirm' | 'unconfirm' | undefined>(undefined);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined);

  /** 月の確定・取り消し（U7。F3、F4）。成功したら確定の表示を先に更新してから読み直す */
  async function submitMonthConfirmation(action: 'confirm' | 'unconfirm') {
    if (state.kind !== 'ready') return;
    const shown = state.value;
    setConfirmBusy(true);
    setConfirmError(undefined);
    try {
      await authorized((token) =>
        action === 'confirm'
          ? confirmMonth(token, shown.month)
          : unconfirmMonth(token, shown.month),
      );
      setConfirming(undefined);
      replace({ ...shown, confirmed: action === 'confirm' });
      refresh();
    } catch (e) {
      setConfirming(undefined);
      setConfirmError(getMessage(e instanceof ApiFailure ? e.reason : 'INTERNAL'));
    } finally {
      setConfirmBusy(false);
    }
  }

  function move(go: () => void) {
    setMenuAnchor(null);
    setSelectedDate(undefined);
    setConfirming(undefined);
    setConfirmError(undefined);
    go();
  }

  function renderBody() {
    if (state.kind === 'loading') {
      return (
        <div role="status" data-testid="calendar-loading">
          <CircularProgress aria-hidden />
          <Typography>読み込み中…</Typography>
        </div>
      );
    }
    if (state.kind === 'error') return <ErrorRetry onRetry={reload} />;
    const calendar = state.value;
    const canEdit = isAdmin && !calendar.confirmed && isEditableMonth(month, calendar.today);
    return (
      <>
        {canEdit && !calendar.hasAssignment && (
          <Button
            variant="outlined"
            onClick={() => setEditing(true)}
            sx={{ alignSelf: 'flex-start' }}
            data-testid="enter-assignment-button"
          >
            割り当てを入力する
          </Button>
        )}
        {!calendar.hasAssignment && (
          <Typography data-testid="no-assignment-message">{NO_ASSIGNMENT_MESSAGE}</Typography>
        )}
        {
          <DayList
            key={calendar.month}
            calendar={calendar}
            selectedDate={selectedDate}
            isAdmin={isAdmin}
            currentUserId={currentUserId}
            authorized={authorized}
            onSelect={(date) => setSelectedDate((current) => (current === date ? undefined : date))}
            onChanged={(duty) =>
              replace({
                ...calendar,
                duties: calendar.duties.map((d) => (d.dutyId === duty.dutyId ? duty : d)),
              })
            }
            onRefresh={refresh}
          />
        }
      </>
    );
  }

  // 入力中は月の移動や確定で未保存の割り当てを失わないようにする。
  if (editing && state.kind === 'ready') {
    return (
      <Suspense fallback={<CircularProgress aria-label="読み込み中" />}>
        <AssignmentPage
          month={month}
          calendar={state.value}
          authorized={authorized}
          onSaved={(saved) => {
            replace(saved);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </Suspense>
    );
  }

  return (
    <Stack spacing={2} data-testid="calendar-page">
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
        <Typography
          component="h1"
          variant="h5"
          data-testid="family-name"
          sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {familyName}
        </Typography>
        <IconButton
          id="family-menu-button"
          aria-label="家族のメニュー"
          aria-haspopup="menu"
          aria-expanded={Boolean(menuAnchor)}
          aria-controls={menuAnchor ? 'family-menu' : undefined}
          data-testid="family-menu-button"
          sx={{ flexShrink: 0 }}
          onClick={(event) => setMenuAnchor(menuAnchor ? null : event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setMenuAnchor(event.currentTarget);
            }
          }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </IconButton>
      </Stack>
      <Menu
        id="family-menu"
        anchorEl={menuAnchor}
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
        slotProps={{ list: { 'aria-labelledby': 'family-menu-button' } }}
      >
        {onOpenSettings && (
          <MenuItem
            data-testid="open-settings-button"
            onClick={() => {
              setMenuAnchor(null);
              onOpenSettings(month);
            }}
          >
            家族の設定
          </MenuItem>
        )}
        {canChangeAssignment && (
          <MenuItem
            data-testid="edit-assignment-button"
            onClick={() => {
              setMenuAnchor(null);
              setEditing(true);
            }}
          >
            割り当てを変える
          </MenuItem>
        )}
      </Menu>
      {/* 子供には出さない（BR4.11）。子供の画面は API も呼ばない（App が管理者のときだけ読む） */}
      {role === 'admin' &&
        notificationGroup?.kind === 'ready' &&
        notificationGroup.value === null && (
          <Alert severity="info" role="status" data-testid="notification-group-hint">
            <Box component="details">
              <Box
                component="summary"
                sx={{ minHeight: 44, cursor: 'pointer', fontWeight: 'bold' }}
              >
                {MESSAGES.NOTIFICATION_GROUP_NOT_REGISTERED}（登録方法）
              </Box>
              <Typography sx={{ mt: 1 }}>{NOTIFICATION_GROUP_HOWTO}</Typography>
            </Box>
          </Alert>
        )}
      <MonthNavigation
        page="calendar"
        month={month}
        previous={() => move(previous)}
        next={() => move(next)}
      />
      {state.kind === 'ready' && state.value.confirmed && (
        <Typography
          sx={{ color: colors.confirmedText, fontWeight: 'bold' }}
          data-testid="confirmed-label"
        >
          {MONTH_CONFIRMED_LABEL}
        </Typography>
      )}
      {onOpenAllowance && (
        <Button
          variant={state.kind === 'ready' && state.value.confirmed ? 'contained' : 'outlined'}
          disabled={state.kind !== 'ready'}
          onClick={() => {
            if (state.kind === 'ready') onOpenAllowance(state.value.month);
          }}
          data-testid="open-allowance-button"
        >
          この月のお小遣いを確認
        </Button>
      )}
      {isAdmin && state.kind === 'ready' && confirming && (
        <MonthConfirmDialog
          preview={{
            month: monthHeading(state.value.month),
            action: confirming,
            // 未の件数は、読み込み済みのカレンダーの担当から数える（新しい API は足さない。BR8.10）
            ...(confirming === 'confirm'
              ? { todoCount: state.value.duties.filter((d) => d.status === 'todo').length }
              : {}),
          }}
          busy={confirmBusy}
          onConfirm={() => void submitMonthConfirmation(confirming)}
          onCancel={() => setConfirming(undefined)}
        />
      )}
      {renderBody()}
      {isAdmin && state.kind === 'ready' && (
        <Stack spacing={1} sx={{ alignItems: 'flex-start' }} data-testid="month-confirm-area">
          {state.value.confirmed ? (
            <Button
              variant="contained"
              onClick={() => setConfirming('unconfirm')}
              data-testid="month-unconfirm-button"
              sx={{
                bgcolor: colors.reviewRevertButton,
                color: colors.reviewRevertButtonText,
              }}
            >
              確定を取り消す
            </Button>
          ) : (
            <Button
              variant="contained"
              onClick={() => setConfirming('confirm')}
              data-testid="month-confirm-button"
              sx={{
                bgcolor: colors.reviewActionButton,
                color: colors.reviewActionButtonText,
              }}
            >
              この月を確定する
            </Button>
          )}
          {confirmError && (
            <Typography color="error" role="alert" data-testid="month-confirm-error">
              {confirmError}
            </Typography>
          )}
        </Stack>
      )}
    </Stack>
  );
}

interface DayListProps {
  calendar: MonthCalendar;
  selectedDate: string | undefined;
  isAdmin: boolean;
  currentUserId?: string;
  authorized: Authorized;
  onSelect: (date: string) => void;
  onChanged: (duty: Duty) => void;
  onRefresh: () => void;
}

function DayList({
  calendar,
  selectedDate,
  isAdmin,
  currentUserId,
  authorized,
  onSelect,
  onChanged,
  onRefresh,
}: DayListProps) {
  const [expandedMonth, setExpandedMonth] = useState<string>();
  const pastExpanded = expandedMonth === calendar.month;
  const dates = datesOfMonth(calendar.month);
  const pastDates = dates.filter((date) => date < calendar.today);
  const visibleDates = pastExpanded ? dates : dates.filter((date) => date >= calendar.today);
  const byDate = useMemo(() => {
    const map = new Map<string, Duty[]>();
    for (const duty of calendar.duties) map.set(duty.date, [...(map.get(duty.date) ?? []), duty]);
    return map;
  }, [calendar.duties]);

  // 今日の位置は、最初に見えたときに 1 回だけ見せる
  const todayRef = useRef<HTMLLIElement | null>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !todayRef.current) return;
    scrolled.current = true;
    todayRef.current.scrollIntoView?.({ block: 'nearest' });
  });

  return (
    <>
      {selectedDate && (
        <DayDetail
          date={selectedDate}
          duties={byDate.get(selectedDate) ?? []}
          children={calendar.children}
          isAdmin={isAdmin}
          authorized={authorized}
          currentUserId={currentUserId}
          confirmed={calendar.confirmed}
          today={calendar.today}
          onChanged={onChanged}
          onRefresh={onRefresh}
          onClose={() => onSelect(selectedDate)}
        />
      )}
      {pastDates.length > 0 && (
        <Button
          aria-expanded={pastExpanded}
          aria-controls="calendar-days"
          onClick={() => {
            setExpandedMonth(pastExpanded ? undefined : calendar.month);
            if (pastExpanded && selectedDate && selectedDate < calendar.today)
              onSelect(selectedDate);
          }}
          data-testid="toggle-past-days"
        >
          {pastExpanded ? '過ぎた日付を折りたたむ' : `過ぎた日付を表示（${pastDates.length}日分）`}
        </Button>
      )}
      <Box
        id="calendar-days"
        component="ol"
        aria-label={`${monthHeading(calendar.month)}の日ごとの担当`}
        data-testid="calendar-grid"
        sx={{ listStyle: 'none', p: 0, m: 0 }}
      >
        {visibleDates.map((date) => {
          const duties = byDate.get(date) ?? [];
          const isToday = date === calendar.today;
          return (
            <Box
              component="li"
              key={date}
              ref={isToday ? todayRef : undefined}
              aria-current={isToday ? 'date' : undefined}
              data-testid="day-row"
              data-date={date}
              sx={{ borderBottom: '1px solid', borderColor: 'text.secondary' }}
            >
              <ListItemButton
                aria-haspopup="dialog"
                onClick={() => onSelect(date)}
                selected={date === selectedDate}
                sx={{ alignItems: 'flex-start', gap: 1, px: 1.5, bgcolor: 'background.paper' }}
              >
                <Box sx={{ minWidth: 72, flexShrink: 0, whiteSpace: 'nowrap', fontWeight: 'bold' }}>
                  <span data-testid="day-label">{dayLabel(date)}</span>
                  {isToday && (
                    <Box
                      component="span"
                      data-testid="today-mark"
                      sx={{ display: 'block', color: 'primary.main' }}
                    >
                      ● 今日
                    </Box>
                  )}
                </Box>
                <Stack spacing={0.5} sx={{ flex: 1, minWidth: 0 }}>
                  {duties.length === 0 && <span>{NO_DUTY_LABEL}</span>}
                  {duties.map((duty) => (
                    <Box
                      component="span"
                      key={duty.dutyId}
                      data-testid="duty-item"
                      sx={{
                        display: 'flex',
                        color: STATUS_COLOR[duty.status],
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Box
                        component="span"
                        sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}
                      >
                        {duty.choreName}
                        {duty.adhoc ? '（臨時）' : ''}
                      </Box>
                      <Box
                        component="span"
                        sx={{
                          maxWidth: '45%',
                          flexShrink: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        ={childName(calendar.children, duty.childUserId)}
                      </Box>
                      <Box component="span" sx={{ flexShrink: 0 }}>
                        {`(${STATUS_LABEL[duty.status]})`}
                      </Box>
                    </Box>
                  ))}
                </Stack>
              </ListItemButton>
              {/* 自分の担当の「やった」ボタン・記録できない理由（BR7.10）。ボタンは行の外に置く（入れ子の押しボタンを避ける） */}
              {duties.some(
                (duty) => !isAdmin && duty.childUserId === currentUserId && duty.status !== 'done',
              ) && (
                <Stack spacing={0.5} sx={{ px: 2, pb: 1 }} data-testid="day-record-actions">
                  {duties
                    .filter((duty) => !isAdmin && duty.childUserId === currentUserId)
                    .map((duty) => (
                      <DutyRecordAction
                        key={duty.dutyId}
                        duty={duty}
                        confirmed={calendar.confirmed}
                        today={calendar.today}
                        currentUserId={currentUserId}
                        isAdmin={isAdmin}
                        authorized={authorized}
                        showChoreName
                        onChanged={onChanged}
                        onRefresh={onRefresh}
                      />
                    ))}
                </Stack>
              )}
            </Box>
          );
        })}
      </Box>
    </>
  );
}
