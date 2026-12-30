const DEFAULT_HISTORY_LIMIT = 50;

function cloneState(state) {
  try {
    const serialized = JSON.stringify(state);
    if (typeof serialized !== "string") return null;
    const copy = JSON.parse(serialized);
    return copy && typeof copy === "object" && !Array.isArray(copy) ? copy : null;
  } catch {
    return null;
  }
}

/**
 * A bounded undo/redo history for plain JSON project snapshots.
 * The caller supplies the current snapshot on undo/redo so history never
 * depends on browser storage or on mutable references to scene objects.
 */
export function createHistory(limit = DEFAULT_HISTORY_LIMIT) {
  const maxEntries = Number.isInteger(limit) ? Math.max(1, Math.min(200, limit)) : DEFAULT_HISTORY_LIMIT;
  const past = [];
  const future = [];

  return {
    record(state) {
      const copy = cloneState(state);
      if (!copy) return false;
      const previous = past[past.length - 1];
      if (previous && JSON.stringify(previous) === JSON.stringify(copy)) return false;
      past.push(copy);
      if (past.length > maxEntries) past.shift();
      future.length = 0;
      return true;
    },
    undo(currentState) {
      if (!past.length) return null;
      const currentCopy = cloneState(currentState);
      if (!currentCopy) return null;
      future.push(currentCopy);
      return cloneState(past.pop());
    },
    redo(currentState) {
      if (!future.length) return null;
      const currentCopy = cloneState(currentState);
      if (!currentCopy) return null;
      past.push(currentCopy);
      if (past.length > maxEntries) past.shift();
      return cloneState(future.pop());
    },
    clear() {
      past.length = 0;
      future.length = 0;
    },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    get undoCount() { return past.length; },
    get redoCount() { return future.length; }
  };
}
