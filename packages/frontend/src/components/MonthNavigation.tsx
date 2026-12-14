import { Button, Stack, SvgIcon, Typography } from '@mui/material';
import { allowanceHeading } from '@housework/shared';
import { monthHeading } from '../calendar/format';

interface Props {
  month: string;
  page: 'calendar' | 'allowance';
  previous?: () => void;
  next?: () => void;
}

export function MonthNavigation({ month, page, previous, next }: Props) {
  const calendar = page === 'calendar';
  return (
    <Stack
      direction="row"
      sx={{
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 0.5,
        '& button': { px: 1, flexShrink: 0 },
      }}
    >
      <Button
        variant="outlined"
        aria-label="前の月"
        disabled={!previous}
        onClick={previous}
        data-testid={calendar ? 'prev-month-button' : 'allowance-previous'}
      >
        {calendar ? (
          '前の月'
        ) : (
          <SvgIcon fontSize="small">
            <polyline points="15 5 8 12 15 19" stroke="currentColor" strokeWidth="2" fill="none" />
          </SvgIcon>
        )}
      </Button>
      {month !== 'current' && (
        <Typography
          component={calendar ? 'h2' : 'h1'}
          variant="h6"
          data-testid={calendar ? 'calendar-month' : undefined}
          aria-live="polite"
          sx={{
            textAlign: 'center',
            textWrap: 'balance',
            fontSize: 'clamp(1.125rem, 5vw, 1.375rem)',
            fontWeight: 'bold',
          }}
        >
          {calendar ? monthHeading(month) : allowanceHeading(month)}
        </Typography>
      )}
      <Button
        variant="outlined"
        aria-label="次の月"
        disabled={!next}
        onClick={next}
        data-testid={calendar ? 'next-month-button' : 'allowance-next'}
      >
        {calendar ? (
          '次の月'
        ) : (
          <SvgIcon fontSize="small">
            <polyline points="9 5 16 12 9 19" stroke="currentColor" strokeWidth="2" fill="none" />
          </SvgIcon>
        )}
      </Button>
    </Stack>
  );
}
