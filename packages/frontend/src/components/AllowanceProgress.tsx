import { Box, LinearProgress, Stack, Typography } from '@mui/material';
import type { AllowanceProgress as Progress } from '@housework/shared';
import { colors } from '../theme';

export function AllowanceProgress({ name, progress }: { name: string; progress: Progress }) {
  const { planned, completed, basis } = progress;
  const label = basis === 'initial' ? '当初の予定' : 'カレンダーの予定';
  if (!planned) {
    return (
      <Typography color="text.secondary" variant="body2" sx={{ mt: 1 }}>
        {label}はありません
      </Typography>
    );
  }
  const achieved = completed === planned;
  // 端数の丸めで、未達なのに 100% と表示しない。
  const percent = Math.floor((completed * 100) / planned);
  const summary = `${planned}回中${completed}回完了`;
  return (
    <Stack spacing={0.75} sx={{ mt: 1.5, fontVariantNumeric: 'tabular-nums' }}>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 0.5,
          flexWrap: 'wrap',
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {label}
        </Typography>
        <Box
          component="span"
          sx={{
            color: achieved ? colors.statusDone : colors.statusTodo,
            bgcolor: achieved ? '#e4f5ec' : '#fff2dc',
            fontSize: '0.875rem',
            fontWeight: 'bold',
            px: 1.25,
            py: 0.25,
            borderRadius: 4,
          }}
        >
          {achieved ? 'すべて達成' : `残り${planned - completed}回`}
        </Box>
      </Box>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          gap: 0.5,
          flexWrap: 'wrap',
          fontWeight: 'bold',
        }}
      >
        <span>{summary}</span>
        <Box component="span" sx={{ color: colors.statusDone, fontSize: '1.25rem' }}>
          {percent}%
        </Box>
      </Box>
      <LinearProgress
        variant="determinate"
        aria-label={`${name}の${label}の達成率`}
        aria-valuetext={`${summary}（${percent}%）`}
        value={percent}
        sx={{
          height: 8,
          borderRadius: 4,
          bgcolor: colors.disabledBackground,
          '& .MuiLinearProgress-bar': { borderRadius: 4, bgcolor: colors.statusDone },
        }}
      />
    </Stack>
  );
}
