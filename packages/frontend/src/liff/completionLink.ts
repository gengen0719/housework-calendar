const ACTION = 'complete';

/** 全員・すべてのタグで共通。招待の印や利用者の情報は入れない。 */
export function completionUrl(): string | undefined {
  const id = import.meta.env.VITE_LIFF_ID?.trim();
  return id ? `https://liff.line.me/${encodeURIComponent(id)}?action=${ACTION}` : undefined;
}

/** LINE ログインから戻ったあとに一度だけ受け取る。再読み込みで再実行しない。 */
export function consumeCompletionAction(): boolean {
  const url = new URL(window.location.href);
  const actions = url.searchParams.getAll('action');
  if (!actions.includes(ACTION)) return false;
  url.searchParams.delete('action');
  window.history.replaceState(window.history.state, '', url);
  // 招待に付け足されたものや複数の指示は実行しない。
  return actions.length === 1 && !url.searchParams.has('invitation');
}
