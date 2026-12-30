const MULTIPLAYER_ERROR_MESSAGES = Object.freeze({
  private_room_invite_required: "PRIVATE ROOM · Accept the invitation in Avatar Studio first.",
  private_room_access_revoked: "PRIVATE ROOM · Access ended because the friendship was removed.",
  session_signed_out: "SIGNED OUT · Your multiplayer session has ended. Sign in again to rejoin private rooms.",
  session_expired: "SESSION EXPIRED · Sign in again to rejoin private rooms.",
  quick_chat_cooldown: "QUICK CHAT · Wait a moment before sending another phrase."
});

export function getMultiplayerErrorStatus(code) {
  const normalized = typeof code === "string" ? code : "unknown";
  return MULTIPLAYER_ERROR_MESSAGES[normalized] || "ROOM ERROR · " + normalized;
}
