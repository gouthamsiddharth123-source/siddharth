const TRIGGERS = new Set(["start", "checkpoint", "collect", "finish"]);
const FLAGS = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_EVENTS = 24;
const MAX_ACTIONS_PER_EVENT = 12;
const MAX_SCORE = 1000000;

function cleanMessage(value) {
  return typeof value === "string"
    ? value.replace(/[\\u0000-\\u001f\\u007f<>]/g, "").trim().slice(0, 120)
    : "";
}

export function validateGameplayProgram(program) {
  if (!program || typeof program !== "object" || Array.isArray(program) ||
      !Array.isArray(program.events) || program.events.length > MAX_EVENTS) return false;
  const seen = new Set();
  for (const event of program.events) {
    if (!event || typeof event !== "object" || Array.isArray(event) ||
        !TRIGGERS.has(event.on) || seen.has(event.on) ||
        !Array.isArray(event.actions) || event.actions.length > MAX_ACTIONS_PER_EVENT) return false;
    seen.add(event.on);
    for (const action of event.actions) {
      if (!action || typeof action !== "object" || Array.isArray(action)) return false;
      if (action.type === "set-flag") {
        if (typeof action.key !== "string" || !FLAGS.test(action.key) || typeof action.value !== "boolean") return false;
      } else if (action.type === "add-score") {
        if (!Number.isInteger(action.amount) || action.amount < 0 || action.amount > 10000) return false;
      } else if (action.type === "show-message") {
        if (!cleanMessage(action.text)) return false;
      } else return false;
    }
  }
  return true;
}

export function runGameplayEvent(program, trigger, previousState = {}) {
  if (!validateGameplayProgram(program) || !TRIGGERS.has(trigger)) return null;
  const safePrevious = previousState && typeof previousState === "object" && !Array.isArray(previousState)
    ? previousState : {};
  const flags = Object.create(null);
  for (const [key, value] of Object.entries(safePrevious.flags || {})) {
    if (FLAGS.test(key) && typeof value === "boolean") flags[key] = value;
  }
  const score = Number.isInteger(safePrevious.score) ? Math.max(0, Math.min(MAX_SCORE, safePrevious.score)) : 0;
  const next = { flags, score };
  const effects = [];
  const event = program.events.find((item) => item.on === trigger);
  if (!event) return { state: next, effects };
  for (const action of event.actions) {
    if (action.type === "set-flag") {
      flags[action.key] = action.value;
      effects.push({ type: "flag-changed", key: action.key, value: action.value });
    } else if (action.type === "add-score") {
      next.score = Math.min(MAX_SCORE, next.score + action.amount);
      effects.push({ type: "score-changed", score: next.score });
    } else if (action.type === "show-message") {
      effects.push({ type: "message", text: cleanMessage(action.text) });
    }
  }
  return { state: next, effects };
}
