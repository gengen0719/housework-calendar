import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { FAMILY_DELETION_CONFIRMATION } from '@housework/shared';
import { deleteFamily } from '../api/client';
import type { Authorized } from '../hooks/useSession';

interface Props {
  familyId: string;
  familyName: string;
  authorized: Authorized;
  onDeleted: () => void;
}

export function FamilyDeletion({ familyId, familyName, authorized, onDeleted }: Props) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const enabled = !busy && input === FAMILY_DELETION_CONFIRMATION;

  function cancel() {
    if (busy) return;
    setOpen(false);
    setInput('');
    setFailed(false);
  }

  async function submit() {
    if (!enabled) return;
    setBusy(true);
    setFailed(false);
    try {
      await authorized((token) => deleteFamily(token, familyId, input));
      onDeleted();
    } catch {
      setInput('');
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <Box
      component="details"
      sx={{
        borderTop: 1,
        borderColor: 'divider',
        pt: 3,
        pb: 2,
        '& summary': { cursor: 'pointer', color: 'text.secondary' },
      }}
    >
      <summary>家族の廃止</summary>
      <Stack spacing={2} sx={{ mt: 2 }}>
        <Typography>家族全員がこの家族を利用できなくなります。</Typography>
        <Button color="error" variant="outlined" onClick={() => setOpen(true)}>
          廃止の手続きに進む
        </Button>
      </Stack>
      <Dialog
        open={open}
        onClose={cancel}
        aria-labelledby="delete-title"
        aria-describedby="delete-warning"
      >
        <DialogTitle id="delete-title" sx={{ overflowWrap: 'anywhere' }}>
          「{familyName}」を廃止しますか？
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Alert severity="error" id="delete-warning">
              家族全員のアプリ内アカウント情報と、家事の記録やお小遣いを含むこの家族のすべてのデータが削除されます。
              <strong>この操作は元に戻せません。</strong>
            </Alert>
            <Typography>LINEアカウントやLINEグループは削除されません。</Typography>
            <Typography>
              内容を確認し、「{FAMILY_DELETION_CONFIRMATION}」と入力してください。
            </Typography>
            <TextField
              label="確認文"
              autoComplete="off"
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
            />
            {failed && (
              <Alert severity="warning">
                廃止の受付を確認できませんでした。画面を開き直してご確認ください。
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={cancel}>
            キャンセル
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={!enabled}
            onClick={() => void submit()}
          >
            {busy ? '送信中…' : '削除する'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
