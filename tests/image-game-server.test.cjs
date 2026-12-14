const assert = require("node:assert/strict")
const http = require("node:http")
const { test } = require("node:test")
const { WebSocket } = require("ws")
const {
  createImageGameServer,
  validateImageFile,
  validateImageInput,
} = require("../server/image-game-server.cjs")

const HOST_TOKEN = "host-access-token-for-image-game-test"
const HOST_ID = "00000000-0000-4000-8000-000000000001"

function createStore() {
  const categories = [{
    id: "animals",
    name_ar: "الحيوانات",
    description_ar: "",
    active: true,
    approved_count: 100,
  }]
  let latestSnapshot = null
  let nextImageId = 0
  let closed = false
  const store = {
    isConfigured: () => true,
    listCategories: async () => categories,
    listOpenRooms: async () => [],
    listRoomPlayers: async () => [],
    authenticateMember: async (token) => {
      if (token !== HOST_TOKEN) throw new Error("Authentication failed.")
      return { id: HOST_ID }
    },
    isSpaceAdmin: async () => true,
    saveSnapshot: async (snapshot) => { latestSnapshot = snapshot },
    pickImage: async (categoryIds, usedIds) => {
      if (!categoryIds.length) return null
      let id
      do {
        id = `image-${++nextImageId}`
      } while (usedIds.includes(id))
      return {
        id,
        categoryId: "animals",
        mainAnswerAr: `إجابة ${id}`,
        alternativeAnswers: [],
        imageUrl: `https://images.example/${id}.jpg`,
        sourceName: "مصدر اختبار",
        sourceUrl: "https://source.example/image",
        license: "CC BY 4.0",
      }
    },
    closeRoom: async () => { closed = true },
    listHostHistory: async (userId) => {
      assert.equal(userId, HOST_ID)
      return latestSnapshot ? [{
        code: latestSnapshot.room.code,
        status: closed ? "closed" : latestSnapshot.room.status,
        state: latestSnapshot.room.state,
        created_at: "2025-01-01T00:00:00.000Z",
        closed_at: closed ? "2025-01-01T00:10:00.000Z" : null,
      }] : []
    },
    listImages: async () => [],
    importImages: async (token, fileName, records, rowOffset) => {
      if (token !== HOST_TOKEN) throw new Error("Image manager authorization failed.")
      const imported = records.filter((record) => record.image).length
      return {
        jobId: "job-1",
        imported,
        errors: records.length - imported,
        report: records.map((record, index) => ({
          row: rowOffset + index + 1,
          status: record.image ? "imported" : "error",
          message: record.error || undefined,
        })),
      }
    },
  }
  return store
}

function createClient(url) {
  const socket = new WebSocket(url)
  const backlog = []
  const waiters = []
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString())
    const index = waiters.findIndex((waiter) => waiter.predicate(message))
    if (index >= 0) {
      const [waiter] = waiters.splice(index, 1)
      clearTimeout(waiter.timer)
      waiter.resolve(message)
    } else {
      backlog.push(message)
    }
  })
  const opened = new Promise((resolve, reject) => {
    socket.once("open", resolve)
    socket.once("error", reject)
  })
  return {
    socket,
    opened,
    send: (message) => socket.send(JSON.stringify(message)),
    waitFor(predicate, timeoutMs = 5000) {
      const index = backlog.findIndex(predicate)
      if (index >= 0) return Promise.resolve(backlog.splice(index, 1)[0])
      return new Promise((resolve, reject) => {
        const waiter = {
          predicate,
          resolve,
          timer: setTimeout(() => {
            const waiterIndex = waiters.indexOf(waiter)
            if (waiterIndex >= 0) waiters.splice(waiterIndex, 1)
            reject(new Error("Timed out waiting for image-game WebSocket message."))
          }, timeoutMs),
        }
        waiters.push(waiter)
      })
    },
  }
}

async function createHarness(t) {
  const store = createStore()
  const game = createImageGameServer({ store })
  const server = http.createServer()
  const clients = []
  server.on("upgrade", (request, socket, head) => {
    game.webSocketServer.handleUpgrade(request, socket, head, (client) => {
      clients.push(client)
      game.webSocketServer.emit("connection", client, request)
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const url = `ws://127.0.0.1:${server.address().port}/image-game/ws`
  t.after(async () => {
    for (const client of clients) client.close()
    await new Promise((resolve) => game.webSocketServer.close(resolve))
    await new Promise((resolve) => server.close(resolve))
  })
  await game.ready
  return { store, game, url }
}

test("host, guests, display, idempotent judging, and archived history work together", async (t) => {
  const { url } = await createHarness(t)
  const host = createClient(url)
  await host.opened
  host.send({
    type: "create",
    name: "المضيف",
    accessToken: HOST_TOKEN,
    categoryIds: ["animals"],
    teamNames: { A: "الصقور", B: "النسور" },
  })
  const lobby = await host.waitFor((message) => message.type === "lobby" && message.isHost)
  assert.match(lobby.code, /^[A-HJ-NP-Z2-9]{5}$/)

  const player = createClient(url)
  await player.opened
  player.send({ type: "join", code: lobby.code, name: "لاعب", team: "A" })
  await player.waitFor((message) => message.type === "joined")
  const joinedLobby = await host.waitFor((message) => message.type === "lobby" && message.players.length === 1)
  assert.equal(joinedLobby.players[0].displayName, "لاعب")

  const display = createClient(url)
  await display.opened
  display.send({ type: "display", code: lobby.code })
  await display.waitFor((message) => message.type === "lobby")

  host.send({ type: "draw", requestId: "draw-request-0001" })
  await host.waitFor((message) => message.type === "state" && message.match.status === "ready")
  host.send({ type: "start", requestId: "start-request-0001" })
  const activeHostState = await host.waitFor((message) => message.type === "state" && message.match.status === "playing")
  const activePlayerState = await player.waitFor((message) => message.type === "state" && message.match.status === "playing")
  const activeDisplayState = await display.waitFor((message) => message.type === "state" && message.match.status === "playing")
  assert.equal(activeHostState.match.currentImage.answer.mainAnswerAr.startsWith("إجابة "), true)
  assert.equal(activePlayerState.match.currentImage.answer, undefined)
  assert.equal(activeDisplayState.match.currentImage.answer, undefined)

  player.send({ type: "correct" })
  const denied = await player.waitFor((message) => message.type === "error")
  assert.match(denied.message, /مضيف الغرفة/)

  const actionId = "correct-request-0001"
  host.send({ type: "correct", requestId: actionId })
  const scored = await host.waitFor((message) =>
    message.type === "state" && message.match.imageCount === 2 && message.match.correctAnswers[activeHostState.match.activeTeam] === 1,
  )
  host.send({ type: "correct", requestId: actionId })
  const duplicateResult = await host.waitFor((message) => message.type === "state" && message.match.imageCount === 2)
  assert.equal(duplicateResult.match.correctAnswers[activeHostState.match.activeTeam], 1)
  assert.equal(scored.match.currentImage.id, duplicateResult.match.currentImage.id)

  host.send({ type: "close", requestId: "close-request-0001" })
  await host.waitFor((message) => message.type === "closed")

  const historyClient = createClient(url)
  await historyClient.opened
  historyClient.send({ type: "historyList", accessToken: HOST_TOKEN })
  const history = await historyClient.waitFor((message) => message.type === "history")
  assert.equal(history.items[0].code, lobby.code)
  assert.equal(history.items[0].status, "closed")
  assert.equal(history.items[0].matches[0].answers.length, 2)
})

test("image records require safe HTTPS licensing metadata and supported file signatures", () => {
  const image = {
    categoryId: "animals",
    mainAnswerAr: "أسد",
    alternativeAnswers: [],
    imageUrl: "https://images.example/lion.jpg",
    sourceName: "Example",
    sourceUrl: "https://source.example/lion",
    license: "CC BY 4.0",
  }
  assert.equal(validateImageInput(image).mainAnswerAr, "أسد")
  assert.throws(() => validateImageInput({ ...image, sourceUrl: "https://user:pass@source.example/lion" }))
  assert.throws(() => validateImageInput({ ...image, license: " " }))
  const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0, 1, 0, 0])
  assert.doesNotThrow(() => validateImageFile(jpegHeader, "image/jpeg"))
  assert.throws(() => validateImageFile(jpegHeader, "image/png"))
})

test("history and CSV administration require an authenticated host and report bad rows", async (t) => {
  const { url } = await createHarness(t)
  const client = createClient(url)
  await client.opened
  client.send({ type: "historyList" })
  const deniedHistory = await client.waitFor((message) => message.type === "error")
  assert.match(deniedHistory.message, /Authentication failed/)

  const record = {
    categoryId: "animals",
    mainAnswerAr: "أسد",
    alternativeAnswers: [],
    imageUrl: "https://images.example/lion.jpg",
    sourceName: "Example",
    sourceUrl: "https://source.example/lion",
    license: "CC BY 4.0",
  }
  client.send({
    type: "adminImportImages",
    accessToken: HOST_TOKEN,
    fileName: "licensed-images.csv",
    rowOffset: 20,
    records: [record, { ...record, sourceUrl: "javascript:alert(1)" }],
  })
  const result = await client.waitFor((message) => message.type === "adminImported")
  assert.equal(result.imported, 1)
  assert.equal(result.errors, 1)
  assert.deepEqual(result.report.map((entry) => entry.row), [21, 22])
})
