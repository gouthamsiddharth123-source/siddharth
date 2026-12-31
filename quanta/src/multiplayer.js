import { getRemoteInterpolationAlpha } from "./remote-interpolation.js";
import { getDefaultMultiplayerSocketUrl } from "./runtime-endpoints.js";
import { createRemoteSnapshotBuffer, pushRemoteSnapshot, sampleRemoteSnapshot, REMOTE_INTERPOLATION_DELAY_MS } from "./remote-snapshot.js";
import { normalizeRemotePosition } from "./remote-position.js";
import { normalizeRemoteActor, normalizeRemoteActors, normalizeRemoteName } from "./remote-actor.js";
import { getReconnectDelay } from "./connection-retry.js";
import { normalizeMultiplayerAddress } from "./multiplayer-address.js";
import { sendMultiplayerMessage } from "./multiplayer-send.js";
import { createJoinSyncMessage } from "./join-sync.js";
import { isExpectedJoinResponse } from "./join-response.js";
import { normalizeObjectiveSnapshot, normalizeBuildSnapshot } from "./room-snapshot.js";
import { getMultiplayerErrorStatus, isTerminalMultiplayerError } from "./multiplayer-status.js";

export function createMultiplayerPanel({ THREE, scene, root, getPlayer, getYaw, getWorld, getActive, getName, getRaceState = () => null, getAccountSession = () => null, getAccountApiBase = () => "", requestAccountApi = async () => ({}), onWorldChange = () => true, onObjectiveSnapshot = () => {}, onObjectiveCollected = () => {}, onBuildSnapshot = () => {}, onBuildEvent = () => {} }) {
  let socket = null;
  let connectionGeneration = 0;
  let joined = false;
  let reconnectEnabled = false;
  let reconnectTimer = null;
  let connectionTimeout = null;
  let joinTimeout = null;
  let reconnectAttempts = 0;
  let terminalConnectionStatus = null;
  let lastServerAddress = "";
  let lastSent = 0;
  let lastWorld = getWorld();
  let selfId = null;
  let joinedRoomName = null;
  let requestedRoomName = null;
  let privateRoomName = null;
  let privateRoomOwner = false;
  const remotes = new Map();
  const remoteRacers = new Map();
  const QUICK_CHAT_TEXT = Object.freeze({ hello: "Hello!", follow: "Follow me!", build: "Let's build!", gg: "Good game!", thanks: "Thanks!", help: "Can you help?", ready: "Ready?", wait: "Wait here!", nice: "Nice work!" });

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "MULTIPLAYER BETA";
  button.setAttribute("aria-label", "Open multiplayer guest room");
  button.style.cssText = "position:fixed;right:14px;top:76px;z-index:16;padding:8px 11px;border:1px solid #79dfff88;border-radius:11px;background:#0a263bdd;color:#eafaff;font:800 10px system-ui;cursor:pointer";
  root.appendChild(button);

  const panel = document.createElement("section");
  panel.setAttribute("aria-label", "QUANTA multiplayer guest room");
  panel.style.cssText = "position:fixed;z-index:45;right:14px;top:118px;width:min(310px,calc(100vw - 28px));padding:14px;border:1px solid #79dfff88;border-radius:15px;background:rgba(4,17,31,.97);color:#eafaff;font:12px/1.5 system-ui;display:none;box-shadow:0 12px 40px #0008";
  root.appendChild(panel);

  const title = document.createElement("strong");
  title.textContent = "LIVE GUEST ROOM";
  title.style.cssText = "display:block;font-size:14px;margin-bottom:8px";
  const hint = document.createElement("p");
  hint.textContent = "Invite an accepted friend from Avatar Studio to create a private room, or use a public room code.";
  hint.style.cssText = "color:#a9c9d9;font-size:10px;margin:0 0 9px";
  const makeInput = (labelText, value, maxLength) => {
    const label = document.createElement("label");
    label.textContent = labelText;
    label.style.cssText = "display:block;color:#a9c9d9;margin:7px 0 3px";
    const input = document.createElement("input");
    input.value = value;
    input.maxLength = maxLength;
    input.style.cssText = "box-sizing:border-box;width:100%;padding:9px;border:1px solid #79dfff55;border-radius:8px;background:#071725;color:white;font:inherit";
    label.appendChild(input);
    panel.appendChild(label);
    return input;
  };
  const urlInput = makeInput("WebSocket server URL", getDefaultMultiplayerSocketUrl(window.location), 180);
  const roomInput = makeInput("Room code (same code for friends)", "friends", 16);
  const status = document.createElement("div");
  status.textContent = "OFFLINE · Start the guest server first";
  status.setAttribute("role", "status");
  status.style.cssText = "margin:9px 0;color:#9fc6d8;font-size:10px;overflow-wrap:anywhere";
  const roster = document.createElement("div");
  roster.textContent = "Players: 0";
  roster.style.cssText = "margin:6px 0;color:#d8eff8;font-size:10px";
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:7px;margin-top:10px";
  const makeButton = (text, color) => {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = text;
    item.style.cssText = "flex:1;padding:9px;border:1px solid #79dfff66;border-radius:9px;background:" + color + ";color:#fff;font:800 10px system-ui";
    actions.appendChild(item);
    return item;
  };
  const connectButton = makeButton("CONNECT", "#125878");
  const leaveButton = makeButton("DISCONNECT", "#263849");
  const quickChatToggle = document.createElement("button");
  quickChatToggle.type = "button";
  quickChatToggle.textContent = "QUICK CHAT · PRESET PHRASES";
  quickChatToggle.style.cssText = "width:100%;margin-top:8px;padding:8px;border:1px solid #79dfff55;border-radius:8px;background:#102d43;color:#eafaff;font:800 9px system-ui";
  const quickChatTray = document.createElement("div");
  quickChatTray.style.cssText = "display:none;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-top:7px";
  for (const [key, phrase] of Object.entries(QUICK_CHAT_TEXT)) {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.textContent = phrase;
    choice.style.cssText = "padding:7px 5px;border:1px solid #79dfff44;border-radius:8px;background:#102538;color:#eafaff;font:700 9px system-ui";
    choice.addEventListener("click", () => { if (sendQuickChat(key)) quickChatTray.style.display = "none"; });
    quickChatTray.appendChild(choice);
  }
  const quickChatNotice = document.createElement("div");
  quickChatNotice.setAttribute("role", "status");
  quickChatNotice.style.cssText = "position:fixed;z-index:48;left:50%;top:17%;transform:translateX(-50%);display:none;max-width:min(88vw,420px);padding:10px 16px;border:1px solid #79dfff99;border-radius:12px;background:#061827ed;color:#f2fbff;font:800 12px/1.4 system-ui;text-align:center;box-shadow:0 8px 28px #0008;pointer-events:none";
  root.appendChild(quickChatNotice);
  let quickChatNoticeTimer = null;
  const note = document.createElement("small");
  note.textContent = "Quick Chat uses preset phrases only—no free-text messages. Private rooms require an accepted friend invitation.";
  note.style.cssText = "display:block;margin-top:10px;color:#91adbd;font-size:9px;line-height:1.5";
  panel.append(title, hint, status, roster, actions, quickChatToggle, quickChatTray, note);
  quickChatToggle.addEventListener("click", () => { quickChatTray.style.display = quickChatTray.style.display === "none" ? "grid" : "none"; });
  button.addEventListener("click", () => { panel.style.display = panel.style.display === "none" ? "block" : "none"; });

  function sendQuickChat(key) {
    if (!Object.hasOwn(QUICK_CHAT_TEXT, key)) return false;
    if (!joined || !socket || socket.readyState !== WebSocket.OPEN) {
      status.textContent = "QUICK CHAT · Connect to a room first.";
      return false;
    }
    return sendMultiplayerMessage(socket, { type: "quick-chat", key });
  }
  function showQuickChat(message) {
    const phrase = QUICK_CHAT_TEXT[message.key];
    if (!phrase) return;
    const name = typeof message.name === "string" ? message.name.replace(/[<>]/g, "").slice(0, 20) : "Explorer";
    quickChatNotice.textContent = name + " · " + phrase;
    quickChatNotice.style.display = "block";
    if (quickChatNoticeTimer) clearTimeout(quickChatNoticeTimer);
    quickChatNoticeTimer = setTimeout(() => { quickChatNotice.style.display = "none"; }, 2600);
  }
  function updateRoster() {
    if (!joined) {
      roster.textContent = "Players in room: 0";
      return;
    }
    const namesById = new Map();
    for (const [id, remote] of remotes) namesById.set(id, remote.name || "Guest");
    for (const [id, remote] of remoteRacers) namesById.set(id, remote.name || namesById.get(id) || "Pilot");
    const names = [String(getName() || "You").slice(0, 20), ...namesById.values()];
    roster.textContent = "Players (" + names.length + "): " + names.join(" · ");
  }
  function disposeRemoteGroup(group) {
    group.parent?.remove(group);
    group.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        if (Array.isArray(object.material)) object.material.forEach((material) => { material.map?.dispose(); material.dispose(); });
        else { object.material.map?.dispose(); object.material.dispose(); }
      }
    });
  }
  function removeRemote(id) {
    const entry = remotes.get(id);
    if (entry) {
      disposeRemoteGroup(entry.group);
      remotes.delete(id);
    }
    const racer = remoteRacers.get(id);
    if (racer) {
      disposeRemoteGroup(racer.group);
      remoteRacers.delete(id);
    }
    if (entry || racer) updateRoster();
  }
  function clearRemotes() {
    for (const id of [...new Set([...remotes.keys(), ...remoteRacers.keys()])]) removeRemote(id);
  }
  function addRemote(player) {
    const actor = normalizeRemoteActor(player, "Guest");
    if (!actor || actor.id === selfId) return;
    player = { ...player, ...actor };
    removeRemote(player.id);
    const group = new THREE.Group();
    const suit = new THREE.Mesh(new THREE.CapsuleGeometry(.42, .78, 4, 8), new THREE.MeshStandardMaterial({ color: 0x36a9ce, roughness: .55, metalness: .18 }));
    suit.position.y = 1.25;
    const head = new THREE.Mesh(new THREE.SphereGeometry(.32, 12, 10), new THREE.MeshStandardMaterial({ color: 0xf0c39d, roughness: .8 }));
    head.position.y = 2.05;
    const beacon = new THREE.Mesh(new THREE.BoxGeometry(.42, .1, .18), new THREE.MeshStandardMaterial({ color: 0x9af2ff, emissive: 0x167b9d, emissiveIntensity: 1.5 }));
    beacon.position.set(0, 2.17, -.24);
    const labelCanvas = document.createElement("canvas");
    labelCanvas.width = 512;
    labelCanvas.height = 128;
    const labelContext = labelCanvas.getContext("2d");
    const displayName = String(player.name || "Guest").slice(0, 20);
    labelContext.fillStyle = "rgba(4,17,31,.82)";
    labelContext.beginPath();
    labelContext.roundRect(12, 12, 488, 104, 28);
    labelContext.fill();
    labelContext.strokeStyle = "#79dfff";
    labelContext.lineWidth = 5;
    labelContext.stroke();
    labelContext.fillStyle = "#eafaff";
    labelContext.font = "bold 48px system-ui";
    labelContext.textAlign = "center";
    labelContext.textBaseline = "middle";
    labelContext.fillText(displayName, 256, 64, 450);
    const labelTexture = new THREE.CanvasTexture(labelCanvas);
    labelTexture.colorSpace = THREE.SRGBColorSpace;
    const nameplate = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthWrite: false }));
    nameplate.position.y = 2.85;
    nameplate.scale.set(2.8, .7, 1);
    group.add(suit, head, beacon, nameplate);
    group.position.set(player.position.x, player.position.y, player.position.z);
    group.rotation.y = player.position.yaw || 0;
    scene.add(group);
    const snapshots = createRemoteSnapshotBuffer();
    pushRemoteSnapshot(snapshots, player.position, { sequence: player.sequence, receivedAt: Math.max(0, performance.now() - REMOTE_INTERPOLATION_DELAY_MS) });
    remotes.set(player.id, { group, target: { ...player.position }, snapshots, name: displayName, labelContext, labelTexture });
    updateRoster();
  }
  function addRemoteRacer(racer) {
    const actor = normalizeRemoteActor(racer, "Pilot");
    if (!actor || actor.id === selfId) return;
    racer = { ...racer, ...actor };
    const existing = remoteRacers.get(racer.id);
    if (existing) {
      if (pushRemoteSnapshot(existing.snapshots, racer.position, { sequence: racer.sequence, receivedAt: performance.now() })) {
        existing.target = { ...racer.position }; existing.progress = racer.progress; existing.lane = racer.lane; existing.speed = racer.speed; existing.laps = racer.laps;
      }
      return;
    }
    removeRemote(racer.id);
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2,.65,3.7), new THREE.MeshStandardMaterial({ color: 0xff6bba, metalness: .65, roughness: .28 })); body.position.y=.45;
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(.78,16,12), new THREE.MeshStandardMaterial({ color: 0x182e50, metalness:.5, roughness:.2 })); cockpit.scale.set(1,.65,1.2); cockpit.position.set(0,1.03,-.2);
    group.add(body,cockpit); group.position.set(racer.position.x,racer.position.y,racer.position.z); group.rotation.y=racer.position.yaw||0;
    const parent = getWorld() === 2 ? scene.getObjectByName("QUANTA_RACER_WORLD") : null; (parent || scene).add(group);
    const snapshots = createRemoteSnapshotBuffer();
    pushRemoteSnapshot(snapshots, racer.position, { sequence: racer.sequence, receivedAt: Math.max(0, performance.now() - REMOTE_INTERPOLATION_DELAY_MS) });
    remoteRacers.set(racer.id,{group,target:{...racer.position},snapshots,name:racer.name||"Pilot",progress:racer.progress,lane:racer.lane,speed:racer.speed,laps:racer.laps,sequence:racer.sequence}); updateRoster();
  }
  function sendJoin() {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const base = roomInput.value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,15}$/.test(base)) {
      status.textContent = "Room code must be 3–16 letters, numbers or hyphens.";
      return false;
    }
    const room = privateRoomName || (base + "-w" + getWorld());
    clearRemotes();
    joined = false;
    joinedRoomName = null;
    requestedRoomName = room;
    let accountToken=null;
    try {
      const saved=JSON.parse(sessionStorage.getItem("quanta_account_session_v1")||"null");
      if(saved&&typeof saved.token==="string"&&/^[A-Za-z0-9_-]{30,80}$/.test(saved.token))accountToken=saved.token;
    } catch {}
    if (!sendMultiplayerMessage(socket, { type: "join", room, name: getName(), ...(accountToken?{token:accountToken}:{}) })) { requestedRoomName = null; return false; }
    status.textContent = "Joining " + room + "…";
    lastWorld = getWorld();
    return true;
  }
  function disconnect(clearPrivateRoom = true) {
    connectionGeneration += 1;
    reconnectEnabled = false;
    reconnectAttempts = 0;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (connectionTimeout) { clearTimeout(connectionTimeout); connectionTimeout = null; }
    if (joinTimeout) { clearTimeout(joinTimeout); joinTimeout = null; }
    if (clearPrivateRoom) { privateRoomName = null; privateRoomOwner = false; }
    joined = false;
    selfId = null;
    joinedRoomName = null;
    requestedRoomName = null;
    if (socket) {
      const old = socket;
      socket = null;
      try { if (old.readyState === WebSocket.OPEN) old.send(JSON.stringify({ type: "leave" })); old.close(); } catch {}
    }
    clearRemotes();
    status.textContent = "OFFLINE";
    updateRoster();
  }
  function connectToServer(address, preservePrivateRoom = false, isRetry = false) {
    if (!isRetry) {
      disconnect(!preservePrivateRoom);
      terminalConnectionStatus = null;
      reconnectEnabled = true;
      reconnectAttempts = 0;
      lastServerAddress = address;
    }
    const normalizedAddress = normalizeMultiplayerAddress(address);
    if (!normalizedAddress) {
      reconnectEnabled = false;
      lastServerAddress = "";
      status.textContent = "Enter a valid ws:// or wss:// URL without credentials or a fragment.";
      return false;
    }
    const generation = connectionGeneration;
    status.textContent = "CONNECTING…";
    try {
      const connection = new WebSocket(normalizedAddress);
      socket = connection;
      connection.addEventListener("open", () => {
        if (socket !== connection) return;
        if (connectionTimeout) { clearTimeout(connectionTimeout); connectionTimeout = null; }
        status.textContent = "CONNECTED · joining room";
        const joinSent = sendJoin();
        if (!joinSent) return;
        if (joinTimeout) clearTimeout(joinTimeout);
        joinTimeout = setTimeout(() => {
          joinTimeout = null;
          if (generation === connectionGeneration && socket === connection && !joined && connection.readyState === WebSocket.OPEN) {
            status.textContent = "ROOM JOIN TIMEOUT · Reconnecting…";
            connection.close();
          }
        }, 10000);
      });
      connection.addEventListener("message", (event) => { if (socket !== connection) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (!message || typeof message !== "object" || Array.isArray(message)) return;
        if (message.type === "joined") {
          if (!isExpectedJoinResponse(requestedRoomName, message.room)) return;
          requestedRoomName = null;
          if (joinTimeout) { clearTimeout(joinTimeout); joinTimeout = null; }
          joined = true;
          reconnectAttempts = 0;
          joinedRoomName = message.room;
          selfId = message.selfId;
          for (const player of normalizeRemoteActors(message.players, "Guest", selfId)) addRemote(player);
          const safeRaceActors = new Map(normalizeRemoteActors(message.racePlayers, "Pilot", selfId).map((actor) => [actor.id, actor]));
          for (const racer of Array.isArray(message.racePlayers) ? message.racePlayers : []) {
            const safeActor = safeRaceActors.get(racer?.id);
            if (safeActor) addRemoteRacer({ ...racer, ...safeActor });
          }
          onObjectiveSnapshot(normalizeObjectiveSnapshot(message.objectives));
          onBuildSnapshot(normalizeBuildSnapshot(message.buildBlocks));
          status.textContent = "ONLINE · " + message.room;
          const syncMessage = createJoinSyncMessage({ active: getActive(), world: getWorld(), player: getPlayer(), yaw: getYaw(), raceState: getRaceState() });
          if (syncMessage && socket === connection) sendMultiplayerMessage(connection, syncMessage);
          updateRoster();
        } else if (message.type === "race-state" && message.racer) { addRemoteRacer(message.racer);
        } else if (message.type === "race-finished" && typeof message.elapsedMs === "number" && Number.isFinite(message.elapsedMs) && message.elapsedMs >= 0) {
          const seconds = (message.elapsedMs / 1000).toFixed(2);
          status.textContent = "RACE FINISHED · " + normalizeRemoteName(message.name || "Pilot") + " · " + message.laps + " LAPS · " + seconds + "s";
        } else if (message.type === "player-joined") {
          addRemote(message.player);
        } else if (message.type === "player-moved") {
          const remote = remotes.get(message.id);
          const position = normalizeRemotePosition(message.position);
          if (remote && position && pushRemoteSnapshot(remote.snapshots, position, { sequence: message.sequence, receivedAt: performance.now() })) {
            remote.target = position;
            if (typeof message.name === "string") {
              const nextName = normalizeRemoteName(message.name);
              if (nextName !== remote.name) {
                remote.name = nextName;
                remote.labelContext.clearRect(0, 0, 512, 128);
                remote.labelContext.fillStyle = "rgba(4,17,31,.82)";
                remote.labelContext.beginPath();
                remote.labelContext.roundRect(12, 12, 488, 104, 28);
                remote.labelContext.fill();
                remote.labelContext.strokeStyle = "#79dfff";
                remote.labelContext.lineWidth = 5;
                remote.labelContext.stroke();
                remote.labelContext.fillStyle = "#eafaff";
                remote.labelContext.font = "bold 48px system-ui";
                remote.labelContext.textAlign = "center";
                remote.labelContext.textBaseline = "middle";
                remote.labelContext.fillText(nextName, 256, 64, 450);
                remote.labelTexture.needsUpdate = true;
                updateRoster();
              }
            }
          }
        } else if (message.type === "objective-collected" && typeof message.key === "string") {
          onObjectiveCollected(message.key, message.collectorId || null);
        } else if (message.type === "build-block-placed" && message.block && typeof message.block.id === "string") {
          onBuildEvent({ action: "place", block: message.block });
        } else if (message.type === "build-block-removed" && typeof message.id === "string") {
          onBuildEvent({ action: "remove", id: message.id });
        } else if (message.type === "objective-already-collected" && typeof message.key === "string") {
          onObjectiveCollected(message.key, null);
        } else if (message.type === "quick-chat") {
          showQuickChat(message);
        } else if (message.type === "player-left") {
          removeRemote(message.id);
        } else if (message.type === "error") {
          requestedRoomName = null;
          if (joinTimeout) { clearTimeout(joinTimeout); joinTimeout = null; }
          const code = typeof message.code === "string" ? message.code : "unknown";
          status.textContent = getMultiplayerErrorStatus(code);
          if (isTerminalMultiplayerError(code)) {
            reconnectEnabled = false;
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
            terminalConnectionStatus = status.textContent;
            connection.close();
          }
        } else if (message.type === "left") {
          requestedRoomName = null;
          joined = false;
          joinedRoomName = null;
          clearRemotes();
          updateRoster();
        }
      });
      connection.addEventListener("close", () => {
        if (socket !== connection) return;
        if (connectionTimeout) { clearTimeout(connectionTimeout); connectionTimeout = null; }
        if (joinTimeout) { clearTimeout(joinTimeout); joinTimeout = null; }
        joined = false;
        selfId = null;
        joinedRoomName = null;
        requestedRoomName = null;
        clearRemotes();
        status.textContent = terminalConnectionStatus || "DISCONNECTED";
        terminalConnectionStatus = null;
        updateRoster();
        socket = null;
        if (reconnectEnabled && lastServerAddress && reconnectAttempts < 5) {
          reconnectAttempts += 1;
          const delay = getReconnectDelay(reconnectAttempts);
          status.textContent = "CONNECTION LOST · Reconnecting in " + Math.ceil(delay / 1000) + "s (" + reconnectAttempts + "/5)";
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (generation === connectionGeneration && reconnectEnabled && !socket) connectToServer(lastServerAddress, true, true);
          }, delay);
        } else if (reconnectEnabled) {
          status.textContent = "CONNECTION LOST · Reconnect limit reached. Press CONNECT to try again.";
          reconnectEnabled = false;
        }
      });
      connection.addEventListener("error", () => { if (socket === connection) status.textContent = "CONNECTION FAILED · Check server URL and allowed origins."; });
      connectionTimeout = setTimeout(() => {
        connectionTimeout = null;
        if (generation === connectionGeneration && socket === connection && connection.readyState === WebSocket.CONNECTING) {
          status.textContent = "CONNECTION TIMEOUT · Retrying…";
          connection.close();
        }
      }, 12000);
    } catch {
      reconnectEnabled = false;
      lastServerAddress = "";
      if (connectionTimeout) { clearTimeout(connectionTimeout); connectionTimeout = null; }
      if (joinTimeout) { clearTimeout(joinTimeout); joinTimeout = null; }
      socket = null;
      joined = false;
      selfId = null;
      joinedRoomName = null;
      requestedRoomName = null;
      clearRemotes();
      updateRoster();
      status.textContent = "Could not open the connection. Check the URL and browser support.";
      return false;
    }
    return true;
  }
  connectButton.addEventListener("click", () => connectToServer(urlInput.value.trim()));
  leaveButton.addEventListener("click", () => disconnect(true));
  function joinPrivateRoom(room, world, isOwner = false) {
    if (typeof room !== "string" || !/^[a-z0-9][a-z0-9-]{2,23}$/.test(room) || !/-w[0-7]$/.test(room)) throw new Error("The private room code is invalid.");
    const targetWorld = Number(room.slice(-1));
    if (Number.isInteger(world) && world !== targetWorld) throw new Error("The invite world does not match its room.");
    if (!onWorldChange(targetWorld)) return false;
    privateRoomName = room;
    privateRoomOwner = isOwner === true;
    roomInput.value = room.replace(/-w[0-7]$/, "");
    if (socket && socket.readyState === WebSocket.OPEN && joined && joinedRoomName === room) {
      status.textContent = "ONLINE · " + room;
      return true;
    }
    const apiBase = getAccountApiBase();
    const endpoint = new URL(apiBase);
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    endpoint.pathname = "/multiplayer";
    endpoint.search = "";
    endpoint.hash = "";
    urlInput.value = endpoint.href;
    if (socket && socket.readyState === WebSocket.OPEN) { sendJoin(); return true; }
    return connectToServer(endpoint.href, true);
  }
  async function createPrivateRoom(friendId, roomHint = null) {
    const session = getAccountSession();
    if (!session || typeof session.token !== "string") throw new Error("Sign in before inviting a friend.");
    if (typeof friendId !== "string" || !friendId) throw new Error("Select a valid friend.");
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const random = new Uint8Array(8);
    crypto.getRandomValues(random);
    const slug = Array.from(random, (value) => alphabet[value % alphabet.length]).join("");
    const currentRoom=privateRoomOwner&&privateRoomName&&Number(privateRoomName.slice(-1))===getWorld()?privateRoomName:null;
    const hintedRoom=typeof roomHint==="string"&&/^[a-z0-9][a-z0-9-]{2,23}$/.test(roomHint)&&Number(roomHint.slice(-1))===getWorld()?roomHint:null;
    const room=currentRoom||hintedRoom||("q-"+slug+"-w"+getWorld());
    const result = await requestAccountApi("/api/room-invites", {
      base: getAccountApiBase(), token: session.token, method: "POST", body: { friendId, room }
    });
    joinPrivateRoom(result.invite.room, getWorld(), true);
    return result.invite;
  }
  function update(deltaSeconds = 1 / 60) {
    const interpolationAlpha = getRemoteInterpolationAlpha(deltaSeconds);
    if (socket && socket.readyState === WebSocket.OPEN && joined && getWorld() !== lastWorld) {
      if (privateRoomName && Number(privateRoomName.slice(-1)) !== getWorld()) {
        disconnect(true);
        roomInput.value = "friends";
        lastWorld = getWorld();
        status.textContent = "PRIVATE ROOM LEFT · Join a separate room for this world.";
      } else sendJoin();
    }
    if (socket && socket.readyState === WebSocket.OPEN && joined && getActive() && getWorld() === 2) {
      const now = performance.now();
      if (now - lastSent >= 80) { const state = getRaceState(); if (state) sendMultiplayerMessage(socket, { type: "race", ...state }); lastSent = now; }
    }
    if (socket && socket.readyState === WebSocket.OPEN && joined && getActive() && getWorld() !== 2) {
      const now = performance.now();
      if (now - lastSent >= 80) {
        const player = getPlayer();
        sendMultiplayerMessage(socket, { type: "move", position: { x: player.position.x, y: player.position.y, z: player.position.z, yaw: Math.atan2(Math.sin(getYaw()), Math.cos(getYaw())) } });
        lastSent = now;
      }
    }
    const renderAt = Math.max(0, performance.now() - REMOTE_INTERPOLATION_DELAY_MS);
    for (const remote of remoteRacers.values()) {
      const sample = sampleRemoteSnapshot(remote.snapshots, renderAt) || remote.target;
      remote.group.position.set(sample.x, sample.y, sample.z);
      remote.group.rotation.y = sample.yaw || 0;
    }
    for (const remote of remotes.values()) {
      const sample = sampleRemoteSnapshot(remote.snapshots, renderAt) || remote.target;
      remote.group.position.set(sample.x, sample.y, sample.z);
      remote.group.rotation.y = sample.yaw || 0;
    }
  }
  function placeBuildBlock(block) {
    if (getWorld() !== 7 || !joined || !socket || socket.readyState !== WebSocket.OPEN || !block) return false;
    return sendMultiplayerMessage(socket, { type: "build", action: "place", block });
  }
  function removeBuildBlock(id) {
    if (getWorld() !== 7 || !joined || !socket || socket.readyState !== WebSocket.OPEN || typeof id !== "string") return false;
    return sendMultiplayerMessage(socket, { type: "build", action: "remove", id });
  }
  function collectObjective(key) {
    if (!joined || !socket || socket.readyState !== WebSocket.OPEN || typeof key !== "string") return false;
    return sendMultiplayerMessage(socket, { type: "objective", action: "collect", key });
  }
  return { update, disconnect, collectObjective, placeBuildBlock, removeBuildBlock, createPrivateRoom, joinPrivateRoom, sendQuickChat };
}
