const DEFAULT_HISTORY_LIMIT = 50;

function isJsonValue(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (ancestors.has(value)) return false;

  const prototype = Object.getPrototypeOf(value);
  const isArray = Array.isArray(value);
  if (!isArray && prototype !== Object.prototype && prototype !== null) return false;

  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.some(key => typeof key !== "string")) return false;
  const enumerableKeys = Object.keys(value);
  // Reject hidden properties too: JSON.stringify would silently omit them.
  if (isArray) {
    if (ownKeys.length !== value.length + 1 || enumerableKeys.length !== value.length) return false;
  } else if (ownKeys.length !== enumerableKeys.length) {
    return false;
  }

  ancestors.add(value);
  const keysAreValid = enumerableKeys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor
      && descriptor.enumerable
      && Object.hasOwn(descriptor, "value")
      && isJsonValue(descriptor.value, ancestors);
  });
  const valid = keysAreValid && (!isArray || enumerableKeys.every((key, index) => key === String(index)));
  ancestors.delete(value);
  return valid;
}

function cloneState(state) {
  try {
    if (!state || typeof state !== "object" || Array.isArray(state) || !isJsonValue(state)) return null;
    const serialized = JSON.stringify(state);
    if (typeof serialized !== "string") return null;
    return JSON.parse(serialized);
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
