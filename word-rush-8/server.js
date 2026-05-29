const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");
const compression = require("compression");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*", methods: ["GET","POST"] } });

app.use(compression());
app.use(express.static(path.join(__dirname)));

// ─── Word list ────────────────────────────────────────────────────────────────
let SERVER_WORDS_BY_LEN = {};
try {
  const wordsFile = fs.readFileSync(path.join(__dirname, "words.js"), "utf8");
  const match = wordsFile.match(/window\.WORDS\s*=\s*(\[[\s\S]*?\])/);
  if (match) {
    const all = JSON.parse(match[1]);
    for (const w of all) {
      if (/^[A-Z]+$/.test(w)) {
        const l = w.length;
        if (!SERVER_WORDS_BY_LEN[l]) SERVER_WORDS_BY_LEN[l] = [];
        SERVER_WORDS_BY_LEN[l].push(w);
      }
    }
  }
} catch(e) {
  SERVER_WORDS_BY_LEN[5] = ["CRANE","STARE","PLATE","LIGHT","BRAVE","CHAIR","FLAME","PLANT","STONE","TRAIN"];
}

// Fallback words for lengths without enough entries
const FALLBACK = {
  3: ["CAT","DOG","SUN","RUN","FUN","HOT","BIG","MAN","DAY","SKY","RED","CAR","AIR","EAT","SEA"],
  4: ["LOVE","DARK","FIRE","BLUE","GAME","RACE","MOON","STAR","BIRD","FISH","GOLD","LAKE","TREE","WIND","ROAD"],
  6: ["BRIDGE","CASTLE","DANCER","ROCKET","ORANGE","SILVER","FOREST","BUTTER","YELLOW","CANDLE","GARDEN","TEMPLE"],
  7: ["CABINET","DOLPHIN","FANTASY","JOURNEY","LANTERN","MYSTERY","NOTHING","PROBLEM","CAPITAL","DIAMOND"],
  8: ["ABSOLUTE","BASEBALL","CARNIVAL","DAUGHTER","FOOTBALL","GRATEFUL","LANGUAGE","MOUNTAIN","TOGETHER"],
  9: ["ADVENTURE","BEAUTIFUL","CHOCOLATE","DANGEROUS","EVERYBODY","FAVOURITE","KNOWLEDGE","WONDERFUL"],
};
for (const [l, words] of Object.entries(FALLBACK)) {
  if (!SERVER_WORDS_BY_LEN[l] || SERVER_WORDS_BY_LEN[l].length < 5) {
    SERVER_WORDS_BY_LEN[l] = words;
  }
}

// ─── In-memory state ──────────────────────────────────────────────────────────
const rooms = {};

// ─── Helpers ──────────────────────────────────────────────────────────────────
function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (rooms[code]);
  return code;
}

function checkGuess(guess, word) {
  const len = word.length;
  const result = Array(len).fill("gray");
  const wordUsed = Array(len).fill(false);
  const guessUsed = Array(len).fill(false);
  for (let i = 0; i < len; i++) {
    if (guess[i] === word[i]) {
      result[i] = "green"; wordUsed[i] = true; guessUsed[i] = true;
    }
  }
  for (let i = 0; i < len; i++) {
    if (guessUsed[i]) continue;
    for (let j = 0; j < len; j++) {
      if (!wordUsed[j] && guess[i] === word[j]) {
        result[i] = "yellow"; wordUsed[j] = true; break;
      }
    }
  }
  return result;
}

function pickWord(room) {
  if (room.useCustomWords && room.wordList && room.wordList.length >= 3) {
    return room.wordList[Math.floor(Math.random() * room.wordList.length)];
  }
  const wl = room.wordLength || 5;
  const list = SERVER_WORDS_BY_LEN[wl] || SERVER_WORDS_BY_LEN[5] || ["CRANE"];
  return list[Math.floor(Math.random() * list.length)];
}

function getSafeRoom(room) {
  // Temporarily convert Sets to Arrays for JSON serialization
  for (const p of Object.values(room.players)) {
    if (p.hintedPositions instanceof Set) p.hintedPositions = [...p.hintedPositions];
  }
  const safe = JSON.parse(JSON.stringify(room));
  // Restore Sets
  for (const p of Object.values(room.players)) {
    if (Array.isArray(p.hintedPositions)) p.hintedPositions = new Set(p.hintedPositions);
  }
  if (["playing","lobby","wordsetter"].includes(safe.phase)) safe.word = null;
  return safe;
}

function allPlayersDone(room) {
  const players = Object.values(room.players);
  if (!players.length) return false;
  const isWordSetterMode = room.gameMode === "custom_setter" || room.gameMode === "word_setter";
  const maxAttempts = isWordSetterMode ? 8 : 6;
  return players.every(p => p.solved || p.attemptsUsed >= maxAttempts);
}

function makePlayer(id, name, emoji) {
  return {
    id, name: (name || "Player").slice(0, 20),
    emoji: emoji || "👾",
    score: 0, guesses: [], colors: [],
    solved: false, attemptsUsed: 0,
    solvedAt: null, hintsUsed: 0,
    isReady: false, roundScore: 0,
  };
}

// ─── Word Setter Phase ────────────────────────────────────────────────────────
function getSetterForRound(room) {
  const playerIds = Object.keys(room.players);
  if (!playerIds.length) return null;
  const idx = (room.currentRound - 1) % playerIds.length;
  return playerIds[idx];
}

function startWordSetterPhase(roomCode) {
  const room = rooms[roomCode];
  if (!room) return;
  room.phase = "wordsetter";
  room.customWordReady = false;
  room.word = null;

  const setterId = getSetterForRound(room);
  room.currentSetterId = setterId;

  const setter = room.players[setterId];
  io.to(roomCode).emit("toast", { message: `👑 ${setter ? setter.name : "Someone"} is choosing the word!` });
  io.to(roomCode).emit("word_setter_prompt", {
    setterIds: [setterId],
    minLength: room.customMinLength || 3,
    maxLength: room.customMaxLength || 9,
    round: room.currentRound,
  });
  io.to(roomCode).emit("room_updated", getSafeRoom(room));

  // 60s timeout — pick random word if setter doesn't respond
  room.setterTimeout = setTimeout(() => {
    if (!rooms[roomCode] || rooms[roomCode].phase !== "wordsetter") return;
    const min = room.customMinLength || 3;
    const max = room.customMaxLength || 9;
    const fallbackLen = Math.floor(Math.random() * (max - min + 1)) + min;
    const list = SERVER_WORDS_BY_LEN[fallbackLen] || SERVER_WORDS_BY_LEN[5] || ["CRANE"];
    room.word = list[Math.floor(Math.random() * list.length)];
    room.wordLength = room.word.length;
    io.to(roomCode).emit("toast", { message: "⏱ Setter took too long — random word selected!" });
    startGamePlaying(roomCode);
  }, 60000);
}

// ─── Start Game ───────────────────────────────────────────────────────────────
function startGame(roomCode) {
  const room = rooms[roomCode];
  if (!room) return;
  if (room.timerInterval) { clearInterval(room.timerInterval); room.timerInterval = null; }

  for (const player of Object.values(room.players)) {
    player.guesses = []; player.colors = [];
    player.solved = false; player.attemptsUsed = 0;
    player.solvedAt = null; player.hintsUsed = 0;
    player.isReady = false; player.roundScore = 0;
    player.hintedPositions = new Set();
  }
  room.relayTurnIndex = 0;
  room.relayGuessesThisTurn = 0;
  room.relaySharedGuesses = [];
  room.relaySharedColors = [];

  if (room.gameMode === "custom_setter" || room.gameMode === "word_setter") {
    startWordSetterPhase(roomCode);
  } else {
    room.word = pickWord(room);
    room.wordLength = room.word.length;
    startGamePlaying(roomCode);
  }
}

function startGamePlaying(roomCode) {
  const room = rooms[roomCode];
  if (!room) return;
  if (room.setterTimeout) { clearTimeout(room.setterTimeout); room.setterTimeout = null; }

  room.phase = "playing";
  room.timeRemaining = room.timeLimit;

  // effectiveMode: for word_setter/custom_setter, the actual gameplay style is stored in subMode
  const isWordSetterMode = room.gameMode === "custom_setter" || room.gameMode === "word_setter";
  const effectiveMode = (isWordSetterMode && room.subMode) ? room.subMode : room.gameMode;

  io.to(roomCode).emit("game_started", {
    wordLength: room.word.length,
    round: room.currentRound,
    mode: room.gameMode,
    subMode: room.subMode || null,
    effectiveMode,
    totalRounds: room.totalRounds,
  });
  io.to(roomCode).emit("room_updated", getSafeRoom(room));

  if (effectiveMode === "time_attack") {
    if (room.timerInterval) { clearInterval(room.timerInterval); room.timerInterval = null; }
    room.timeRemaining = room.timeLimit;
    room.timerInterval = setInterval(() => {
      if (!rooms[roomCode] || room.phase !== "playing") {
        clearInterval(room.timerInterval); room.timerInterval = null; return;
      }
      room.timeRemaining--;
      io.to(roomCode).emit("timer_tick", { timeRemaining: room.timeRemaining });
      if (room.timeRemaining === 30) io.to(roomCode).emit("toast", { message: "⏰ 30 seconds remaining!" });
      if (room.timeRemaining === 10) io.to(roomCode).emit("toast", { message: "⚠️ 10 seconds left!" });
      if (room.timeRemaining <= 0) {
        clearInterval(room.timerInterval); room.timerInterval = null;
        endRound(roomCode);
      }
    }, 1000);
  }

  const isWordSetter = room.gameMode === "custom_setter" || room.gameMode === "word_setter";
  const isRelayStyle = effectiveMode === "relay" || isWordSetter;
  if (isRelayStyle) {
    const guesserIds = isWordSetter
      ? Object.keys(room.players).filter(id => id !== room.currentSetterId)
      : Object.keys(room.players);
    const first = guesserIds.length ? room.players[guesserIds[0]] : null;
    if (first) io.to(roomCode).emit("toast", { message: `🎮 ${first.name} goes first!` });
  }
}

// ─── Score Calculation ────────────────────────────────────────────────────────
function endRound(roomCode) {
  const room = rooms[roomCode];
  if (!room || room.phase === "roundover" || room.phase === "gameover") return;
  if (room.timerInterval) { clearInterval(room.timerInterval); room.timerInterval = null; }
  room.phase = "roundover";

  const players = Object.values(room.players);
  const wl = room.word ? room.word.length : (room.wordLength || 5);
  const isWordSetterMode = room.gameMode === "custom_setter" || room.gameMode === "word_setter";
  const effectiveMode = (isWordSetterMode && room.subMode) ? room.subMode : room.gameMode;

  if (isWordSetterMode) {
    // Setter scoring: earns points for every guesser that fails
    const guesserPlayers = players.filter(p => p.id !== room.currentSetterId);
    const failedCount = guesserPlayers.filter(p => !p.solved).length;
    const setter = players.find(p => p.id === room.currentSetterId);
    if (setter) {
      const earned = failedCount * 15 + (failedCount === guesserPlayers.length && guesserPlayers.length > 0 ? 30 : 0);
      setter.score += earned;
      setter.roundScore = earned;
    }
    // Guesser scoring depends on subMode
    const solved = guesserPlayers.filter(p => p.solved).sort((a, b) => a.solvedAt - b.solvedAt);
    for (const player of guesserPlayers) {
      if (!player.solved) { player.roundScore = 0; continue; }
      let earned = 0;
      if (effectiveMode === "time_attack") {
        // Time attack: bonus based on time remaining
        const timeBonus = Math.floor((room.timeRemaining / room.timeLimit) * 30);
        earned = 40 + timeBonus;
      } else if (effectiveMode === "hint_mode") {
        earned = 50 - (player.hintsUsed * 10);
        earned = Math.max(10, earned);
      } else {
        // solo_race, relay — attempts-based
        const isFirst = solved[0]?.id === player.id;
        const isSecond = solved[1]?.id === player.id;
        earned = 40 + (8 - player.attemptsUsed) * 8;
        if (isFirst) earned += 20;
        else if (isSecond) earned += 10;
      }
      player.score += earned;
      player.roundScore = earned;
    }
  } else {
    const baseByLength = { 3:20, 4:30, 5:50, 6:60, 7:70, 8:80, 9:100 };
    const solved = players.filter(p => p.solved).sort((a, b) => a.solvedAt - b.solvedAt);
    for (const player of players) {
      if (!player.solved) { player.roundScore = 0; continue; }
      const isFirst = solved[0]?.id === player.id;
      const isSecond = solved[1]?.id === player.id;
      let earned = baseByLength[wl] || 50;
      earned += (6 - player.attemptsUsed) * 10;
      if (isFirst) earned += 20;
      else if (isSecond) earned += 10;
      player.score += earned;
      player.roundScore = earned;
    }
  }

  const playerResults = [...players].sort((a, b) => b.roundScore - a.roundScore);
  io.to(roomCode).emit("round_over", { word: room.word, playerResults, roundNumber: room.currentRound });
  io.to(roomCode).emit("room_updated", getSafeRoom(room));

  room.roundTimer = setTimeout(() => {
    if (!rooms[roomCode]) return;
    if (room.currentRound < room.totalRounds) {
      room.currentRound++;
      startGame(roomCode);
    } else {
      room.phase = "gameover";
      const finalPlayers = [...Object.values(room.players)].sort((a, b) => b.score - a.score);
      io.to(roomCode).emit("game_over", { players: finalPlayers });
      io.to(roomCode).emit("room_updated", getSafeRoom(room));
    }
  }, 8000);
}

// ─── Socket.io ────────────────────────────────────────────────────────────────
io.on("connection", (socket) => {
  console.log("Connected:", socket.id);

  socket.on("create_room", ({ playerName, emoji, gameMode, subMode, totalRounds, timeLimit, wordLength }) => {
    const roomCode = generateRoomCode();
    const wl = Math.min(Math.max(parseInt(wordLength) || 5, 3), 9);

    // If word_setter mode, subMode is the actual gameplay style (solo_race, time_attack, etc.)
    const isWordSetter = gameMode === "word_setter" || gameMode === "custom_setter";
    const effectiveSubMode = isWordSetter ? (subMode || "solo_race") : null;

    rooms[roomCode] = {
      code: roomCode,
      hostId: socket.id,
      word: null,
      wordList: [],
      useCustomWords: false,
      wordLength: wl,
      currentRound: 1,
      totalRounds: Math.min(Math.max(parseInt(totalRounds) || 5, 1), 10),
      gameMode: gameMode || "solo_race",
      subMode: effectiveSubMode,  // gameplay mode used during guessing phase in word_setter
      roomType: "normal",
      timeLimit: parseInt(timeLimit) || 60,
      timerInterval: null,
      timeRemaining: parseInt(timeLimit) || 60,
      phase: "lobby",
      players: {},
      relayTurnIndex: 0,
      relayGuessesThisTurn: 0,
      relaySharedGuesses: [],
      relaySharedColors: [],
      currentSetterId: null,
      customWordReady: false,
      customMinLength: 3,
      customMaxLength: 9,
      setterTimeout: null,
      roundTimer: null,
    };

    rooms[roomCode].players[socket.id] = makePlayer(socket.id, playerName, emoji);
    socket.join(roomCode);
    socket.emit("room_created", { roomCode, playerId: socket.id });
    io.to(roomCode).emit("room_updated", getSafeRoom(rooms[roomCode]));
  });

  socket.on("join_room", ({ roomCode, playerName, emoji }) => {
    const code = (roomCode || "").toUpperCase().trim();
    const room = rooms[code];
    if (!room) return socket.emit("join_error", { message: "Room not found" });
    if (room.phase !== "lobby") return socket.emit("join_error", { message: "Game already in progress" });
    if (Object.keys(room.players).length >= 6) return socket.emit("join_error", { message: "Room is full (max 6)" });

    room.players[socket.id] = makePlayer(socket.id, playerName, emoji);
    socket.join(code);
    socket.emit("join_success", { playerId: socket.id, roomState: getSafeRoom(room) });
    io.to(code).emit("room_updated", getSafeRoom(room));
  });

  socket.on("player_ready", ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room || !room.players[socket.id]) return;
    room.players[socket.id].isReady = true;
    io.to(roomCode).emit("room_updated", getSafeRoom(room));
    const players = Object.values(room.players);
    if (players.length >= 2 && players.every(p => p.isReady)) startGame(roomCode);
  });

  socket.on("force_start", ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room || room.hostId !== socket.id) return;
    startGame(roomCode);
  });

  socket.on("set_custom_word", ({ roomCode, word }) => {
    const room = rooms[roomCode];
    if (!room || room.phase !== "wordsetter") return;
    if (room.currentSetterId !== socket.id) return;
    if (room.customWordReady) return;

    const w = (word || "").toUpperCase().trim();
    const min = room.customMinLength || 3;
    const max = room.customMaxLength || 9;
    if (!w || w.length < min || w.length > max || !/^[A-Z]+$/.test(w)) return;

    room.customWordReady = true;
    room.word = w;
    room.wordLength = w.length;

    io.to(roomCode).emit("toast", { message: `✅ Word set! Get ready to guess a ${w.length}-letter word!` });
    setTimeout(() => startGamePlaying(roomCode), 1500);
  });

  socket.on("submit_guess", ({ roomCode, guess }) => {
    const room = rooms[roomCode];
    if (!room || room.phase !== "playing") return;
    const player = room.players[socket.id];
    if (!player) return;

    const isWordSetterMode = room.gameMode === "custom_setter" || room.gameMode === "word_setter";
    const effectiveMode = (isWordSetterMode && room.subMode) ? room.subMode : room.gameMode;
    const isRelayStyle = effectiveMode === "relay" || isWordSetterMode;
    const maxAttempts = isWordSetterMode ? 8 : 6;
    if (player.solved || player.attemptsUsed >= maxAttempts) return;
    if (!guess || typeof guess !== "string") return;

    guess = guess.toUpperCase().trim();
    if (!/^[A-Z]+$/.test(guess) || guess.length !== room.word.length) return;

    // Setter can't guess their own word
    if (isWordSetterMode && socket.id === room.currentSetterId) return;

    // Pure relay mode turn check (not word_setter)
    if (room.gameMode === "relay") {
      const playerIds = Object.keys(room.players);
      if (playerIds[room.relayTurnIndex % playerIds.length] !== socket.id) return;
    }

    // Word setter: in relay subMode, check turn; in solo_race subMode, anyone can guess
    if (isWordSetterMode) {
      const guesserIds = Object.keys(room.players).filter(id => id !== room.currentSetterId);
      const isRelaySubMode = effectiveMode === "relay";
      if (isRelaySubMode && guesserIds.length > 1 && guesserIds[room.relayTurnIndex % guesserIds.length] !== socket.id) return;
    }

    const colors = checkGuess(guess, room.word);
    player.guesses.push(guess);
    player.colors.push(colors);
    player.attemptsUsed++;

    const solvedNow = guess === room.word;
    if (solvedNow) {
      player.solved = true;
      player.solvedAt = Date.now();
      io.to(roomCode).emit("toast", { message: `🎉 ${player.name} guessed it in ${player.attemptsUsed} ${player.attemptsUsed === 1 ? "try" : "tries"}!` });
    }

    if (isRelayStyle) {
      room.relaySharedGuesses.push(guess);
      room.relaySharedColors.push(colors);

      if (!solvedNow && room.relaySharedGuesses.length < maxAttempts) {
        room.relayGuessesThisTurn++;
        const guessesPerTurn = effectiveMode === "relay" ? 2 : 1;
        if (room.relayGuessesThisTurn >= guessesPerTurn) {
          room.relayGuessesThisTurn = 0;
          room.relayTurnIndex++;
          const guesserIds = isWordSetterMode
            ? Object.keys(room.players).filter(id => id !== room.currentSetterId)
            : Object.keys(room.players);
          const nextPlayer = room.players[guesserIds[room.relayTurnIndex % guesserIds.length]];
          if (nextPlayer) io.to(roomCode).emit("toast", { message: `🎮 ${nextPlayer.name}'s turn!` });
        }
      }
    }

    io.to(roomCode).emit("guess_made", {
      playerId: socket.id, guess, colors,
      attemptsUsed: player.attemptsUsed,
      solved: player.solved,
      relaySharedGuesses: room.relaySharedGuesses,
      relaySharedColors: room.relaySharedColors,
      relayTurnIndex: room.relayTurnIndex,
    });
    io.to(roomCode).emit("room_updated", getSafeRoom(room));

    if (isWordSetterMode) {
      const guesserPlayers = Object.values(room.players).filter(p => p.id !== room.currentSetterId);
      const allDone = guesserPlayers.every(p => p.solved || p.attemptsUsed >= maxAttempts);
      if (allDone || room.relaySharedGuesses.length >= maxAttempts) endRound(roomCode);
    } else if (allPlayersDone(room)) {
      endRound(roomCode);
    }
  });

  socket.on("use_hint", ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room || room.phase !== "playing") return;
    const isWordSetterMode = room.gameMode === "custom_setter" || room.gameMode === "word_setter";
    const effectiveMode = (isWordSetterMode && room.subMode) ? room.subMode : room.gameMode;
    if (effectiveMode !== "hint_mode") return;
    const player = room.players[socket.id];
    if (!player || player.score < 10) return socket.emit("toast", { message: "❌ Not enough points for a hint!" });

    const wl = room.word.length;
    // Collect positions already known green from guesses
    const correctPos = new Set();
    for (const g of player.guesses) {
      checkGuess(g, room.word).forEach((c, i) => { if (c === "green") correctPos.add(i); });
    }
    // Also skip positions already hinted to this player
    if (!player.hintedPositions) player.hintedPositions = new Set();
    const candidates = Array.from({ length: wl }, (_, i) => i)
      .filter(i => !correctPos.has(i) && !player.hintedPositions.has(i));

    if (!candidates.length) {
      return socket.emit("toast", { message: "💡 No new hints available — you know them all!" });
    }

    player.score -= 10;
    player.hintsUsed++;

    const pos = candidates[Math.floor(Math.random() * candidates.length)];
    player.hintedPositions.add(pos);
    socket.emit("hint_received", { position: pos, letter: room.word[pos] });
    io.to(roomCode).emit("score_updated", { playerId: socket.id, score: player.score });
    io.to(roomCode).emit("room_updated", getSafeRoom(room));
  });

  socket.on("next_round", ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room || room.hostId !== socket.id) return;
    if (room.roundTimer) clearTimeout(room.roundTimer);
    if (room.currentRound < room.totalRounds) {
      room.currentRound++;
      startGame(roomCode);
    } else {
      room.phase = "gameover";
      const finalPlayers = [...Object.values(room.players)].sort((a, b) => b.score - a.score);
      io.to(roomCode).emit("game_over", { players: finalPlayers });
      io.to(roomCode).emit("room_updated", getSafeRoom(room));
    }
  });

  socket.on("restart_game", ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room || room.hostId !== socket.id) return;
    if (room.timerInterval) clearInterval(room.timerInterval);
    if (room.roundTimer) clearTimeout(room.roundTimer);
    if (room.setterTimeout) clearTimeout(room.setterTimeout);

    room.currentRound = 1;
    room.phase = "lobby";
    room.word = null;
    for (const p of Object.values(room.players)) {
      p.score = 0; p.guesses = []; p.colors = [];
      p.solved = false; p.attemptsUsed = 0;
      p.solvedAt = null; p.hintsUsed = 0;
      p.isReady = false; p.roundScore = 0;
    }
    io.to(roomCode).emit("room_updated", getSafeRoom(room));
  });

  socket.on("disconnect", () => {
    for (const [code, room] of Object.entries(rooms)) {
      if (!room.players[socket.id]) continue;
      const playerName = room.players[socket.id].name;
      delete room.players[socket.id];

      if (Object.keys(room.players).length === 0) {
        if (room.timerInterval) clearInterval(room.timerInterval);
        if (room.roundTimer) clearTimeout(room.roundTimer);
        if (room.setterTimeout) clearTimeout(room.setterTimeout);
        delete rooms[code];
        break;
      }

      if (room.hostId === socket.id) room.hostId = Object.keys(room.players)[0];
      io.to(code).emit("room_updated", getSafeRoom(room));
      io.to(code).emit("toast", { message: `👋 ${playerName} left the game` });

      if (room.phase === "playing" && allPlayersDone(room)) endRound(code);
      break;
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🔥 WordRush running on http://localhost:${PORT}`));
