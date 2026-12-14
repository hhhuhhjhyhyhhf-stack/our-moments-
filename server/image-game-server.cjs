const { createHash, randomInt, randomUUID, timingSafeEqual } = require("node:crypto")
const { WebSocketServer } = require("ws")
const {
  changeImage,
  createMatch,
  drawStartingTeam,
  pauseMatch,
  registerCorrectAnswer,
  resumeMatch,
  settleTimer,
  snapshotForStorage,
  snapshotForViewer,
  startMatch,
} = require("./image-game-engine.cjs")
const { createImageGameStore } = require("./image-game-store.cjs")

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const ROOM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{5}$/
const rooms = new Map()
const joinAttempts = new Map()

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex")
}

function send(socket, payload) {
  if (socket.readyState === 1) socket.send(JSON.stringify(payload))
}

function sendError(socket, error, requestId) {
  send(socket, {
    type: "error",
    message: error instanceof Error ? error.message : "The game action could not be completed.",
    requestId: typeof requestId === "string" ? requestId : undefined,
  })
}

function cleanName(value) {
  return typeof value === "string"
    ? [...value].filter((character) => {
      const code = character.charCodeAt(0)
      return code > 31 && code !== 127
    }).join("").trim().slice(0, 40)
    : ""
}

function cleanTeamName(value, fallback) {
  const name = cleanName(value)
  return name || fallback
}

function createRoomCode() {
  return [...Array(5)].map(() => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]).join("")
}

function roomStatus(room) {
  if (!room.match) return "waiting"
  if (room.match.status === "finished") return "finished"
  if (room.match.status === "paused" || room.match.status === "pool_exhausted") return "paused"
  return room.match.status === "playing" ? "playing" : "waiting"
}

function roomStorageSnapshot(room) {
  return {
    code: room.code,
    host_user_id: room.hostUserId,
    status: roomStatus(room),
    team_a_name: room.teamNames.A,
    team_b_name: room.teamNames.B,
    selected_category_ids: room.selectedCategoryIds,
    state: {
      hostName: room.hostName,
      teamNames: room.teamNames,
      selectedCategoryIds: room.selectedCategoryIds,
      actionIds: [...room.actionIds],
      match: room.match ? snapshotForStorage(room.match) : null,
      matchHistory: room.matchHistory,
    },
  }
}

function matchStorageSnapshot(match) {
  if (!match) return null
  const state = snapshotForStorage(match)
  return {
    id: state.id,
    status: state.status,
    selected_category_ids: state.categories,
    starting_team: state.startingTeam,
    active_team: state.activeTeam,
    timers_ms: state.timersMs,
    correct_answers: state.correctAnswers,
    winner_team: state.winnerTeam,
    image_count: state.history.length,
    state,
    started_at: state.startedAt ? new Date(state.startedAt).toISOString() : null,
    finished_at: state.finishedAt ? new Date(state.finishedAt).toISOString() : null,
  }
}

function matchHistorySnapshot(match) {
  if (!match) return []
  return match.history.map((entry) => ({
    image_id: entry.imageId,
    sequence: entry.sequence,
    action: entry.action,
    displayed_at: new Date(entry.displayedAt).toISOString(),
    answer_snapshot: entry.answerSnapshot,
  }))
}

function serializeRoom(room) {
  return {
    teamNames: { ...room.teamNames },
    selectedCategoryIds: [...room.selectedCategoryIds],
    match: room.match ? snapshotForStorage(room.match) : null,
    matchHistory: room.matchHistory.map((match) => snapshotForStorage(match)),
    players: [...room.players.values()].map((player) => ({ ...player })),
    actionIds: [...room.actionIds],
  }
}

function restoreSerializedRoom(room, snapshot) {
  room.teamNames = snapshot.teamNames
  room.selectedCategoryIds = snapshot.selectedCategoryIds
  room.match = snapshot.match
  room.matchHistory = snapshot.matchHistory
  room.players = new Map(snapshot.players.map((player) => [player.id, player]))
  room.actionIds = new Set(snapshot.actionIds || [])
  syncTimer(room)
}

function categoryOptions(room) {
  return room.categories.map((category) => ({
    id: category.id,
    nameAr: category.name_ar,
    approvedCount: Number(category.approved_count || 0),
    active: category.active,
  }))
}

function lobbyState(room, connection) {
  const viewerIsHost = connection.role === "host"
  return {
    type: "lobby",
    code: room.code,
    hostName: room.hostName,
    isHost: viewerIsHost,
    viewerId: connection.playerId || null,
    viewerTeam: connection.role === "player" ? room.players.get(connection.playerId)?.team || null : null,
    status: room.match?.status || "waiting",
    teamNames: { ...room.teamNames },
    players: [...room.players.values()].map(({ id, displayName, team, connected }) => ({
      id,
      displayName,
      team,
      connected,
    })),
    categories: categoryOptions(room),
    selectedCategoryIds: [...room.selectedCategoryIds],
    matchHistory: viewerIsHost ? room.matchHistory.map((match) => snapshotForViewer(match, "host")) : undefined,
  }
}

function publicState(room, connection) {
  if (!room.match) return lobbyState(room, connection)
  const viewerIsHost = connection.role === "host"
  return {
    type: "state",
    code: room.code,
    hostName: room.hostName,
    isHost: viewerIsHost,
    viewerId: connection.playerId || null,
    viewerTeam: connection.role === "player" ? room.players.get(connection.playerId)?.team || null : null,
    players: [...room.players.values()].map(({ id, displayName, team, connected }) => ({
      id,
      displayName,
      team,
      connected,
    })),
    categories: categoryOptions(room),
    selectedCategoryIds: [...room.selectedCategoryIds],
    match: snapshotForViewer(room.match, viewerIsHost ? "host" : "public"),
    matchHistory: viewerIsHost ? room.matchHistory.map((match) => snapshotForViewer(match, "host")) : undefined,
  }
}

function broadcast(room) {
  for (const socket of room.sockets) {
    if (socket.connection) send(socket, publicState(room, socket.connection))
  }
}

function sendRoomError(room, message) {
  for (const socket of room.sockets) {
    if (socket.connection?.role === "host") send(socket, { type: "error", message })
  }
}

async function persistRoom(room) {
  const match = room.match
  await room.store.saveSnapshot({
    room: roomStorageSnapshot(room),
    players: [...room.players.values()].map((player) => ({
      id: player.id,
      display_name: player.displayName,
      team: player.team,
      reconnect_token_hash: player.reconnectTokenHash,
      connected: player.connected,
    })),
    match: matchStorageSnapshot(match),
    history: matchHistorySnapshot(match),
  })
}

function clearTimer(room) {
  if (room.timer) clearInterval(room.timer)
  room.timer = null
}

function syncTimer(room) {
  clearTimer(room)
  if (room.match?.status !== "playing") return
  room.lastBroadcastAt = Date.now()
  room.timer = setInterval(() => {
    void enqueue(room, async () => {
      if (room.closed || room.match?.status !== "playing") return
      const now = Date.now()
      const oldStatus = room.match.status
      settleTimer(room.match, now)
      if (room.match.status !== oldStatus) {
        clearTimer(room)
        try {
          await persistRoom(room)
          broadcast(room)
        } catch (error) {
          console.error("Image-game timer persistence failed:", error.message)
          sendRoomError(room, "تعذّر حفظ نتيجة انتهاء الوقت. أوقفنا التحكم حتى استعادة الاتصال.")
        }
        return
      }
      if (now - room.lastBroadcastAt >= 1000) {
        room.lastBroadcastAt = now
        broadcast(room)
      }
    }).catch((error) => {
      console.error("Image-game timer update failed:", error.message)
    })
  }, 250)
  room.timer.unref?.()
}

function makeRoom({ code, hostUserId, hostName, categories, teamNames, selectedCategoryIds }) {
  return {
    code,
    hostUserId,
    hostName,
    categories,
    teamNames,
    selectedCategoryIds,
    players: new Map(),
    sockets: new Set(),
    match: null,
    matchHistory: [],
    actionIds: new Set(),
    timer: null,
    actionQueue: Promise.resolve(),
    store: null,
    closed: false,
  }
}

function restoreRoomFromRow(row, players, categories, store) {
  const state = row.state || {}
  const room = makeRoom({
    code: row.code,
    hostUserId: row.host_user_id,
    hostName: state.hostName || "المضيف",
    categories,
    teamNames: state.teamNames || { A: row.team_a_name, B: row.team_b_name },
    selectedCategoryIds: state.selectedCategoryIds || row.selected_category_ids || [],
  })
  room.match = state.match || null
  room.matchHistory = Array.isArray(state.matchHistory) ? state.matchHistory : []
  room.actionIds = new Set(Array.isArray(state.actionIds) ? state.actionIds : [])
  room.players = new Map(players.map((player) => [player.id, {
    id: player.id,
    displayName: player.display_name,
    team: player.team,
    reconnectTokenHash: player.reconnect_token_hash,
    connected: false,
  }]))
  room.store = store
  room.matchHistory = room.matchHistory.map((match) => ({ ...match, lastTickAt: null }))
  if (room.match?.status === "playing") {
    settleTimer(room.match, Date.now())
  }
  syncTimer(room)
  return room
}

function enqueue(room, action) {
  const next = room.actionQueue.then(action)
  room.actionQueue = next.catch(() => {})
  return next
}

function verifyPlayerToken(player, token) {
  if (typeof token !== "string" || token.length < 32 || token.length > 256) return false
  const candidate = Buffer.from(hashToken(token), "hex")
  const saved = Buffer.from(player.reconnectTokenHash, "hex")
  return candidate.length === saved.length && timingSafeEqual(candidate, saved)
}

function trackJoinAttempt(ip) {
  const now = Date.now()
  const recent = (joinAttempts.get(ip) || []).filter((time) => now - time < 5 * 60_000)
  if (recent.length >= 20) throw new Error("محاولات كثيرة لرمز الغرفة. انتظر خمس دقائق ثم حاول مجددًا.")
  recent.push(now)
  joinAttempts.set(ip, recent)
}

function createImageGameServer({ store = createImageGameStore() } = {}) {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 65_536 })
  let startupError = null

  async function restoreOpenRooms() {
    if (!store.isConfigured()) return
    try {
      const categories = await store.listCategories()
      const rows = await store.listOpenRooms()
      for (const row of rows || []) {
        const players = await store.listRoomPlayers(row.code)
        const room = restoreRoomFromRow(row, players || [], categories || [], store)
        rooms.set(room.code, room)
        if (room.match?.status === "finished") await persistRoom(room)
      }
    } catch (error) {
      startupError = error
      console.error("Image-game recovery failed:", error.message)
    }
  }

  const ready = restoreOpenRooms()

  async function requireReady() {
    await ready
    if (!store.isConfigured()) {
      throw new Error("فعّل إعدادات Supabase ومفتاح الخادم لتشغيل لعبة الصور.")
    }
    if (startupError) {
      throw new Error("تعذّر تحميل غرف لعبة الصور. تحقق من تطبيق ترحيل قاعدة البيانات وإعداد Supabase.")
    }
  }

  async function freshCategories() {
    await requireReady()
    return store.listCategories()
  }

  async function requireHost(socket, room) {
    if (socket.connection?.role !== "host" || socket.connection.userId !== room.hostUserId) {
      throw new Error("هذا الإجراء مخصص لمضيف الغرفة.")
    }
  }

  function requireLobby(room) {
    if (room.match && !["ready", "finished", "pool_exhausted"].includes(room.match.status)) {
      throw new Error("لا يمكن تغيير إعدادات الغرفة بعد بدء المباراة.")
    }
  }

  async function nextImage(room) {
    const image = await store.pickImage(room.selectedCategoryIds, room.match?.usedImageIds || [])
    if (!image) sendRoomError(room, "نفدت الصور المعتمدة في التصنيفات المختارة. أضف صورًا معتمدة أو اختر تصنيفات إضافية.")
    return image
  }

  async function createRoom(socket, message) {
    if (socket.connection) throw new Error("غادر الغرفة الحالية أولًا.")
    await requireReady()
    const hostName = cleanName(message.name)
    if (!hostName) throw new Error("أدخل اسم المضيف.")
    const host = await store.authenticateMember(message.accessToken)
    const categories = await store.listCategories()
    const selectedCategoryIds = Array.isArray(message.categoryIds)
      ? [...new Set(message.categoryIds.filter((id) =>
        categories.some((category) => category.id === id && category.active && Number(category.approved_count) > 0),
      ))]
      : []
    if (!selectedCategoryIds.length) throw new Error("اختر تصنيفًا يحتوي على صور معتمدة.")

    let room
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const code = createRoomCode()
      if (rooms.has(code)) continue
      room = makeRoom({
        code,
        hostUserId: host.id,
        hostName,
        categories,
        teamNames: {
          A: cleanTeamName(message.teamNames?.A, "الفريق الأول"),
          B: cleanTeamName(message.teamNames?.B, "الفريق الثاني"),
        },
        selectedCategoryIds,
      })
      room.store = store
      try {
        await persistRoom(room)
        break
      } catch (error) {
        room = null
        if (attempt === 9) throw error
      }
    }
    if (!room) throw new Error("تعذّر إنشاء رمز غرفة فريد. حاول مرة أخرى.")
    rooms.set(room.code, room)
    room.sockets.add(socket)
    socket.connection = { roomCode: room.code, role: "host", userId: host.id }
    broadcast(room)
  }

  async function joinRoom(socket, message) {
    if (socket.connection) throw new Error("غادر الغرفة الحالية أولًا.")
    trackJoinAttempt(socket.remoteAddress || "unknown")
    const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
    const displayName = cleanName(message.name)
    const team = message.team === "B" ? "B" : message.team === "A" ? "A" : null
    if (!ROOM_CODE_PATTERN.test(code)) throw new Error("رمز الغرفة يتكون من خمسة أحرف وأرقام.")
    if (!displayName || !team) throw new Error("أدخل اسمك واختر فريقًا.")
    await requireReady()
    const room = rooms.get(code)
    if (!room || room.match) throw new Error("الغرفة غير موجودة أو لم تعد تقبل لاعبين.")
    const id = randomUUID()
    const reconnectToken = randomUUID() + randomUUID()
    const player = {
      id,
      displayName,
      team,
      reconnectTokenHash: hashToken(reconnectToken),
      connected: true,
    }
    room.players.set(id, player)
    room.sockets.add(socket)
    socket.connection = { roomCode: code, role: "player", playerId: id }
    try {
      await persistRoom(room)
    } catch (error) {
      room.players.delete(id)
      room.sockets.delete(socket)
      socket.connection = null
      throw error
    }
    send(socket, { type: "joined", code, playerId: id, reconnectToken })
    broadcast(room)
  }

  async function joinDisplay(socket, message) {
    if (socket.connection) throw new Error("اتصل بالشاشة في نافذة منفصلة.")
    const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
    if (!ROOM_CODE_PATTERN.test(code)) throw new Error("رمز الغرفة غير صالح.")
    await requireReady()
    const room = rooms.get(code)
    if (!room) throw new Error("الغرفة غير موجودة.")
    room.sockets.add(socket)
    socket.connection = { roomCode: code, role: "display" }
    send(socket, publicState(room, socket.connection))
  }

  async function reconnectPlayer(socket, message) {
    if (socket.connection) throw new Error("اتصل أولًا.")
    const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
    const id = typeof message.playerId === "string" ? message.playerId : ""
    const token = message.reconnectToken
    await requireReady()
    const room = rooms.get(code)
    const player = room?.players.get(id)
    if (!room || !player || !verifyPlayerToken(player, token)) {
      throw new Error("تعذّرت استعادة جلستك. انضم إلى الغرفة من جديد.")
    }
    player.connected = true
    room.sockets.add(socket)
    socket.connection = { roomCode: code, role: "player", playerId: id }
    await persistRoom(room)
    send(socket, { type: "joined", code, playerId: id, reconnectToken: token })
    broadcast(room)
  }

  async function reconnectHost(socket, message) {
    if (socket.connection) throw new Error("اتصل أولًا.")
    const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
    await requireReady()
    const room = rooms.get(code)
    if (!room) throw new Error("الغرفة غير موجودة أو أُغلقت.")
    const user = await store.authenticateMember(message.accessToken)
    if (user.id !== room.hostUserId) throw new Error("هذا الحساب ليس مضيف الغرفة.")
    room.sockets.add(socket)
    socket.connection = { roomCode: code, role: "host", userId: user.id }
    broadcast(room)
  }

  async function handleRoomAction(socket, message) {
    const room = rooms.get(socket.connection?.roomCode)
    if (!room) throw new Error("انتهت الغرفة أو أُغلقت.")
    return enqueue(room, async () => {
      if (room.closed) throw new Error("أُغلقت الغرفة.")
      const requestId = typeof message.requestId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(message.requestId)
        ? message.requestId
        : null
      if (requestId && room.actionIds.has(requestId)) {
        if (socket.connection) send(socket, publicState(room, socket.connection))
        return
      }
      const before = serializeRoom(room)
      let leavingPlayer = null
      try {
        if (message.type === "team") {
          requireLobby(room)
          if (socket.connection.role !== "player") throw new Error("المضيف حكم ولا ينضم إلى فريق.")
          const team = message.team === "A" || message.team === "B" ? message.team : null
          if (!team) throw new Error("اختر فريقًا صحيحًا.")
          room.players.get(socket.connection.playerId).team = team
        } else if (message.type === "teamName") {
          await requireHost(socket, room)
          requireLobby(room)
          if (!["A", "B"].includes(message.team)) throw new Error("الفريق غير صالح.")
          room.teamNames[message.team] = cleanTeamName(message.name, message.team === "A" ? "الفريق الأول" : "الفريق الثاني")
          if (room.match?.status === "ready") room.match.teamNames = { ...room.teamNames }
        } else if (message.type === "categories") {
          await requireHost(socket, room)
          requireLobby(room)
          const categories = await store.listCategories()
          const ids = Array.isArray(message.categoryIds) ? [...new Set(message.categoryIds)] : []
          room.selectedCategoryIds = ids.filter((id) =>
            categories.some((category) => category.id === id && category.active && Number(category.approved_count) > 0),
          )
          room.categories = categories
          if (!room.selectedCategoryIds.length) throw new Error("اختر تصنيفًا يحتوي على صور معتمدة.")
          if (room.match?.status === "ready") room.match.categories = [...room.selectedCategoryIds]
        } else if (message.type === "removePlayer") {
          await requireHost(socket, room)
          if (room.match) throw new Error("لا يمكن إزالة لاعبين بعد بدء المباراة.")
          const player = room.players.get(message.playerId)
          if (!player) throw new Error("اللاعب غير موجود.")
          room.players.delete(player.id)
          for (const client of room.sockets) {
            if (client.connection?.playerId === player.id) {
              send(client, { type: "removed", message: "أزالك المضيف من الغرفة." })
              client.connection = null
              room.sockets.delete(client)
              client.close(1000, "Removed by host")
            }
          }
        } else if (message.type === "draw") {
          await requireHost(socket, room)
          if (room.match && !["finished", "pool_exhausted"].includes(room.match.status)) {
            throw new Error("المباراة الحالية لم تنته.")
          }
          if (room.match) room.matchHistory.push(snapshotForStorage(room.match))
          room.match = createMatch({
            id: randomUUID(),
            categories: room.selectedCategoryIds,
            teamNames: room.teamNames,
          })
          drawStartingTeam(room.match, randomInt(2))
        } else if (message.type === "start") {
          await requireHost(socket, room)
          if (!room.match) throw new Error("اسحب القرعة قبل بدء المباراة.")
          const firstImage = await nextImage(room)
          startMatch(room.match, firstImage)
          syncTimer(room)
        } else if (message.type === "correct") {
          await requireHost(socket, room)
          if (!room.match) throw new Error("لا توجد مباراة نشطة.")
          const image = await nextImage(room)
          registerCorrectAnswer(room.match, image)
          syncTimer(room)
        } else if (message.type === "changeImage") {
          await requireHost(socket, room)
          if (!room.match) throw new Error("لا توجد مباراة نشطة.")
          const image = await nextImage(room)
          changeImage(room.match, image)
          syncTimer(room)
        } else if (message.type === "pause") {
          await requireHost(socket, room)
          if (!room.match) throw new Error("لا توجد مباراة نشطة.")
          if (room.match.status === "playing") pauseMatch(room.match)
          else if (room.match.status === "paused") resumeMatch(room.match)
          else throw new Error("لا يمكن إيقاف هذه المباراة مؤقتًا.")
          syncTimer(room)
        } else if (message.type === "rematch") {
          await requireHost(socket, room)
          if (room.match?.status !== "finished") throw new Error("تنتهي المباراة قبل بدء الإعادة.")
          room.matchHistory.push(snapshotForStorage(room.match))
          room.match = createMatch({
            id: randomUUID(),
            categories: room.selectedCategoryIds,
            teamNames: room.teamNames,
          })
          drawStartingTeam(room.match, randomInt(2))
        } else if (message.type === "close") {
          await requireHost(socket, room)
          clearTimer(room)
          if (room.match?.status === "playing") settleTimer(room.match, Date.now())
          await persistRoom(room)
          await store.closeRoom(room.code)
          room.closed = true
          rooms.delete(room.code)
          for (const client of room.sockets) {
            send(client, { type: "closed", message: "أُغلقت الغرفة وأُرشف سجل المباراة." })
            client.connection = null
            client.close(1000, "Room closed")
          }
          return
        } else if (message.type === "leave") {
          if (socket.connection.role !== "player") throw new Error("يمكن للاعب فقط مغادرة الغرفة.")
          leavingPlayer = room.players.get(socket.connection.playerId)
          if (!leavingPlayer) throw new Error("اللاعب غير موجود.")
          room.players.delete(leavingPlayer.id)
        } else {
          throw new Error("الإجراء غير معروف.")
        }

        if (requestId) {
          room.actionIds.add(requestId)
          if (room.actionIds.size > 256) room.actionIds.delete(room.actionIds.values().next().value)
        }
        await persistRoom(room)
        if (leavingPlayer) {
          room.sockets.delete(socket)
          socket.connection = null
          send(socket, { type: "left", message: "غادرت الغرفة." })
        }
        broadcast(room)
      } catch (error) {
        restoreSerializedRoom(room, before)
        throw error
      }
    })
  }

  async function handleAdmin(socket, message) {
    const token = message.accessToken
    if (message.type === "adminListImages") {
      const rows = await store.listImages(token, message.filters || {})
      const categories = await store.listCategories()
      send(socket, { type: "adminImages", rows, categories })
      return
    }
    if (message.type === "adminSaveImage") {
      const saved = await store.saveImage(token, validateImageInput(message.image), message.imageId)
      send(socket, { type: "adminImageSaved", image: saved })
      return
    }
    if (message.type === "adminApproveImage") {
      const image = await store.approveImage(token, message.imageId, message.status)
      send(socket, { type: "adminImageSaved", image })
      return
    }
    if (message.type === "adminDeleteImage") {
      await store.removeImage(token, message.imageId)
      send(socket, { type: "adminImageDeleted", imageId: message.imageId })
      return
    }
    if (message.type === "adminImportImages") {
      if (!Array.isArray(message.records) || message.records.length < 1 || message.records.length > 25) {
        throw new Error("قسّم ملف CSV إلى دفعات لا تتجاوز 25 سجلًا.")
      }
      const records = message.records.map((record) => {
        try {
          return { image: validateImageInput(record) }
        } catch (error) {
          return { error: error.message }
        }
      })
      const result = await store.importImages(token, message.fileName, records, message.rowOffset || 0)
      send(socket, { type: "adminImported", ...result, requestId: message.requestId })
      return
    }
    if (message.type === "adminGrantManager") {
      const permission = await store.grantManager(token, message.userId)
      send(socket, { type: "adminPermissionSaved", permission })
      return
    }
    if (message.type === "adminRevokeManager") {
      await store.revokeManager(token, message.userId)
      send(socket, { type: "adminPermissionRevoked", userId: message.userId })
      return
    }
    throw new Error("إجراء إدارة غير معروف.")
  }

  async function handleMessage(socket, raw) {
    let message
    try {
      message = JSON.parse(raw.toString())
    } catch {
      sendError(socket, new Error("صيغة الرسالة غير صالحة."))
      return
    }
    if (!message || typeof message !== "object" || typeof message.type !== "string") {
      sendError(socket, new Error("الطلب غير صالح."))
      return
    }
    try {
      if (message.type === "create") await createRoom(socket, message)
      else if (message.type === "join") await joinRoom(socket, message)
      else if (message.type === "display") await joinDisplay(socket, message)
      else if (message.type === "reconnectPlayer") await reconnectPlayer(socket, message)
      else if (message.type === "reconnectHost") await reconnectHost(socket, message)
      else if (message.type === "historyList") {
        await requireReady()
        const user = await store.authenticateMember(message.accessToken)
        const rows = await store.listHostHistory(user.id)
        const items = (rows || []).map((row) => {
          const state = row.state || {}
          const matches = [
            ...(Array.isArray(state.matchHistory) ? state.matchHistory : []),
            ...(state.match ? [state.match] : []),
          ].filter((match) => ["finished", "pool_exhausted"].includes(match.status) || Boolean(match.startedAt))
            .slice(-5)
            .map((match) => ({
              id: match.id,
              status: match.status,
              teamNames: match.teamNames,
              winnerTeam: match.winnerTeam,
              correctAnswers: match.correctAnswers,
              timersMs: match.timersMs,
              imageCount: match.history?.length || 0,
              startedAt: match.startedAt,
              finishedAt: match.finishedAt,
              answers: (match.history || []).map((entry) => ({
                answer: entry.answerSnapshot?.mainAnswerAr || "",
                sequence: entry.sequence,
                displayedAt: entry.displayedAt,
              })),
            }))
          return {
            code: row.code,
            status: row.status,
            hostName: state.hostName || "المضيف",
            createdAt: row.created_at,
            closedAt: row.closed_at,
            matches,
          }
        })
        send(socket, { type: "history", items })
      }
      else if (message.type.startsWith("admin")) await handleAdmin(socket, message)
      else await handleRoomAction(socket, message)
    } catch (error) {
      sendError(socket, error, message.requestId)
    }
  }

  async function uploadImage(accessToken, buffer, contentType) {
    await requireReady()
    validateImageFile(buffer, contentType)
    return store.uploadImage(accessToken, buffer, contentType)
  }

  function handleClose(socket) {
    const connection = socket.connection
    if (!connection) return
    const room = rooms.get(connection.roomCode)
    socket.connection = null
    if (!room) return
    room.sockets.delete(socket)
    if (connection.role === "player") {
      const player = room.players.get(connection.playerId)
      if (player) {
        player.connected = false
        player.lastSeenAt = Date.now()
        void enqueue(room, async () => {
          await persistRoom(room)
          broadcast(room)
        }).catch((error) => console.error("Image-game disconnect persistence failed:", error.message))
      }
    }
  }

  webSocketServer.on("connection", (socket, request) => {
    socket.connection = null
    socket.remoteAddress = request.socket.remoteAddress || "unknown"
    socket.on("message", (raw) => { void handleMessage(socket, raw) })
    socket.on("close", () => handleClose(socket))
    socket.on("error", (error) => console.error("Image-game WebSocket error:", error.message))
  })

  return {
    webSocketServer,
    ready,
    getStatus: () => ({
      configured: store.isConfigured(),
      ready: !startupError,
      error: startupError ? "Image-game database recovery failed." : null,
    }),
    listCategories: freshCategories,
    uploadImage,
  }
}

function validateImageFile(buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > 20 * 1024 * 1024) {
    throw new Error("حجم الصورة غير صالح. الحد الأقصى 20 ميغابايت.")
  }
  const signatures = {
    "image/jpeg": buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
    "image/png": buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/webp": buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP",
    "image/avif": buffer.toString("ascii", 4, 12).startsWith("ftypavif")
      || buffer.toString("ascii", 4, 12).startsWith("ftypavis"),
  }
  if (!signatures[contentType]) {
    throw new Error("نوع الملف لا يطابق صورة JPEG أو PNG أو WebP أو AVIF صالحة.")
  }
}

function validateImageInput(image) {
  const validHttps = (value) => {
    try {
      if (typeof value !== "string" || value.length > 2048) return false
      const parsed = new URL(value)
      return parsed.protocol === "https:" && Boolean(parsed.hostname) && !parsed.username && !parsed.password
    } catch {
      return false
    }
  }
  const validStoragePath = (value) => typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp|avif)$/i.test(value)
  const validLicense = (value) => typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 80
  if (!image || typeof image !== "object"
    || typeof image.categoryId !== "string"
    || typeof image.mainAnswerAr !== "string"
    || !image.mainAnswerAr.trim()
    || !Array.isArray(image.alternativeAnswers)
    || image.alternativeAnswers.length > 30
    || !validHttps(image.imageUrl) && !validStoragePath(image.storagePath)
    || image.imageUrl && !validHttps(image.imageUrl)
    || image.storagePath && !validStoragePath(image.storagePath)
    || !validHttps(image.sourceUrl)
    || typeof image.sourceName !== "string"
    || !image.sourceName.trim()
    || !validLicense(image.license)
    || image.licenseUrl && !validHttps(image.licenseUrl)
    || image.creatorUrl && !validHttps(image.creatorUrl)) {
    throw new Error("تأكد من إجابة الصورة وتصنيفها ومصدرها وترخيصها ورابطها الآمن.")
  }
  return {
    categoryId: image.categoryId.trim(),
    mainAnswerAr: image.mainAnswerAr.trim().slice(0, 160),
    alternativeAnswers: image.alternativeAnswers.map((answer) => String(answer).trim().slice(0, 160)).filter(Boolean),
    descriptionAr: String(image.descriptionAr || "").trim().slice(0, 1000),
    scientificName: image.scientificName ? String(image.scientificName).trim().slice(0, 160) : null,
    locationDetails: image.locationDetails ? String(image.locationDetails).trim().slice(0, 240) : null,
    imageUrl: image.imageUrl ? image.imageUrl.trim() : null,
    storagePath: image.storagePath ? image.storagePath.trim() : null,
    sourceName: image.sourceName.trim().slice(0, 120),
    sourceUrl: image.sourceUrl.trim(),
    creator: image.creator ? String(image.creator).trim().slice(0, 200) : null,
    creatorUrl: image.creatorUrl ? image.creatorUrl.trim() : null,
    license: image.license.trim(),
    licenseUrl: image.licenseUrl ? image.licenseUrl.trim() : null,
    attribution: image.attribution ? String(image.attribution).trim().slice(0, 1000) : null,
  }
}

module.exports = {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_PATTERN,
  createImageGameServer,
  createRoomCode,
  validateImageFile,
  validateImageInput,
}
