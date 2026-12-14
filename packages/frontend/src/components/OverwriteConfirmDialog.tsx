import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack } from '@mui/material';
import { OVERWRITE_CONFIRM_HEADING, overwriteChangeMessage } from '@housework/shared';
import type { OverwriteChange } from '@housework/shared';

interface Props {
  changes: readonly OverwriteChange[];
  /** 種類の ID から名前を引く（見つからなければ空の文字） */
  choreName: (choreTypeId: string) => string;
  /** 子供の ID から表示名を引く（見つからなければ空の文字） */
  childName: (userId: string) => string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 上書きされる担当の一覧と、確かめて保存するかどうかの選び（AC3.1.5、BR6.7）。
 * 名前は React の文字として出す（HTML としては解釈しない）。
 */
export function OverwriteConfirmDialog({
  changes,
  choreName,
  childName,
  busy = false,
  onConfirm,
  onCancel,
}: Props) {
  return (
    <Dialog
      open
      fullWidth
      role="alertdialog"
      aria-labelledby="overwrite-heading"
      data-testid="overwrite-dialog"
      onClose={onCancel}
    >
      <DialogTitle id="overwrite-heading">{OVERWRITE_CONFIRM_HEADING}</DialogTitle>
      <DialogContent dividers>
        <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 3 }}>
          {changes.map((change) => (
            <li
              key={`${change.date}-${change.choreTypeId}`}
              data-testid="overwrite-change"
              style={{ overflowWrap: 'anywhere' }}
            >
              {overwriteChangeMessage(
                change.date,
                choreName(change.choreTypeId),
                childName(change.fromChildUserId),
                change.toChildUserId === null ? 'なし' : childName(change.toChildUserId),
              )}
            </li>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button
          variant="contained"
          disabled={busy}
          onClick={onConfirm}
          data-testid="overwrite-confirm-button"
        >
          この内容で保存する
        </Button>
        <Button
          variant="outlined"
          autoFocus
          onClick={onCancel}
          data-testid="overwrite-cancel-button"
        >
          やめる
        </Button>
      </DialogActions>
    </Dialog>
  );
}
