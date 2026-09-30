// In-memory, per-client Index Coverage refresh progress — same
// session-lifetime tradeoff as siteAuditState.ts's lastRunAt: lost on a
// dev-server restart, which just means the next GET shows cache-only
// until refresh is triggered again. Not persisted, since it's UI progress,
// not data.
export type IndexRunState = {
  running: boolean;
  checked: number;
  total: number;
  throttled: boolean;
  startedAt: string | null;
  completedAt: string | null;
};

const runStates = new Map<string, IndexRunState>();

export function getIndexRunState(clientId: string): IndexRunState {
  return runStates.get(clientId) ?? { running: false, checked: 0, total: 0, throttled: false, startedAt: null, completedAt: null };
}

export function setIndexRunState(clientId: string, state: IndexRunState): void {
  runStates.set(clientId, state);
}
