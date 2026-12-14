import { Box, LinearProgress, Stack, Typography } from '@mui/material';
import type { AllowanceProgress as Progress } from '@housework/shared';
import { colors } from '../theme';

export function AllowanceProgress({ name, progress }: { name: string; progress: Progress }) {
  const { done, skipped, todo, swappedOut } = progress;
  const total = done + skipped + todo + swappedOut;
  if (total === 0) {
    return (
      <Typography color="text.secondary" variant="body2" sx={{ mt: 1 }}>
        お手伝いの担当はありません
      </Typography>
    );
  }
  const achieved = done === total;
  // 端数の丸めで、未達なのに 100% と表示しない。
  const percent = Math.floor((done * 100) / total);
  const summary = `${total}回中${done}回完了`;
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
          お手伝いの達成率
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
          {achieved ? 'すべて達成' : `未記録 ${todo}回`}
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
        aria-label={`${name}のお手伝いの達成率`}
        aria-valuetext={`${summary}（${percent}%）`}
        value={percent}
        sx={{
          height: 8,
          borderRadius: 4,
          bgcolor: colors.disabledBackground,
          '& .MuiLinearProgress-bar': { borderRadius: 4, bgcolor: colors.statusDone },
        }}
      />
      {(skipped > 0 || swappedOut > 0) && (
        <Stack
          direction="row"
          useFlexGap
          sx={{
            flexWrap: 'wrap',
            columnGap: 2,
            color: 'text.secondary',
            fontSize: '0.9375rem',
            fontWeight: 'normal',
          }}
        >
          {skipped > 0 && <span>やらなかった {skipped}回</span>}
          {swappedOut > 0 && <span>代わってもらった {swappedOut}回</span>}
        </Stack>
      )}
    </Stack>
  );
}
