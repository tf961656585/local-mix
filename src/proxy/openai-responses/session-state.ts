export interface SessionState {
  responseId: string;
  inputItems: unknown[];
  outputItems: unknown[];
}

const store = new Map<string, SessionState>();

export function getSessionState(sessionId: string): SessionState | undefined {
  return store.get(sessionId);
}

export function saveSessionState(sessionId: string, state: SessionState): void {
  store.set(sessionId, state);
}

export function clearSessionState(sessionId: string): void {
  store.delete(sessionId);
}
