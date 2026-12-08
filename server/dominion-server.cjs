const { randomBytes, randomUUID } = require("node:crypto")
const { WebSocketServer } = require("ws")
const {
  PLAYER_COUNTS,
  beginDuel,
  createGame,
  expireDuel,
  getEligibleOpponents,
  getPublicState,
  submitAnswer,
} = require("./dominion-engine.cjs")
const { categories, questions } = require("./dominion-questions.cjs")

const rooms = new Map()
const AI_ACCURACY = { easy: 0.42, medium: 0.62, hard: 0.8, expert: 0.93 }
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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

function roomCode() {
  return randomBytes(8).toString("hex").toUpperCase()
}

function validCategory(value) {
  return typeof value === "string" && categories.includes(value)
}

function getSupabaseConfig() {
  const rawUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!rawUrl || !anonKey) {
    throw new Error("Online rooms require the private space's Supabase configuration.")
  }
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error("The game server Supabase URL is invalid.")
  }
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) {
    throw new Error("The game server Supabase URL must use HTTPS.")
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The game server Supabase URL is invalid.")
  }
  return { url: url.toString().replace(/\/$/, ""), anonKey }
}

async function supabaseFetch(pathname, accessToken) {
  const { url, anonKey } = getSupabaseConfig()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(new URL(pathname, `${url}/`), {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    })
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error("Sign in to Our Moments again before joining an online match.")
      }
      throw new Error("Couldn't verify your private-space access. Please try again.")
    }
    return response.json()
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("The private-space check timed out. Please try again.")
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

async function authenticateMember(accessToken) {
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 4096) {
    throw new Error("Sign in to Our Moments before creating or joining an online room.")
  }
  const user = await supabaseFetch("auth/v1/user", accessToken)
  if (!user || typeof user.id !== "string" || !USER_ID_PATTERN.test(user.id)) {
    throw new Error("The private-space account could not be verified.")
  }
  return user
}

async function assertRoomFriends(accessToken, userId, room) {
  const { url } = getSupabaseConfig()
  const friendshipUrl = new URL("rest/v1/friendships", `${url}/`)
  friendshipUrl.searchParams.set("select", "user_id,friend_id")
  friendshipUrl.searchParams.set("or", `(user_id.eq.${userId},friend_id.eq.${userId})`)
  const friendships = await supabaseFetch(friendshipUrl.pathname + friendshipUrl.search, accessToken)
  if (!Array.isArray(friendships)) {
    throw new Error("Couldn't confirm your private-circle friendships.")
  }
  const outgoing = new Set(friendships
    .filter((link) => link && link.user_id === userId && typeof link.friend_id === "string")
    .map((link) => link.friend_id))
  const incoming = new Set(friendships
    .filter((link) => link && link.friend_id === userId && typeof link.user_id === "string")
    .map((link) => link.user_id))
  for (const memberId of room.members.keys()) {
    if (memberId === userId) throw new Error("This account is already in the room.")
    if (!outgoing.has(memberId) || !incoming.has(memberId)) {
      throw new Error("Only accepted friends in your private circle can join this room.")
    }
  }
}

function createAiPlayer(index, difficulty = null) {
  const levels = ["easy", "medium", "hard", "expert"]
  const skill = difficulty || levels[Math.floor(Math.random() * levels.length)]
  return {
    id: `ai-${randomUUID()}`,
    name: `AI ${String(index + 1).padStart(2, "0")}`,
    avatar: ["🟠", "🟤", "✨", "⚡"][index % 4],
    category: categories[Math.floor(Math.random() * categories.length)],
    kind: "ai",
    difficulty: skill,
  }
}

function clearTimer(room) {
  if (room.timer) clearTimeout(room.timer)
  room.timer = null
}

function deleteRoom(room) {
  clearTimer(room)
  for (const socket of room.sockets) {
    socket.connection = null
    if (socket.readyState !== 3) socket.close(1000, "Room closed")
  }
  rooms.delete(room.code)
}

function lobbyState(room, viewerId) {
  return {
    type: "lobby",
    code: room.code,
    mode: room.mode,
    playerCount: room.playerCount,
    hostId: room.hostId,
    me: viewerId,
    categories,
    members: [...room.members.values()].map(({ id, name, category, isHost }) => ({ id, name, category, isHost })),
  }
}

function broadcast(room) {
  for (const socket of room.sockets) {
    if (!socket.connection) continue
    if (room.game) {
      send(socket, { type: "state", state: getPublicState(room.game, socket.connection.playerId) })
    } else {
      send(socket, lobbyState(room, socket.connection.playerId))
    }
  }
}

function makeParticipants(room) {
  const humans = room.mode === "local"
    ? room.localPlayers
    : [...room.members.values()]
  const participants = humans.map((member) => ({
    id: member.id,
    name: member.name,
    avatar: member.avatar || "",
    category: member.category,
    kind: "human",
  }))
  const needed = room.playerCount - participants.length
  for (let index = 0; index < needed; index += 1) {
    participants.push(createAiPlayer(index, room.aiDifficulty))
  }
  if (room.mode === "solo" && participants.length === 0) {
    throw new Error("Add at least one player before starting a solo match.")
  }
  return participants
}

function startGame(room) {
  if (room.game) throw new Error("This match has already started.")
  if (room.mode === "online" && room.members.size < 2) {
    throw new Error("Invite at least one friend before starting an online match.")
  }
  const participants = makeParticipants(room)
  room.game = createGame({
    id: randomUUID(),
    code: room.code,
    mode: room.mode,
    participants,
    categories,
    settings: { language: "en", timeLimitSeconds: 10 },
  })
  room.startedAt = Date.now()
  broadcast(room)
  dispatch(room)
}

function chooseAiOpponent(room, playerId) {
  const targets = getEligibleOpponents(room.game, playerId)
  if (!targets.length) return null
  return targets[Math.floor(Math.random() * targets.length)]
}

function dispatch(room) {
  clearTimer(room)
  broadcast(room)
  const game = room.game
  if (!game || game.phase === "finished" || game.phase === "questionBankExhausted") return

  if (game.phase === "turnSelection") {
    const activePlayer = game.players.get(game.activePlayerId)
    if (activePlayer?.kind === "ai") {
      room.timer = setTimeout(() => {
        try {
          const targetId = chooseAiOpponent(room, activePlayer.id)
          if (!targetId) return
          beginDuel(room.game, activePlayer.id, targetId, questions, Date.now())
          dispatch(room)
        } catch (error) {
          console.error("Dominion AI challenge failed:", error.message)
          sendRoomError(room, "The question bank could not continue this match.")
        }
      }, 1200 + Math.floor(Math.random() * 1000))
      room.timer.unref?.()
    }
    return
  }

  if (game.phase === "duel" && game.duel) {
    const responder = game.players.get(game.duel.turnPlayerId)
    if (responder?.kind === "ai") {
      const delay = 1400 + Math.floor(Math.random() * 1800)
      room.timer = setTimeout(() => {
        try {
          if (Date.now() >= room.game.duel.deadlineAt) expireDuel(room.game)
          else {
            const accuracy = AI_ACCURACY[responder.difficulty] ?? AI_ACCURACY.medium
            const answer = Math.random() < accuracy
              ? room.game.duel.question.correctAnswer
              : "__incorrect_answer__"
            submitAnswer(room.game, responder.id, answer, questions)
          }
          dispatch(room)
        } catch (error) {
          console.error("Dominion AI answer failed:", error.message)
          sendRoomError(room, "The question bank could not continue this match.")
        }
      }, Math.min(delay, Math.max(0, game.duel.deadlineAt - Date.now())))
    } else {
      room.timer = setTimeout(() => {
        expireDuel(room.game)
        dispatch(room)
      }, Math.max(0, game.duel.deadlineAt - Date.now()))
    }
    room.timer.unref?.()
  }
}

function sendRoomError(room, message) {
  for (const socket of room.sockets) sendError(socket, message)
}

function canControl(socket, room, playerId) {
  if (room.mode === "local" && socket.connection.role === "host") return true
  return socket.connection.playerId === playerId
}

function requireRoom(socket) {
  const code = socket.connection?.roomCode
  const room = code ? rooms.get(code) : null
  if (!room) throw new Error("Join or create a room first.")
  return room
}

function requireUnconnectedSocket(socket) {
  if (socket.connection) throw new Error("Leave your current room before joining or creating another.")
}

async function handleCreate(socket, message) {
  requireUnconnectedSocket(socket)
  if (socket.pendingAction) throw new Error("Please wait for the current room action to finish.")
  socket.pendingAction = true
  try {
    const mode = ["solo", "local", "online"].includes(message.mode) ? message.mode : null
    const name = cleanName(message.name)
    const category = validCategory(message.category) ? message.category : null
    const playerCount = Number(message.playerCount)
    if (!mode) throw new Error("Choose solo, local, or online play.")
    if (!name) throw new Error("Enter a display name.")
    if (!category) throw new Error("Choose a question category.")
    if (!PLAYER_COUNTS.includes(playerCount)) throw new Error("Choose a supported floor size.")
    const authenticatedMember = mode === "online" ? await authenticateMember(message.accessToken) : null

    const code = roomCode()
    const hostId = authenticatedMember?.id || randomUUID()
    const host = { id: hostId, name, category, isHost: true, avatar: "" }
    const room = {
      code,
      mode,
      playerCount,
      hostId,
      members: new Map([[hostId, host]]),
      localPlayers: [],
      aiDifficulty: ["easy", "medium", "hard", "expert"].includes(message.aiDifficulty) ? message.aiDifficulty : null,
      sockets: new Set([socket]),
      game: null,
      timer: null,
    }
    if (mode === "local") {
      const otherNames = Array.isArray(message.localPlayerNames)
        ? message.localPlayerNames.map(cleanName).filter(Boolean)
        : []
      const names = [name, ...otherNames]
      if (names.length < 2) throw new Error("Enter at least two local player names.")
      if (names.length > playerCount) throw new Error("Local players cannot exceed the floor size.")
      if (new Set(names.map((playerName) => playerName.toLocaleLowerCase())).size !== names.length) {
        throw new Error("Each local player needs a unique display name.")
      }
      room.localPlayers = names.map((localName, index) => ({
        id: index === 0 ? hostId : randomUUID(),
        name: localName,
        category: index === 0 ? category : categories[(categories.indexOf(category) + index) % categories.length],
        avatar: "",
      }))
    }
    rooms.set(code, room)
    socket.connection = { roomCode: code, playerId: hostId, role: "host" }
    if (mode === "online") broadcast(room)
    else startGame(room)
  } finally {
    socket.pendingAction = false
  }
}

async function handleJoin(socket, message) {
  requireUnconnectedSocket(socket)
  if (socket.pendingAction) throw new Error("Please wait for the current room action to finish.")
  socket.pendingAction = true
  try {
    const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
    const name = cleanName(message.name)
    const category = validCategory(message.category) ? message.category : null
    if (!/^[A-F0-9]{16}$/.test(code)) throw new Error("Enter a valid 16-character room code.")
    if (!name) throw new Error("Enter a display name.")
    if (!category) throw new Error("Choose a question category.")
    const authenticatedMember = await authenticateMember(message.accessToken)
    const room = rooms.get(code)
    if (!room || room.mode !== "online" || room.game) throw new Error("That room is not accepting players.")
    if (room.members.size >= room.playerCount) throw new Error("That room is full.")
    await assertRoomFriends(message.accessToken, authenticatedMember.id, room)
    if (rooms.get(code) !== room || room.game || room.members.size >= room.playerCount) {
      throw new Error("That room is no longer accepting players.")
    }
    const id = authenticatedMember.id
    room.members.set(id, { id, name, category, isHost: false, avatar: "" })
    room.sockets.add(socket)
    socket.connection = { roomCode: code, playerId: id, role: "player" }
    broadcast(room)
  } finally {
    socket.pendingAction = false
  }
}

function handleCategory(socket, room, message) {
  const category = validCategory(message.category) ? message.category : null
  if (!category) throw new Error("Choose a valid category.")
  if (room.game) throw new Error("Categories cannot change after the match starts.")
  const member = room.members.get(socket.connection.playerId)
  if (!member) throw new Error("This player is not in the room.")
  member.category = category
  broadcast(room)
}

async function handleMessage(socket, raw) {
  let message
  try {
    message = JSON.parse(raw.toString())
  } catch {
    sendError(socket, "Invalid message format.")
    return
  }
  if (!message || typeof message !== "object" || typeof message.type !== "string") {
    sendError(socket, "Invalid message.")
    return
  }
  try {
    if (message.type === "create") {
      await handleCreate(socket, message)
      return
    }
    if (message.type === "join") {
      await handleJoin(socket, message)
      return
    }
    const room = requireRoom(socket)
    if (message.type === "category") {
      handleCategory(socket, room, message)
    } else if (message.type === "start") {
      if (socket.connection.role !== "host") throw new Error("Only the host can start the match.")
      startGame(room)
    } else if (message.type === "challenge") {
      if (!room.game || room.game.phase !== "turnSelection") throw new Error("No challenge can be chosen now.")
      const actorId = room.game.activePlayerId
      if (!canControl(socket, room, actorId)) throw new Error("It is not your turn to choose a challenge.")
      beginDuel(room.game, actorId, message.defenderId, questions)
      dispatch(room)
    } else if (message.type === "answer") {
      if (!room.game || room.game.phase !== "duel" || !room.game.duel) throw new Error("There is no active question.")
      const responderId = room.game.duel.turnPlayerId
      if (!canControl(socket, room, responderId)) throw new Error("It is not your turn to answer.")
      submitAnswer(room.game, responderId, message.answer, questions)
      dispatch(room)
    } else if (message.type === "leave") {
      socket.close(1000, "Player left the room")
    } else {
      throw new Error("Unknown game action.")
    }
  } catch (error) {
    sendError(socket, error.message || "The action could not be completed.")
  }
}

function handleClose(socket) {
  const connection = socket.connection
  if (!connection) return
  const room = rooms.get(connection.roomCode)
  socket.connection = null
  if (!room) return
  room.sockets.delete(socket)

  if (room.mode !== "online") {
    deleteRoom(room)
    return
  }

  const gamePlayer = room.game?.players.get(connection.playerId)
  if (gamePlayer?.status === "active") {
    gamePlayer.kind = "ai"
    gamePlayer.difficulty = "easy"
    gamePlayer.name = `${gamePlayer.name} · AI`
  }
  room.members.delete(connection.playerId)
  if (room.members.size === 0) {
    deleteRoom(room)
    return
  }
  if (room.hostId === connection.playerId) {
    const nextHost = room.members.values().next().value
    room.hostId = nextHost.id
    nextHost.isHost = true
    for (const client of room.sockets) {
      if (client.connection) client.connection.role = client.connection.playerId === nextHost.id ? "host" : "player"
    }
  }
  if (room.game) dispatch(room)
  else broadcast(room)
}

function attachDominionServer() {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 8192 })
  webSocketServer.on("connection", (socket) => {
    socket.on("message", (raw) => handleMessage(socket, raw))
    socket.on("close", () => handleClose(socket))
    socket.on("error", (error) => console.error("Dominion WebSocket error:", error.message))
  })
  return webSocketServer
}

module.exports = { assertRoomFriends, attachDominionServer, authenticateMember }
