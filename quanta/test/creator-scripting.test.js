import test from "node:test";
import assert from "node:assert/strict";
import { runGameplayEvent, validateGameplayProgram } from "../src/creator-scripting.js";

test("validates bounded declarative gameplay events", () => {
  assert.equal(validateGameplayProgram({ events: [{ on: "collect", actions: [{ type: "add-score", amount: 10 }] }] }), true);
  assert.equal(validateGameplayProgram({ events: [{ on: "collect", actions: [{ type: "run-code", code: "alert(1)" }] }] }), false);
  assert.equal(validateGameplayProgram({ events: [{ on: "unknown", actions: [] }] }), false);
});

test("runs score, flag and message effects without evaluating code", () => {
  const program = { events: [{ on: "collect", actions: [
    { type: "set-flag", key: "key_found", value: true },
    { type: "add-score", amount: 25 },
    { type: "show-message", text: "Key found!" }
  ] }] };
  const result = runGameplayEvent(program, "collect", { score: 5, flags: {} });
  assert.equal(result.state.score, 30);
  assert.equal(result.state.flags.key_found, true);
  assert.deepEqual(result.effects.map((effect) => effect.type), ["flag-changed", "score-changed", "message"]);
});

test("clamps score and removes markup delimiters from messages", () => {
  const program = { events: [{ on: "finish", actions: [
    { type: "add-score", amount: 10000 },
    { type: "show-message", text: "<b>Finished</b>" }
  ] }] };
  const result = runGameplayEvent(program, "finish", { score: 999999 });
  assert.equal(result.state.score, 1000000);
  assert.equal(result.effects[1].text, "bFinished/b");
});

test("message sanitization preserves ordinary words and digits while removing controls", () => {
  const result = runGameplayEvent({
    events: [{ on: "finish", actions: [{ type: "show-message", text: "QUANTA 2026\u0000 ready\nnow" }] }]
  }, "finish");
  assert.equal(result.effects[0].text, "QUANTA 2026 readynow");
});

test("rejects oversized, malformed and executable programs", () => {
  assert.equal(runGameplayEvent({ events: [] }, "start", null).state.score, 0);
  assert.equal(runGameplayEvent({ events: [{ on: "start", actions: [{ type: "eval", code: "x" }] }] }, "start"), null);
  assert.equal(validateGameplayProgram({ events: Array.from({ length: 25 }, () => ({ on: "start", actions: [] })) }), false);
  assert.equal(runGameplayEvent({ events: [] }, "other"), null);
});
