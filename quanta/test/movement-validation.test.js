{
  "name": "quanta-worlds",
  "version": "0.2.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite --host 0.0.0.0",
    "build": "vite build",
    "preview": "vite preview --host 0.0.0.0",
    "check": "node --check src/join-sync.js && node --check src/join-response.js && node --check src/connection-retry.js && node --check src/remote-position.js && node --check src/remote-actor.js && node --check src/remote-interpolation.js && node --check src/remote-snapshot.js && node --check src/runtime-endpoints.js && node --check src/avatar-motion.js && node --check src/camera-follow.js && node --check src/mobile-camera.js && node --check src/mobile-joystick.js && node --check src/device-performance.js && node --check src/main.js && node --check src/multiplayer.js && node --check src/multiplayer-status.js && node --check src/room-snapshot.js && node --check src/creator-studio.js && node --check src/creator-physics.js && node --check src/creator-gameplay.js && node --check src/creator-scripting.js && node --check src/creator-progress.js && node --check src/creator-history.js && node --check src/creator-clipboard.js && node --check src/creator-selection.js && node --check src/terrain-brush.js && node --check src/creator-atmosphere.js && node --check src/avatar-catalog.js && node --check src/community-worlds-sort.js && node --check src/community-worlds.js && node --check src/creator-operations.js && node --check src/creator-worlds.js && node --check src/creator-publish-checks.js && node --check src/creator-performance.js && node --check src/game-settings.js && node --check server/connection-cleanup.js && node --check server/room-rejoin.js && node --check server/room-membership.js && node --check server/room-join-policy.js && node --check server/action-rate-limit.js && node --check server/movement-validation.js && node --check server/movement-room-validation.js && node --check server/race-validation.js && node --check server/race-track.js && node --check shared/race-track.js && node --check server/race-room-validation.js && node --check server/build-room-validation.js && node --check server/protocol.js && node --check server/socket-send.js && node --check server/server.js && node --check vite.config.js",
    "test": "node --test test/connection-cleanup.test.js test/room-rejoin.test.js test/room-membership.test.js test/room-join-policy.test.js test/join-response.test.js test/client-systems.test.js test/protocol.test.js test/action-rate-limit.test.js test/movement-validation.test.js test/movement-room-validation.test.js test/race-validation.test.js test/race-track.test.js test/race-room-validation.test.js test/build-room-validation.test.js test/socket-send.test.js test/community-worlds-sort.test.js test/remote-snapshot.test.js test/runtime-endpoints.test.js test/creator-gameplay.test.js test/creator-scripting.test.js test/remote-actor.test.js test/room-snapshot.test.js"
  },
  "devDependencies": {
    "vite": "^6.0.7"
  },
  "dependencies": {
    "three": "^0.172.0"
  }
}

test("spawn grace can be disabled after the first accepted update", () => {
  const origin = { x: 0, y: 0, z: 0 };
  assert.equal(isMovementWithinAllowance(origin, { x: 2, y: 0, z: 0 }, 0, 35, 2.5), true);
  assert.equal(isMovementWithinAllowance(origin, { x: 2, y: 0, z: 0 }, 0, 35, 0), false);
  assert.equal(isMovementWithinAllowance(origin, { x: 10, y: 0, z: 0 }, 0.3, 35, 0), true);
  assert.equal(isMovementWithinAllowance(origin, { x: 11, y: 0, z: 0 }, 0.3, 35, 0), false);
});
