export const AVATAR_OPTIONS = Object.freeze([
  Object.freeze({ emoji: "🧑‍🚀", label: "Explorer" }),
  Object.freeze({ emoji: "🦊", label: "Fox" }),
  Object.freeze({ emoji: "🐉", label: "Dragon" }),
  Object.freeze({ emoji: "🤖", label: "Robot" }),
  Object.freeze({ emoji: "🐼", label: "Panda" }),
  Object.freeze({ emoji: "🦄", label: "Unicorn" }),
  Object.freeze({ emoji: "🐺", label: "Wolf" }),
  Object.freeze({ emoji: "🐸", label: "Frog" }),
  Object.freeze({ emoji: "🐱", label: "Cat" }),
  Object.freeze({ emoji: "🦈", label: "Shark" }),
  Object.freeze({ emoji: "🐙", label: "Octopus" }),
  Object.freeze({ emoji: "🦖", label: "Dinosaur" })
]);

export const AVATAR_IDS = Object.freeze(AVATAR_OPTIONS.map((option) => option.emoji));

export function isKnownAvatar(value) {
  return typeof value === "string" && AVATAR_IDS.includes(value);
}

export function normalizeAvatar(value) {
  return isKnownAvatar(value) ? value : "🧑‍🚀";
}

export function pickRandomAvatar(currentAvatar, random = Math.random) {
  const choices = AVATAR_IDS.filter((emoji) => emoji !== currentAvatar);
  if (!choices.length) return normalizeAvatar(currentAvatar);
  const draw = typeof random === "function" ? Number(random()) : 0;
  const bounded = Number.isFinite(draw) ? Math.max(0, Math.min(1 - Number.EPSILON, draw)) : 0;
  return choices[Math.floor(bounded * choices.length)];
}
