// ─── Socket & State ──────────────────────────────────────────────────────────
const socket = io();

// ── Loading Screen ───────────────────────────────────────────────────────────
(function initLoading() {
  const el = document.getElementById("screen-loading");
  if (!el) return;
  // Hide loading screen once socket connects (or after 3s max)
  const hide = () => {
    el.classList.add("hidden");
    setTimeout(() => el.remove(), 600);
  };
  socket.on("connect", hide);
  setTimeout(hide, 3000);
})();

let state = {
  playerId: null,
  roomCode: null,
  playerName: null,
  isHost: false,
  currentGuess: "",
  gamePhase: "home",
  room: null,
  muted: false,
  hintLetters: {},
  roundCountdownTimer: null,
  timeLimit: 60,
  timeLimitMax: 60,
  wordLength: 5,
  roomType: "normal",
  isWordSetter: false,
  effectiveMode: "solo_race",
};

const EMOJIS = ["👨","👩","👦","👧","🧔","👴","👵","🧒","🐶","🐱","🦊","🐻","🦁","🐯","🐸","🐼","🦄","🤖","👾","🎃","🐙","🦋","🐬","🦅","🌟","🎮","🚀","💎","🔥","⚡"];
const KEYBOARD_ROWS = [
  ["Q","W","E","R","T","Y","U","I","O","P"],
  ["A","S","D","F","G","H","J","K","L"],
  ["ENTER","Z","X","C","V","B","N","M","⌫"]
];

const MODES_NORMAL = [
  { id: "solo_race",   icon: "🏁", label: "Solo Race",   desc: "All guess simultaneously" },
  { id: "time_attack", icon: "⚡", label: "Time Attack", desc: "Beat the clock!" },
  { id: "relay",       icon: "🔄", label: "Relay Mode",  desc: "2 guesses per player" },
  { id: "hint_mode",   icon: "💡", label: "Hint Mode",   desc: "Spend points for hints" },
];
const MODES_CUSTOM = [
  { id: "custom_setter", icon: "✍️", label: "Word Setter", desc: "Each player sets a word!" },
  { id: "solo_race",     icon: "🏁", label: "Solo Race",   desc: "All guess simultaneously" },
  { id: "time_attack",   icon: "⚡", label: "Time Attack", desc: "Beat the clock!" },
  { id: "relay",         icon: "🔄", label: "Relay Mode",  desc: "2 guesses per player" },
  { id: "hint_mode",     icon: "💡", label: "Hint Mode",   desc: "Spend points for hints" },
];
// Sub-modes shown when Word Setter is picked in custom room
const SUBMODES_CUSTOM_SETTER = [
  { id: "solo_race",   icon: "🏁", label: "Solo Race",   desc: "All guess at once" },
  { id: "time_attack", icon: "⚡", label: "Time Attack", desc: "Beat the clock!" },
  { id: "relay",       icon: "🔄", label: "Relay",       desc: "Take turns guessing" },
  { id: "hint_mode",   icon: "💡", label: "Hint Mode",   desc: "Hints cost points" },
];

// ─── Screen Management ───────────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}

// ─── Background Canvas ───────────────────────────────────────────────────────
(function initBgCanvas() {
  const canvas = document.getElementById("bg-canvas");
  const ctx = canvas.getContext("2d");
  let particles = [];
  const COLORS = ["#ff6b6b","#ffd93d","#6bcb77","#4d96ff","#ff9f43","#c084fc","#f472b6","#22d3ee"];

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener("resize", resize);

  for (let i = 0; i < 40; i++) {
    particles.push({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: Math.random() * 3 + 1,
      dx: (Math.random() - 0.5) * 0.4,
      dy: (Math.random() - 0.5) * 0.4,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      alpha: Math.random() * 0.5 + 0.1,
    });
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = p.alpha;
      ctx.fill();
      p.x += p.dx;
      p.y += p.dy;
      if (p.x < 0 || p.x > canvas.width) p.dx *= -1;
      if (p.y < 0 || p.y > canvas.height) p.dy *= -1;
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  }
  draw();
})();

// ─── Build UI ────────────────────────────────────────────────────────────────
function buildEmojiPicker(containerId, hiddenId) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";
  EMOJIS.forEach((em, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "emoji-btn" + (i === 18 ? " selected" : "");
    btn.textContent = em;
    btn.onclick = () => {
      container.querySelectorAll(".emoji-btn").forEach(b => b.classList.remove("selected"));
      btn.classList.add("selected");
      document.getElementById(hiddenId).value = em;
    };
    container.appendChild(btn);
  });
}
buildEmojiPicker("create-emoji-picker", "create-emoji");
buildEmojiPicker("join-emoji-picker", "join-emoji");

function buildModePicker(modes) {
  const picker = document.getElementById("mode-picker");
  picker.innerHTML = "";
  const currentMode = document.getElementById("create-mode").value;
  const validModeIds = modes.map(m => m.id);
  if (!validModeIds.includes(currentMode)) {
    document.getElementById("create-mode").value = modes[0].id;
  }
  modes.forEach(m => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mode-btn" + (document.getElementById("create-mode").value === m.id ? " active" : "");
    btn.innerHTML = `<span class="mb-icon">${m.icon}</span><span class="mb-label">${m.label}</span><span class="mb-desc">${m.desc}</span>`;
    btn.onclick = () => {
      picker.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("create-mode").value = m.id;
      // Show sub-mode picker only for custom_setter
      if (m.id === "custom_setter") {
        buildSubModePicker();
        document.getElementById("submode-section").style.display = "block";
        document.getElementById("time-limit-row").style.display = "none";
      } else {
        document.getElementById("submode-section").style.display = "none";
        document.getElementById("time-limit-row").style.display = m.id === "time_attack" ? "block" : "none";
      }
    };
    picker.appendChild(btn);
  });
  const activeMode = document.getElementById("create-mode").value;
  if (activeMode === "custom_setter") {
    buildSubModePicker();
    document.getElementById("submode-section").style.display = "block";
    document.getElementById("time-limit-row").style.display = "none";
  } else {
    document.getElementById("submode-section").style.display = "none";
    document.getElementById("time-limit-row").style.display = activeMode === "time_attack" ? "block" : "none";
  }
}

function buildSubModePicker() {
  const container = document.getElementById("submode-picker");
  container.innerHTML = "";
  const currentSub = document.getElementById("create-submode").value || "solo_race";
  SUBMODES_CUSTOM_SETTER.forEach(m => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mode-btn" + (currentSub === m.id ? " active" : "");
    btn.innerHTML = `<span class="mb-icon">${m.icon}</span><span class="mb-label">${m.label}</span><span class="mb-desc">${m.desc}</span>`;
    btn.onclick = () => {
      container.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("create-submode").value = m.id;
      // Show time limit row if submode is time_attack
      document.getElementById("time-limit-row").style.display = m.id === "time_attack" ? "block" : "none";
    };
    container.appendChild(btn);
  });
  document.getElementById("time-limit-row").style.display = currentSub === "time_attack" ? "block" : "none";
}
buildModePicker(MODES_NORMAL);

function selectRoomType(type) {
  state.roomType = type;
  document.getElementById("create-roomtype").value = type;
  document.getElementById("btn-normal").classList.toggle("active", type === "normal");
  document.getElementById("btn-custom").classList.toggle("active", type === "custom");
  document.getElementById("normal-options").style.display = type === "normal" ? "block" : "none";
  // Reset mode selection when switching types
  document.getElementById("create-mode").value = type === "normal" ? "solo_race" : "solo_race";
  document.getElementById("submode-section").style.display = "none";
  buildModePicker(type === "normal" ? MODES_NORMAL : MODES_CUSTOM);
  if (type === "custom") {
    document.getElementById("custom-word-section").style.display = "none";
  } else {
    document.getElementById("custom-word-section").style.display = "block";
  }
}

function selectWordLength(n) {
  document.getElementById("create-wordlength").value = n;
  document.querySelectorAll(".wl-btn").forEach((b, i) => {
    b.classList.toggle("active", i + 3 === n);
  });
}

function selectTime(secs) {
  document.getElementById("create-timelimit").value = secs;
  document.querySelectorAll(".time-btn").forEach(b => {
    b.classList.toggle("active", b.textContent === secs + "s");
  });
}

// ─── Room Actions ────────────────────────────────────────────────────────────
function createRoom() {
  const name = document.getElementById("create-name").value.trim();
  if (!name) return showToast("Please enter your name");
  const emoji = document.getElementById("create-emoji").value;
  const gameMode = document.getElementById("create-mode").value;
  const subMode = document.getElementById("create-submode").value || "solo_race";
  const totalRounds = document.getElementById("create-rounds").value;
  const timeLimit = document.getElementById("create-timelimit").value;
  const customWords = document.getElementById("create-customwords").value;
  const roomType = document.getElementById("create-roomtype").value;
  const wordLength = parseInt(document.getElementById("create-wordlength").value) || 5;
  state.playerName = name;
  socket.emit("create_room", { playerName: name, emoji, gameMode, subMode, totalRounds, timeLimit, customWords, roomType, wordLength });
}

function joinRoom() {
  const code = document.getElementById("join-code").value.trim().toUpperCase();
  const name = document.getElementById("join-name").value.trim();
  if (!code) return showToast("Please enter a room code");
  if (!name) return showToast("Please enter your name");
  const emoji = document.getElementById("join-emoji").value;
  state.playerName = name;
  document.getElementById("join-error").textContent = "";
  socket.emit("join_room", { roomCode: code, playerName: name, emoji });
}

function forceStart() { socket.emit("force_start", { roomCode: state.roomCode }); }
function toggleReady() { socket.emit("player_ready", { roomCode: state.roomCode }); }
function nextRound()   { socket.emit("next_round",   { roomCode: state.roomCode }); }
function restartGame() { socket.emit("restart_game", { roomCode: state.roomCode }); }
function useHint()     { socket.emit("use_hint",     { roomCode: state.roomCode }); }
function copyRoomCode() {
  navigator.clipboard.writeText(state.roomCode).then(() => showToast("📋 Room code copied!"));
}

function newGame() {
  state = { ...state, playerId: null, roomCode: null, isHost: false, currentGuess: "", gamePhase: "home", room: null, hintLetters: {}, isWordSetter: false };
  showScreen("screen-home");
}

function exitGame() {
  if (!confirm("Leave the game and return to Home?")) return;
  // Disconnect and reconnect socket so the server cleans up this player
  socket.disconnect();
  socket.connect();
  state = {
    playerId: null, roomCode: null, playerName: state.playerName,
    isHost: false, currentGuess: "", gamePhase: "home",
    room: null, muted: state.muted, hintLetters: {},
    roundCountdownTimer: null, timeLimit: 60, timeLimitMax: 60,
    wordLength: 5, roomType: "normal", isWordSetter: false,
  };
  const oldRelayBoard = document.getElementById("relay-shared-board");
  if (oldRelayBoard) oldRelayBoard.remove();
  showScreen("screen-home");
}

// ─── Word Setter (Custom Mode) ────────────────────────────────────────────────
function onWordSetterInput() {
  const input = document.getElementById("ws-word-input");
  const raw = input.value.toUpperCase().replace(/[^A-Z]/g, "");
  const min = state.room ? (state.room.customMinLength || 3) : 3;
  const max = state.room ? (state.room.customMaxLength || 9) : 9;
  const clamped = raw.slice(0, max);
  input.value = clamped;
  document.getElementById("ws-letter-count").textContent = `${clamped.length} / ${min}–${max} letters`;

  const tilesWrap = document.getElementById("ws-tiles");
  tilesWrap.innerHTML = "";
  for (let i = 0; i < max; i++) {
    const t = document.createElement("div");
    t.className = "ws-tile" + (i < clamped.length ? " filled" : "");
    t.textContent = clamped[i] || "";
    tilesWrap.appendChild(t);
  }
  document.getElementById("ws-error").textContent = "";
}

function submitSetWord() {
  const word = document.getElementById("ws-word-input").value.toUpperCase().trim();
  const min = state.room ? (state.room.customMinLength || 3) : 3;
  const max = state.room ? (state.room.customMaxLength || 9) : 9;
  if (word.length < min || word.length > max) {
    document.getElementById("ws-error").textContent = `Word must be ${min}–${max} letters`;
    return;
  }
  if (!/^[A-Z]+$/.test(word)) {
    document.getElementById("ws-error").textContent = "Letters only please!";
    return;
  }
  socket.emit("set_custom_word", { roomCode: state.roomCode, word });
  document.getElementById("ws-submit-btn").disabled = true;
  document.getElementById("ws-submit-btn").textContent = "✅ Word set!";
}

// ─── Socket Events ────────────────────────────────────────────────────────────
socket.on("room_created", ({ roomCode, playerId }) => {
  state.playerId = playerId;
  state.roomCode = roomCode;
  state.isHost = true;
});

socket.on("join_success", ({ playerId, roomState }) => {
  state.playerId = playerId;
  state.roomCode = roomState.code;
  state.isHost = roomState.hostId === playerId;
  state.room = roomState;
  renderLobby(roomState);
  showScreen("screen-lobby");
});

socket.on("join_error", ({ message }) => {
  document.getElementById("join-error").textContent = message;
});

socket.on("room_updated", (room) => {
  state.room = room;
  state.isHost = room.hostId === state.playerId;
  // Keep effectiveMode in sync with room subMode
  if (room.subMode) {
    state.effectiveMode = room.subMode;
  } else if (room.gameMode !== "custom_setter") {
    state.effectiveMode = room.gameMode;
  }

  if (room.phase === "lobby") {
    renderLobby(room);
    if (!document.getElementById("screen-lobby").classList.contains("active") &&
        !document.getElementById("screen-gameover").classList.contains("active")) {
      showScreen("screen-lobby");
    }
  }
  if (room.phase === "playing") {
    const me = room.players[state.playerId];
    if (me) {
      document.getElementById("game-score").textContent = `${me.score} pts`;
      if (me.guesses && me.guesses.length > 0) {
        updateKeyboardColors(me.guesses, me.colors);
      }
    }
    renderOpponents(room);
    document.getElementById("game-round-info").textContent = `Round ${room.currentRound}/${room.totalRounds}`;
  }
});

socket.on("word_setter_prompt", ({ setterIds, minLength, maxLength, round }) => {
  const isSetterThisRound = setterIds.includes(state.playerId);
  showScreen("screen-wordsetter");
  state.gamePhase = "wordsetter";
  state.isWordSetter = isSetterThisRound;

  document.getElementById("ws-word-input").value = "";
  document.getElementById("ws-letter-count").textContent = `${minLength}–${maxLength} letters`;
  document.getElementById("ws-tiles").innerHTML = "";
  document.getElementById("ws-error").textContent = "";
  document.getElementById("ws-submit-btn").disabled = false;
  document.getElementById("ws-submit-btn").textContent = "🔒 Set This Word!";

  if (state.room) {
    for (let i = 0; i < maxLength; i++) {
      const t = document.createElement("div");
      t.className = "ws-tile";
      document.getElementById("ws-tiles").appendChild(t);
    }
  }

  if (isSetterThisRound) {
    document.getElementById("ws-title").textContent = "Your turn to set the word!";
    document.getElementById("ws-subtitle").textContent = `Type a word between ${minLength} and ${maxLength} letters. Others will guess it!`;
    document.getElementById("ws-input-wrap").style.display = "flex";
    document.getElementById("ws-waiting").style.display = "none";
  } else {
    const setters = setterIds.map(id => state.room?.players[id]?.name || "Someone").join(" & ");
    document.getElementById("ws-title").textContent = "Get ready to guess!";
    document.getElementById("ws-input-wrap").style.display = "none";
    document.getElementById("ws-waiting").style.display = "block";
    document.getElementById("ws-setter-name").textContent = `${setters} is choosing a word...`;
  }
});

socket.on("game_started", ({ round, mode, subMode, effectiveMode, totalRounds, wordLength }) => {
  state.currentGuess = "";
  state.hintLetters = {};
  state.gamePhase = "playing";
  state.wordLength = wordLength || 5;
  state.effectiveMode = effectiveMode || mode;
  showScreen("screen-game");

  // Remove relay shared board from previous round
  const oldRelayBoard = document.getElementById("relay-shared-board");
  if (oldRelayBoard) oldRelayBoard.remove();

  // FIX: Clear player guesses/colors in local state so buildGrid doesn't re-render old guesses
  if (state.room && state.room.players) {
    for (const p of Object.values(state.room.players)) {
      p.guesses = [];
      p.colors = [];
      p.attemptsUsed = 0;
      p.solved = false;
    }
  }

  document.getElementById("game-room-code").textContent = state.roomCode;
  document.getElementById("game-round-info").textContent = `Round ${round}/${totalRounds}`;
  document.getElementById("game-score").textContent = "0 pts";

  const modeLabels = {
    solo_race: "🏁 Solo Race", time_attack: "⚡ Time Attack",
    relay: "🔄 Relay", hint_mode: "💡 Hint Mode",
    custom_setter: "✍️ Word Setter"
  };
  // Show badge: if custom_setter with subMode, show both
  let badge = modeLabels[mode] || mode;
  if (mode === "custom_setter" && subMode && subMode !== "solo_race") {
    badge = `✍️ Setter + ${modeLabels[subMode] || subMode}`;
  }
  document.getElementById("topbar-mode-badge").textContent = badge;

  const eff = state.effectiveMode;
  document.getElementById("time-attack-bar-wrap").style.display = eff === "time_attack" ? "flex" : "none";
  if (eff === "time_attack") {
    state.timeLimitMax = state.room ? state.room.timeLimit : 60;
    updateTimerBar(state.timeLimitMax, state.timeLimitMax);
    document.getElementById("time-attack-secs").textContent = state.timeLimitMax + "s";
  }

  document.getElementById("hint-btn-wrap").style.display = eff === "hint_mode" ? "block" : "none";
  document.getElementById("hint-row").style.display = eff === "hint_mode" ? "flex" : "none";

  buildGrid();
  buildKeyboard();
  buildHintRow();
});

socket.on("timer_tick", ({ timeRemaining }) => {
  const max = state.timeLimitMax || 60;
  updateTimerBar(timeRemaining, max);
  document.getElementById("time-attack-secs").textContent = timeRemaining + "s";
  if (timeRemaining <= 10) {
    document.getElementById("time-attack-fill").classList.add("danger");
    playSound("tick");
  }
});

socket.on("guess_made", ({ playerId, guess, colors, attemptsUsed, solved, relaySharedGuesses, relaySharedColors, relayTurnIndex }) => {
  const effectiveMode = state.effectiveMode || (state.room && state.room.gameMode);
  const isRelay = effectiveMode === "relay" || (state.room && state.room.gameMode === "custom_setter");

  if (playerId === state.playerId) {
    // In relay mode, personal grid is unused — shared board shows everything
    if (!isRelay) {
      revealGuess(guess, colors, attemptsUsed - 1);
    }
    if (solved) {
      setTimeout(() => { playSound("correct"); launchConfetti(); }, colors.length * 350);
    } else {
      playSound("wrong");
    }
    state.currentGuess = "";
    if (state.room && state.room.players[state.playerId]) {
      const me = state.room.players[state.playerId];
      me.guesses = [...(me.guesses || []), guess];
      me.colors  = [...(me.colors  || []), colors];
      me.attemptsUsed = attemptsUsed;
      me.solved = solved;
      if (!isRelay) updateKeyboardColors(me.guesses, me.colors);
    }
    updateCurrentRow();
  } else {
    if (state.room && state.room.players[playerId]) {
      const them = state.room.players[playerId];
      them.guesses = [...(them.guesses || []), guess];
      them.colors  = [...(them.colors  || []), colors];
      them.attemptsUsed = attemptsUsed;
      them.solved = solved;
    }
  }
  if (isRelay) {
    if (state.room) state.room.relayTurnIndex = relayTurnIndex;
    updateRelayBoard(relaySharedGuesses || [], relaySharedColors || [], relayTurnIndex);
    if (state.room) renderOpponents(state.room);
  }
});

socket.on("round_over", ({ word, playerResults, roundNumber }) => {
  if (state.roundCountdownTimer) clearInterval(state.roundCountdownTimer);
  showScreen("screen-roundover");
  renderRoundOver(word, playerResults, roundNumber);
  launchConfetti();
  playSound("fanfare");
});

socket.on("game_over", ({ players }) => {
  if (state.roundCountdownTimer) clearInterval(state.roundCountdownTimer);
  showScreen("screen-gameover");
  renderGameOver(players);
  launchConfetti();
  playSound("fanfare");
});

socket.on("hint_received", ({ position, letter }) => {
  state.hintLetters[position] = letter;
  updateHintRow();
  showToast(`💡 Hint: Position ${position + 1} is "${letter}"`);
});

socket.on("score_updated", ({ playerId, score }) => {
  if (playerId === state.playerId && state.room) {
    state.room.players[playerId].score = score;
    document.getElementById("game-score").textContent = `${score} pts`;
  }
});

socket.on("toast", ({ message }) => showToast(message));

// ─── Lobby Render ─────────────────────────────────────────────────────────────
function renderLobby(room) {
  document.getElementById("lobby-room-code").textContent = room.code;
  const players = Object.values(room.players);

  document.getElementById("lobby-players").innerHTML = players.map(p => `
    <div class="player-card ${room.hostId === p.id ? 'is-host' : ''}">
      <span class="p-emoji">${p.emoji}</span>
      <span class="p-name">${escHtml(p.name)}</span>
      ${room.hostId === p.id ? '<span class="p-host">👑 Host</span>' : ''}
      ${p.isReady ? '<span class="p-ready">✓ Ready</span>' : '<span class="p-waiting">Waiting...</span>'}
    </div>`).join("");

  const modeLabels = {
    solo_race: "Solo Race", time_attack: "Time Attack",
    relay: "Relay Mode", hint_mode: "Hint Mode", custom_setter: "Word Setter"
  };
  const typeLabel = room.roomType === "custom" ? "Custom" : "Normal";
  let modeDisplay = modeLabels[room.gameMode] || room.gameMode;
  if (room.gameMode === "custom_setter" && room.subMode && room.subMode !== "solo_race") {
    modeDisplay = `Word Setter + ${modeLabels[room.subMode] || room.subMode}`;
  }
  document.getElementById("lobby-meta").textContent =
    `${typeLabel} · ${modeDisplay} · ${room.totalRounds} Rounds`;

  const hostCtrl = document.getElementById("host-controls");
  const guestCtrl = document.getElementById("guest-controls");
  if (state.isHost) {
    hostCtrl.style.display = "block";
    guestCtrl.style.display = "none";
    document.getElementById("btn-force-start").disabled = players.length < 1;
  } else {
    hostCtrl.style.display = "none";
    guestCtrl.style.display = "block";
    const me = room.players[state.playerId];
    document.getElementById("btn-ready").textContent = me && me.isReady ? "✓ Ready!" : "✋ I'm Ready!";
  }
  const allReady = players.length > 0 && players.every(p => p.isReady);
  document.getElementById("lobby-waiting").style.display = allReady ? "none" : "block";
}

// ─── Game Grid ────────────────────────────────────────────────────────────────
function buildGrid() {
  const wl = state.wordLength || 5;
  const grid = document.getElementById("guess-grid");
  grid.innerHTML = "";
  const rows = state.room && state.room.gameMode === "custom_setter" ? 8 : 6;
  for (let r = 0; r < rows; r++) {
    const row = document.createElement("div");
    row.className = "guess-row";
    row.id = `row-${r}`;
    for (let c = 0; c < wl; c++) {
      const tile = document.createElement("div");
      tile.className = "tile";
      tile.id = `tile-${r}-${c}`;
      row.appendChild(tile);
    }
    grid.appendChild(row);
  }
  // Always start fresh — state.room player data is cleared in game_started handler
  updateCurrentRow();
}

function buildKeyboard() {
  const kb = document.getElementById("keyboard");
  kb.innerHTML = "";
  KEYBOARD_ROWS.forEach(row => {
    const rowEl = document.createElement("div");
    rowEl.className = "key-row";
    row.forEach(k => {
      const btn = document.createElement("button");
      btn.className = "key" + (k.length > 1 ? " wide" : "");
      btn.textContent = k;
      btn.dataset.key = k;
      btn.onclick = () => handleKey(k);
      rowEl.appendChild(btn);
    });
    kb.appendChild(rowEl);
  });
}

function buildHintRow() {
  const row = document.getElementById("hint-row");
  row.innerHTML = "";
  const wl = state.wordLength || 5;
  for (let i = 0; i < wl; i++) {
    const tile = document.createElement("div");
    tile.className = "hint-tile";
    tile.id = `hint-${i}`;
    tile.textContent = state.hintLetters[i] || "";
    row.appendChild(tile);
  }
}

function updateHintRow() {
  const wl = state.wordLength || 5;
  for (let i = 0; i < wl; i++) {
    const tile = document.getElementById(`hint-${i}`);
    if (tile) tile.textContent = state.hintLetters[i] || "";
  }
}

function updateCurrentRow() {
  if (!state.room) return;
  const me = state.room.players[state.playerId];
  if (!me) return;
  const effectiveMode = state.effectiveMode || state.room.gameMode;
  const isRelayStyle = effectiveMode === "relay" || state.room.gameMode === "custom_setter";
  const rowIdx = isRelayStyle
    ? (state.room.relaySharedGuesses ? state.room.relaySharedGuesses.length : 0)
    : me.attemptsUsed;
  const wl = state.wordLength || 5;
  const maxRows = state.room.gameMode === "custom_setter" ? 8 : 6;
  if (rowIdx >= maxRows) return;
  for (let c = 0; c < wl; c++) {
    const tile = document.getElementById(`tile-${rowIdx}-${c}`);
    if (!tile) continue;
    tile.className = "tile current-row";
    tile.textContent = state.currentGuess[c] || "";
    if (state.currentGuess[c]) tile.classList.add("filled");
  }
}

function revealGuess(guess, colors, rowIdx, animate = true) {
  for (let c = 0; c < guess.length; c++) {
    const tile = document.getElementById(`tile-${rowIdx}-${c}`);
    if (!tile) continue;
    const color = colors[c];
    const delay = animate ? c * 320 : 0;
    setTimeout(() => {
      tile.textContent = guess[c];
      tile.className = `tile ${color}`;
      if (animate) { tile.classList.add("flip"); playSound("flip"); }
    }, delay);
  }
}

// ─── Keyboard Input ───────────────────────────────────────────────────────────
document.addEventListener("keydown", (e) => {
  if (state.gamePhase !== "playing") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toUpperCase();
  if (key === "ENTER") handleKey("ENTER");
  else if (key === "BACKSPACE") handleKey("⌫");
  else if (/^[A-Z]$/.test(key)) handleKey(key);
});

function handleKey(key) {
  if (state.gamePhase !== "playing") return;
  if (!state.room) return;
  const me = state.room.players[state.playerId];
  if (!me) return;
  const maxRows = state.room.gameMode === "custom_setter" ? 8 : 6;
  const effectiveMode = state.effectiveMode || state.room.gameMode;
  const isRelayStyle = effectiveMode === "relay" || state.room.gameMode === "custom_setter";

  // In relay-style mode, check shared guess count instead of personal attempts
  if (isRelayStyle) {
    const sharedCount = state.room.relaySharedGuesses ? state.room.relaySharedGuesses.length : 0;
    if (me.solved || sharedCount >= maxRows) return;
  } else {
    if (me.solved || me.attemptsUsed >= maxRows) return;
  }

  // Turn check for pure relay mode
  if (state.room.gameMode === "relay") {
    const playerIds = Object.keys(state.room.players);
    const currentId = playerIds[state.room.relayTurnIndex % playerIds.length];
    if (currentId !== state.playerId) return;
  }

  // Turn check for custom_setter with relay subMode
  if (state.room.gameMode === "custom_setter" && effectiveMode === "relay") {
    const guesserIds = Object.keys(state.room.players).filter(id => id !== state.room.currentSetterId);
    if (guesserIds.length > 1) {
      const currentId = guesserIds[state.room.relayTurnIndex % guesserIds.length];
      if (currentId !== state.playerId) return;
    }
  }

  const wl = state.wordLength || 5;

  if (key === "⌫") {
    state.currentGuess = state.currentGuess.slice(0, -1);
    updateCurrentRow();
  } else if (key === "ENTER") {
    if (state.currentGuess.length !== wl) {
      const rowIdx = isRelayStyle
        ? (state.room.relaySharedGuesses ? state.room.relaySharedGuesses.length : 0)
        : me.attemptsUsed;
      shakeRow(rowIdx);
      showToast(`Word must be ${wl} letters!`);
      return;
    }
    socket.emit("submit_guess", { roomCode: state.roomCode, guess: state.currentGuess });
  } else if (/^[A-Z]$/.test(key) && state.currentGuess.length < wl) {
    state.currentGuess += key;
    updateCurrentRow();
  }
}

function shakeRow(rowIdx) {
  const row = document.getElementById(`row-${rowIdx}`);
  if (!row) return;
  row.classList.remove("shake");
  void row.offsetWidth;
  row.classList.add("shake");
}

// ─── Game Render ──────────────────────────────────────────────────────────────
function renderOpponents(room) {
  const panel = document.getElementById("opponents-panel");
  panel.innerHTML = "";
  const playerIds = Object.keys(room.players);
  const effectiveMode = state.effectiveMode || room.gameMode;
  const isRelayStyle = effectiveMode === "relay" || room.gameMode === "custom_setter";
  const activeRelayId = isRelayStyle
    ? playerIds[room.relayTurnIndex % playerIds.length]
    : null;

  Object.values(room.players).forEach(p => {
    if (p.id === state.playerId) return;
    const isActive = activeRelayId === p.id;
    const card = document.createElement("div");
    card.className = "opponent-card" + (isActive ? " active-turn" : "") + (p.solved ? " solved-card" : "");

    const wl = room.wordLength || 5;
    const maxRows = room.gameMode === "custom_setter" ? 8 : 6;
    const miniRows = Array.from({ length: maxRows }, (_, r) => {
      const colors = p.colors[r] || [];
      const tiles = Array.from({ length: wl }, (_, c) =>
        `<div class="mini-tile ${colors[c] || ''}"></div>`).join("");
      return `<div class="mini-row">${tiles}</div>`;
    }).join("");

    card.innerHTML = `
      <div class="opp-header">
        <span class="opp-emoji">${p.emoji}</span>
        <span class="opp-name">${escHtml(p.name)}</span>
        <span class="opp-score">${p.score}pt</span>
      </div>
      <div style="font-size:0.7rem;color:var(--muted);margin-bottom:5px;font-weight:700;">
        ${p.solved ? '<span style="color:var(--green)">✅ Solved!</span>' : `${p.attemptsUsed}/${maxRows}`}
        ${isActive ? ' · <span style="color:var(--green)">🎮 Turn</span>' : ''}
      </div>
      <div class="mini-grid">${miniRows}</div>`;
    panel.appendChild(card);
  });

  if (isRelayStyle) {
    const relayInfo = document.getElementById("relay-info");
    relayInfo.style.display = "block";
    const activePlayer = room.players[activeRelayId];
    if (activePlayer) {
      relayInfo.textContent = activeRelayId === state.playerId
        ? "🎮 It's YOUR turn to guess!"
        : `🎮 ${activePlayer.name} is guessing...`;
    }
  }
}

function updateRelayBoard(sharedGuesses, sharedColors, relayTurnIndex) {
  const room = state.room;
  if (!room) return;
  const effectiveMode = state.effectiveMode || room.gameMode;
  const isRelayStyle = effectiveMode === "relay" || room.gameMode === "custom_setter";
  if (!isRelayStyle) return;

  // In relay mode: the shared guess grid is shown in the opponents panel area
  // Each player's own grid only shows their personal attempts (none, since it's shared)
  // We render the shared board in a dedicated area inside game-right
  let sharedBoard = document.getElementById("relay-shared-board");
  if (!sharedBoard) {
    sharedBoard = document.createElement("div");
    sharedBoard.id = "relay-shared-board";
    sharedBoard.className = "relay-shared-board";
    const gameRight = document.querySelector(".game-right");
    if (gameRight) gameRight.insertBefore(sharedBoard, gameRight.firstChild);
  }

  const wl = room.wordLength || 5;
  const maxRows = room.gameMode === "custom_setter" ? 8 : 6;

  sharedBoard.innerHTML = `<h3 class="live-title">🔄 Shared Board</h3>`;
  const grid = document.createElement("div");
  grid.className = "relay-grid";

  for (let r = 0; r < maxRows; r++) {
    const row = document.createElement("div");
    row.className = "guess-row";
    const g = sharedGuesses[r] || "";
    const c = sharedColors[r] || [];
    for (let col = 0; col < wl; col++) {
      const tile = document.createElement("div");
      tile.className = "tile" + (g[col] ? ` ${c[col] || ""}` : "");
      tile.textContent = g[col] || "";
      row.appendChild(tile);
    }
    grid.appendChild(row);
  }
  sharedBoard.appendChild(grid);

  // Update keyboard colors based on shared guesses (visible to everyone)
  updateKeyboardColors(sharedGuesses, sharedColors);
}

function updateKeyboardColors(guesses, colors) {
  const letterColors = {};
  const priority = { green: 3, yellow: 2, gray: 1 };
  guesses.forEach((g, gi) => {
    const c = colors[gi] || [];
    g.split("").forEach((ch, ci) => {
      const existing = letterColors[ch];
      if (!existing || (priority[c[ci]] || 0) > (priority[existing] || 0)) {
        letterColors[ch] = c[ci];
      }
    });
  });
  document.querySelectorAll(".key").forEach(btn => {
    const k = btn.dataset.key;
    if (k && k.length === 1) btn.className = "key " + (letterColors[k] || "");
  });
}

function updateTimerBar(remaining, max) {
  const pct = Math.max(0, remaining / max * 100);
  document.getElementById("time-attack-fill").style.width = pct + "%";
  document.getElementById("time-attack-secs").textContent = remaining + "s";
}

// ─── Round Over ───────────────────────────────────────────────────────────────
function renderRoundOver(word, playerResults, roundNumber) {
  document.getElementById("roundover-title").textContent = `Round ${roundNumber} Complete!`;
  const wordEl = document.getElementById("roundover-word");
  wordEl.innerHTML = word.split("").map(l => `<div class="tile green">${l}</div>`).join("");

  const medals = ["🥇","🥈","🥉"];
  const table = document.getElementById("roundover-leaderboard");
  table.innerHTML = `
    <tr><th>Rank</th><th>Player</th><th>Guesses</th><th>Round Pts</th><th>Total</th></tr>
    ${playerResults.map((p, i) => `
      <tr class="${i < 3 ? `podium-${i+1}` : ''}">
        <td>${medals[i] || "#" + (i+1)}</td>
        <td>${p.emoji} ${escHtml(p.name)}</td>
        <td>${p.solved ? p.attemptsUsed : "—"}</td>
        <td class="points">+${p.roundScore || 0}</td>
        <td>${p.score}</td>
      </tr>`).join("")}`;

  let secs = 8;
  document.getElementById("roundover-countdown").textContent = `Next round in ${secs}s...`;
  if (state.roundCountdownTimer) clearInterval(state.roundCountdownTimer);
  state.roundCountdownTimer = setInterval(() => {
    secs--;
    if (secs <= 0) { clearInterval(state.roundCountdownTimer); document.getElementById("roundover-countdown").textContent = ""; }
    else document.getElementById("roundover-countdown").textContent = `Next round in ${secs}s...`;
  }, 1000);
  document.getElementById("host-next-btn").style.display = state.isHost ? "block" : "none";
}

// ─── Game Over ────────────────────────────────────────────────────────────────
function renderGameOver(players) {
  const winner = players[0];
  document.getElementById("winner-announce").textContent =
    winner ? `${winner.emoji} ${winner.name} wins with ${winner.score} pts!` : "No winner";
  const medals = ["🥇","🥈","🥉"];
  const table = document.getElementById("gameover-leaderboard");
  table.innerHTML = `
    <tr><th>Rank</th><th>Player</th><th>Final Score</th></tr>
    ${players.map((p, i) => `
      <tr class="${i < 3 ? `podium-${i+1}` : ''}">
        <td>${medals[i] || "#" + (i+1)}</td>
        <td>${p.emoji} ${escHtml(p.name)}</td>
        <td class="points">${p.score}</td>
      </tr>`).join("")}`;
}

// ─── Mute ─────────────────────────────────────────────────────────────────────
function toggleMute() {
  state.muted = !state.muted;
  document.getElementById("btn-mute").textContent = state.muted ? "🔇" : "🔊";
}

// ─── Sound ────────────────────────────────────────────────────────────────────
let audioCtx = null;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}
function playSound(type) {
  if (state.muted) return;
  try {
    const ctx = getAudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    if (type === "flip") {
      osc.frequency.setValueAtTime(600, now);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.start(now); osc.stop(now + 0.07);
    } else if (type === "correct") {
      [440, 550, 660, 880].forEach((freq, i) => {
        const o2 = ctx.createOscillator(); const g2 = ctx.createGain();
        o2.connect(g2); g2.connect(ctx.destination);
        o2.frequency.setValueAtTime(freq, now + i * 0.1);
        g2.gain.setValueAtTime(0.12, now + i * 0.1);
        g2.gain.exponentialRampToValueAtTime(0.001, now + i * 0.1 + 0.2);
        o2.start(now + i * 0.1); o2.stop(now + i * 0.1 + 0.2);
      });
    } else if (type === "wrong") {
      osc.frequency.setValueAtTime(200, now); osc.type = "square";
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now); osc.stop(now + 0.15);
    } else if (type === "tick") {
      osc.frequency.setValueAtTime(900, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
      osc.start(now); osc.stop(now + 0.04);
    } else if (type === "fanfare") {
      [523, 659, 784, 1047].forEach((freq, i) => {
        const o2 = ctx.createOscillator(); const g2 = ctx.createGain();
        o2.connect(g2); g2.connect(ctx.destination);
        o2.frequency.setValueAtTime(freq, now + i * 0.12);
        g2.gain.setValueAtTime(0.14, now + i * 0.12);
        g2.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.25);
        o2.start(now + i * 0.12); o2.stop(now + i * 0.12 + 0.25);
      });
    }
  } catch(e) {}
}

// ─── Confetti ─────────────────────────────────────────────────────────────────
async function launchConfetti() {
  try {
    const { default: confetti } = await import("https://cdn.jsdelivr.net/npm/canvas-confetti@1.6.0/dist/confetti.module.mjs");
    confetti({ particleCount: 180, spread: 90, origin: { y: 0.6 },
      colors: ["#ff6b6b","#ffd93d","#6bcb77","#4d96ff","#ff9f43","#c084fc"] });
  } catch(e) {}
}

// ─── Toast ────────────────────────────────────────────────────────────────────
function showToast(message, duration = 3000) {
  const container = document.getElementById("toasts");
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), duration + 100);
}

// ─── Utility ──────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
