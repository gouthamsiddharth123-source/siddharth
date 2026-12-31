import test from "node:test";
import assert from "node:assert/strict";
import { getDefaultAccountApiOrigin, getDefaultMultiplayerSocketUrl } from "../src/runtime-endpoints.js";

test("local Vite development uses the separate local QUANTA API and socket ports", () => {
  const location = { protocol: "http:", hostname: "localhost", host: "localhost:5173", port: "5173", origin: "http://localhost:5173" };
  assert.equal(getDefaultAccountApiOrigin(location), "http://localhost:8787");
  assert.equal(getDefaultMultiplayerSocketUrl(location), "ws://localhost:8787/multiplayer");
});

test("127.0.0.1 Vite development preserves its loopback hostname", () => {
  const location = { protocol: "http:", hostname: "127.0.0.1", host: "127.0.0.1:5173", port: "5173", origin: "http://127.0.0.1:5173" };
  assert.equal(getDefaultAccountApiOrigin(location), "http://127.0.0.1:8787");
  assert.equal(getDefaultMultiplayerSocketUrl(location), "ws://127.0.0.1:8787/multiplayer");
});

test("deployed HTTP origins use same-origin API and WebSocket routes", () => {
  const location = { protocol: "http:", hostname: "games.example.com", host: "games.example.com", port: "", origin: "http://games.example.com" };
  assert.equal(getDefaultAccountApiOrigin(location), "http://games.example.com");
  assert.equal(getDefaultMultiplayerSocketUrl(location), "ws://games.example.com/multiplayer");
});

test("deployed HTTPS origins use secure same-origin API and WebSocket routes", () => {
  const location = { protocol: "https:", hostname: "games.example.com", host: "games.example.com", port: "", origin: "https://games.example.com" };
  assert.equal(getDefaultAccountApiOrigin(location), "https://games.example.com");
  assert.equal(getDefaultMultiplayerSocketUrl(location), "wss://games.example.com/multiplayer");
});

test("container localhost and alternate preview ports stay same-origin for reverse proxy routing", () => {
  const location = { protocol: "http:", hostname: "localhost", host: "localhost:8080", port: "8080", origin: "http://localhost:8080" };
  assert.equal(getDefaultAccountApiOrigin(location), "http://localhost:8080");
  assert.equal(getDefaultMultiplayerSocketUrl(location), "ws://localhost:8080/multiplayer");
});

test("malformed location objects safely fall back to local development endpoints", () => {
  assert.equal(getDefaultAccountApiOrigin({}), "http://localhost:8787");
  assert.equal(getDefaultMultiplayerSocketUrl({}), "ws://localhost:8787/multiplayer");
  assert.equal(getDefaultAccountApiOrigin({ protocol: "file:", hostname: "local", host: "", origin: "file://" }), "http://localhost:8787");
});
