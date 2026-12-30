const MULTIPLAYER_ERROR_MESSAGES = Object.freeze({
  private_room_invite_required: "PRIVATE ROOM · Accept the invitation in Avatar Studio first.",
  private_room_access_revoked: "PRIVATE ROOM · Access ended because the friendship was removed.",
  session_signed_out: "SIGNED OUT · Your multiplayer session has ended. Sign in again to rejoin private rooms.",
  session_expired: "SESSION EXPIRED · Sign in again to rejoin private rooms.",
  quick_chat_cooldown: "QUICK CHAT · Wait a moment before sending another phrase.",
  build_world_mismatch: "BUILD LAB · Switch to World 7 to edit shared blocks.",
  race_world_mismatch: "SKY RACERS · Join a World 2 room to share race progress.",
  movement_world_mismatch: "SKY RACERS · Standard movement is disabled in race rooms."
});

const UNKNOWN_MULTIPLAYER_ERROR = "ROOM ERROR · Something went wrong. Try reconnecting.";

export function getMultiplayerErrorStatus(code) {
  if (typeof code !== "string") return UNKNOWN_MULTIPLAYER_ERROR;
  return Object.hasOwn(MULTIPLAYER_ERROR_MESSAGES, code)
    ? MULTIPLAYER_ERROR_MESSAGES[code]
    : UNKNOWN_MULTIPLAYER_ERROR;
}

export function isTerminalMultiplayerError(code) {
  return code === "session_expired" || code === "session_signed_out";
}
