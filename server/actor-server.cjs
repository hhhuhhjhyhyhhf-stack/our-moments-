const { randomInt } = require("node:crypto")
const { WebSocketServer } = require("ws")
const { assertRoomFriends, authenticateMember } = require("./dominion-server.cjs")
const { advanceRound, beginVoting, castVote, createMatch, createPromptDeck, getPrivateState, MAX_PLAYERS, MAX_ROUNDS } = require("./actor-engine.cjs")

const rooms = new Map()
const promptDeck = createPromptDeck()
const ROUND_RESULT_PAUSE_MS = 3000

function send(socket, payload) {
  if (socket.readyState === 1) socket.send(JSON.stringify(payload))
}

function sendError(socket, message) {
  send(socket, { type: "error", message })
}

function cleanName(value) {
  return typeof value === "string"
    ? [...value].filter((character) => {
      const code = character.charCodeAt(0)
      return code > 31 && code !== 127
    }).join("").trim().slice(0, 40)
    : ""
}

function createRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  let code
  do {
    code = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join("")
  } while (rooms.has(code))
  return code
}

function clearTimer(room) {
  if (room.timer) clearTimeout(room.timer)
  room.timer = null
}

function deleteRoom(room) {
  clearTimer(room)
  rooms.delete(room.code)
  for (const socket of room.sockets) {
    socket.connection = null
    if (socket.readyState !== 3) socket.close(1000, "Room closed")
  }
}

function lobbyState(room) {
  return {
    type: "lobby",
    code: room.code,
    hostId: room.hostId,
    maxPlayers: MAX_PLAYERS,
    members: [...room.members.values()].map(({ id, name, isHost }) => ({ id, name, isHost })),
  }
}

function broadcast(room) {
  if (room.game) {
    for (const socket of room.sockets) {
      const playerId = socket.connection?.playerId
      if (!playerId) continue
      send(socket, getPrivateState(room.game, playerId, room.code, room.hostId, {
        requestedPlayerIds: room.rematchRequests,
        neededPlayerIds: [...room.members.keys()],
      }))
    }
    return
  }
  const state = lobbyState(room)
  for (const socket of room.sockets) send(socket, { ...state, myId: socket.connection.playerId })
}

function requireUnconnectedSocket(socket) {
  if (socket.connection) throw new Error("غادر غرفتك الحالية قبل الانضمام إلى غرفة أخرى.")
}

function requireRoom(socket) {
  const room = socket.connection?.roomCode ? rooms.get(socket.connection.roomCode) : null
  if (!room) throw new Error("انضم إلى غرفة أولاً.")
  return room
}

async function handleCreate(socket, message) {
  requireUnconnectedSocket(socket)
  if (socket.pendingAction) throw new Error("انتظر انتهاء الطلب الحالي.")
  socket.pendingAction = true
  try {
    const name = cleanName(message.name)
    if (!name) throw new Error("اكتب اسمك قبل إنشاء الغرفة.")
    const member = await authenticateMember(message.accessToken)
    const code = createRoomCode()
    const room = {
      code,
      hostId: member.id,
      members: new Map([[member.id, { id: member.id, name, isHost: true }]]),
      sockets: new Set([socket]),
      game: null,
      timer: null,
      rematchRequests: new Set(),
    }
    rooms.set(code, room)
    socket.connection = { roomCode: code, playerId: member.id }
    broadcast(room)
  } finally {
    socket.pendingAction = false
  }
}

async function handleJoin(socket, message) {
  requireUnconnectedSocket(socket)
  if (socket.pendingAction) throw new Error("انتظر انتهاء الطلب الحالي.")
  socket.pendingAction = true
  try {
    const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
    const name = cleanName(message.name)
    if (!/^[A-Z0-9]{5}$/.test(code)) throw new Error("أدخل رمز الغرفة المكوّن من 5 أحرف وأرقام.")
    if (!name) throw new Error("اكتب اسمك قبل الانضمام.")
    const member = await authenticateMember(message.accessToken)
    const room = rooms.get(code)
    if (!room || room.game) throw new Error("هذه الغرفة غير متاحة للانضمام.")
    if (room.members.size >= MAX_PLAYERS) throw new Error("الغرفة ممتلئة.")
    if (room.members.has(member.id)) throw new Error("هذا الحساب موجود بالفعل في الغرفة.")
    await assertRoomFriends(message.accessToken, member.id, room)
    if (rooms.get(code) !== room || room.game || room.members.size >= MAX_PLAYERS) {
      throw new Error("لم تعد الغرفة متاحة للانضمام.")
    }
    room.members.set(member.id, { id: member.id, name, isHost: false })
    room.sockets.add(socket)
    socket.connection = { roomCode: code, playerId: member.id }
    broadcast(room)
  } finally {
    socket.pendingAction = false
  }
}

function startMatch(room) {
  if (room.game) throw new Error("بدأت المباراة بالفعل.")
  if (room.members.size < 3) throw new Error("تحتاج المباراة إلى 3 لاعبين على الأقل.")
  room.rematchRequests.clear()
  room.game = createMatch([...room.members.values()], { prompts: promptDeck.draw(MAX_ROUNDS) })
  broadcast(room)
}

function handleVote(socket, room, message, resultPauseMs) {
  if (!room.game) throw new Error("لم تبدأ المباراة بعد.")
  const result = castVote(room.game, socket.connection.playerId, message.targetId)
  broadcast(room)
  if (result?.kind === "no-majority") {
    clearTimer(room)
    room.timer = setTimeout(() => {
      if (!room.game || room.game.phase !== "roundResult") return
      advanceRound(room.game)
      room.timer = null
      broadcast(room)
    }, resultPauseMs)
    room.timer.unref?.()
  }
}

async function handleMessage(socket, raw, resultPauseMs) {
  let message
  try {
    message = JSON.parse(raw.toString())
  } catch {
    sendError(socket, "تعذّرت قراءة الطلب.")
    return
  }
  if (!message || typeof message !== "object" || typeof message.type !== "string") {
    sendError(socket, "الطلب غير صالح.")
    return
  }
  try {
    if (message.type === "create") return await handleCreate(socket, message)
    if (message.type === "join") return await handleJoin(socket, message)
    if (message.type === "leave") {
      requireRoom(socket)
      socket.close(1000, "Player left the room")
      return
    }
    const room = requireRoom(socket)
    if (message.type === "start") {
      if (socket.connection.playerId !== room.hostId) throw new Error("المضيف وحده يستطيع بدء المباراة.")
      startMatch(room)
    } else if (message.type === "begin-vote") {
      if (!room.game) throw new Error("لم تبدأ المباراة بعد.")
      beginVoting(room.game)
      broadcast(room)
    } else if (message.type === "vote") {
      handleVote(socket, room, message, resultPauseMs)
    } else if (message.type === "rematch") {
      if (room.game?.phase !== "finished") throw new Error("أنهِ المباراة الحالية أولاً.")
      room.rematchRequests.add(socket.connection.playerId)
      if (room.rematchRequests.size === room.members.size) {
        clearTimer(room)
        room.rematchRequests.clear()
        room.game = createMatch([...room.members.values()], { prompts: promptDeck.draw(MAX_ROUNDS) })
      }
      broadcast(room)
    } else {
      throw new Error("هذا الإجراء غير معروف.")
    }
  } catch (error) {
    sendError(socket, error.message || "تعذّر تنفيذ الإجراء.")
  }
}

function handleClose(socket) {
  const connection = socket.connection
  socket.connection = null
  if (!connection) return
  const room = rooms.get(connection.roomCode)
  if (!room) return
  room.sockets.delete(socket)
  room.members.delete(connection.playerId)
  room.rematchRequests.delete(connection.playerId)
  if (room.members.size === 0) {
    deleteRoom(room)
    return
  }
  if (room.game && room.game.phase !== "finished") {
    clearTimer(room)
    room.game = null
    for (const client of room.sockets) sendError(client, "غادر لاعب الغرفة؛ أُعيدت المباراة إلى الانتظار.")
  }
  if (room.hostId === connection.playerId) {
    const nextHost = room.members.values().next().value
    room.hostId = nextHost.id
    nextHost.isHost = true
  }
  broadcast(room)
}

function attachActorServer({ resultPauseMs = ROUND_RESULT_PAUSE_MS } = {}) {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 8192 })
  webSocketServer.on("connection", (socket) => {
    socket.on("message", (raw) => { void handleMessage(socket, raw, resultPauseMs) })
    socket.on("close", () => handleClose(socket))
    socket.on("error", (error) => console.error("Actor game WebSocket error:", error.message))
  })
  return { webSocketServer, resultPauseMs }
}

module.exports = { attachActorServer }
