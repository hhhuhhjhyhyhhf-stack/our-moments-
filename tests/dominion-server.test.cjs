const assert = require("node:assert/strict")
const http = require("node:http")
const { after, before, test } = require("node:test")
const WebSocket = require("ws")
const { attachDominionServer, CHALLENGE_CATEGORIES, ITEM_DECK, PHOTO_BY_ANSWER, COUNTRY_FLAGS, resolveChallengeImage } = require("../server/dominion-server.cjs")

let server
let supabaseServer
let address
let supabaseAddress
const clients = []
const previousSupabaseUrl = process.env.VITE_SUPABASE_URL
const previousSupabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY
const HOST_ID = "10000000-0000-4000-8000-000000000001"
const GUEST_ID = "20000000-0000-4000-8000-000000000002"
const STRANGER_ID = "30000000-0000-4000-8000-000000000003"
const GUEST2_ID = "40000000-0000-4000-8000-000000000004"
const HOST_TOKEN = "host-access-token-for-tests"
const GUEST_TOKEN = "guest-access-token-for-tests"
const STRANGER_TOKEN = "stranger-access-token-for-tests"
const GUEST2_TOKEN = "guest-two-access-token-for-tests"

function makeClient() {
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/dominion/ws`)
  const client = { socket, messages: [], waiters: [] }
  socket.on("message", (raw) => {
    let message
    try {
      message = JSON.parse(raw.toString())
    } catch {
      return
    }
    const waiterIndex = client.waiters.findIndex((waiter) => waiter.predicate(message))
    if (waiterIndex >= 0) {
      const [waiter] = client.waiters.splice(waiterIndex, 1)
      clearTimeout(waiter.timer)
      waiter.resolve(message)
    } else {
      client.messages.push(message)
    }
  })
  clients.push(client)
  return client
}

function waitFor(client, predicate, timeout = 4000) {
  const index = client.messages.findIndex(predicate)
  if (index >= 0) return Promise.resolve(client.messages.splice(index, 1)[0])
  return new Promise((resolve, reject) => {
    const waiter = {
      predicate,
      resolve,
      reject,
      timer: setTimeout(() => {
        client.waiters = client.waiters.filter((item) => item !== waiter)
        reject(new Error("Timed out waiting for the Dominion server."))
      }, timeout),
    }
    client.waiters.push(waiter)
  })
}

function send(client, payload) {
  if (client.socket.readyState !== WebSocket.OPEN) throw new Error("WebSocket is not open.")
  client.socket.send(JSON.stringify(payload))
}

before(async () => {
  supabaseServer = http.createServer((request, response) => {
    const token = request.headers.authorization?.replace(/^Bearer /, "")
    const users = new Map([
      [HOST_TOKEN, HOST_ID],
      [GUEST_TOKEN, GUEST_ID],
      [STRANGER_TOKEN, STRANGER_ID],
      [GUEST2_TOKEN, GUEST2_ID],
    ])
    if (request.url === "/auth/v1/user") {
      const id = users.get(token)
      response.writeHead(id ? 200 : 401, { "Content-Type": "application/json" })
      response.end(JSON.stringify(id ? { id, user_metadata: {} } : { message: "Invalid token" }))
      return
    }
    if (request.url.startsWith("/rest/v1/friendships")) {
      const friendships = token === GUEST_TOKEN
        ? [
          { user_id: HOST_ID, friend_id: GUEST_ID },
          { user_id: GUEST_ID, friend_id: HOST_ID },
        ]
        : token === GUEST2_TOKEN
          ? [
            { user_id: HOST_ID, friend_id: GUEST2_ID },
            { user_id: GUEST2_ID, friend_id: HOST_ID },
            { user_id: GUEST_ID, friend_id: GUEST2_ID },
            { user_id: GUEST2_ID, friend_id: GUEST_ID },
          ]
          : []
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify(friendships))
      return
    }
    response.writeHead(404)
    response.end()
  })
  await new Promise((resolve) => supabaseServer.listen(0, "127.0.0.1", resolve))
  supabaseAddress = supabaseServer.address()
  process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${supabaseAddress.port}`
  process.env.VITE_SUPABASE_ANON_KEY = "test-public-key"

  server = http.createServer()
  const webSocketServer = attachDominionServer()
  server.on("upgrade", (request, socket, head) => {
    if (new URL(request.url, `http://${request.headers.host}`).pathname !== "/dominion/ws") {
      socket.destroy()
      return
    }
    webSocketServer.handleUpgrade(request, socket, head, (client) => {
      webSocketServer.emit("connection", client, request)
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  address = server.address()
})

after(async () => {
  for (const client of clients) {
    if (client.socket.readyState === WebSocket.OPEN || client.socket.readyState === WebSocket.CONNECTING) {
      client.socket.close()
    }
  }
  await new Promise((resolve) => server.close(resolve))
  await new Promise((resolve) => supabaseServer.close(resolve))
  if (previousSupabaseUrl === undefined) delete process.env.VITE_SUPABASE_URL
  else process.env.VITE_SUPABASE_URL = previousSupabaseUrl
  if (previousSupabaseAnonKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY
  else process.env.VITE_SUPABASE_ANON_KEY = previousSupabaseAnonKey
})

test("photo cards have answers and resolved real images", () => {
  for (const [category, cards] of Object.entries(ITEM_DECK)) {
    assert.ok(cards.length > 0, `${category} should have cards`)
    const seenImages = new Set()
    for (const card of cards) {
      assert.ok(card.answer.trim().length > 0, `${category} card needs an answer`)
      const image = resolveChallengeImage(card)
      if (image) {
        assert.ok(!seenImages.has(image), `${category} reuses an image for ${card.answer}`)
        seenImages.add(image)
      }
      if (COUNTRY_FLAGS[card.answer]) {
        assert.ok(typeof COUNTRY_FLAGS[card.answer] === "string", `${card.answer} should have a flag code`)
      } else if (PHOTO_BY_ANSWER[card.answer]) {
        assert.match(PHOTO_BY_ANSWER[card.answer], /^https:\/\/images\.unsplash\.com\//)
      } else if (!card.extra) {
        assert.ok(typeof card.image === "string" && card.image.length > 0, `${card.answer} should have an image`)
      }
    }
  }
  for (const category of CHALLENGE_CATEGORIES) {
    assert.ok(ITEM_DECK[category].some((card) => resolveChallengeImage(card)), `${category} should have a verified image`)
  }
})

test("photo selection never falls back to an unverified deck image", () => {
  const wolf = ITEM_DECK["الحيوانات"].find((card) => card.answer === "ذئب")
  assert.match(resolveChallengeImage(wolf), /^https:\/\/images\.unsplash\.com\/photo-1588167056547-c183313da47c/)
  assert.equal(resolveChallengeImage({ answer: "غير معروف", image: "https://images.unsplash.com/photo-example" }), null)
  assert.ok(!CHALLENGE_CATEGORIES.includes("شخصيات كرتونية"))
  assert.ok(CHALLENGE_CATEGORIES.includes("أشهر المباني"))
})

test("expanded photo bank adds verified animals, produce, and country flags", () => {
  const additions = {
    "الحيوانات": ["ذئب", "حمار وحشي", "غوريلا", "كنغر", "تمساح"],
    "الفواكه والخضروات": ["طماطم", "باذنجان", "رمان", "خوخ"],
    "الطيور": ["نسر", "بطة"],
  }
  for (const [category, answers] of Object.entries(additions)) {
    for (const answer of answers) {
      const card = ITEM_DECK[category].find((item) => item.answer === answer)
      assert.ok(card, `${answer} should be available in ${category}`)
      assert.ok(resolveChallengeImage(card), `${answer} should have a verified photo`)
    }
  }
  for (const answer of ["الأرجنتين", "أستراليا", "الصين", "جنوب أفريقيا", "نيوزيلندا", "تشيلي"]) {
    const card = ITEM_DECK["أعلام الدول"].find((item) => item.answer === answer)
    assert.ok(card, `${answer} should be available in flags`)
    assert.match(resolveChallengeImage(card), /^https:\/\/flagcdn\.com\/w320\/[a-z]{2}\.png$/)
  }
})

test("private rooms require the invite code and start a server-owned match", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "create",
    name: "Host",
    categories: ["أعلام الدول"],
    teamAName: "الفريق الأول",
    teamBName: "الفريق الثاني",
    accessToken: "invalid-access-token-for-tests",
  })
  const invalidSession = await waitFor(host, (message) => message.type === "error")
  assert.match(invalidSession.message, /سجّل الدخول|Sign in to Our Moments again/)

  send(host, {
    type: "create",
    name: "Host",
    categories: ["أعلام الدول"],
    teamAName: "الفريق الأول",
    teamBName: "الفريق الثاني",
    accessToken: HOST_TOKEN,
  })
  const created = await waitFor(host, (message) => message.type === "lobby")
  assert.match(created.code, /^[A-HJKLMNPQRSTUVWXYZ23456789]{5}$/)
  assert.equal(created.members.length, 1)
  assert.equal(created.members[0].id, HOST_ID)
  assert.equal(created.members[0].team, null)

  const stranger = makeClient()
  await new Promise((resolve, reject) => {
    stranger.socket.once("open", resolve)
    stranger.socket.once("error", reject)
  })
  send(stranger, {
    type: "join",
    code: "ZZZZZ",
    name: "Stranger",
    category: "العلوم",
    accessToken: STRANGER_TOKEN,
  })
  const rejected = await waitFor(stranger, (message) => message.type === "error")
  assert.match(rejected.message, /غير متاحة|not accepting players/)

  send(stranger, {
    type: "join",
    code: created.code,
    name: "Stranger",
    category: "العلوم",
    accessToken: STRANGER_TOKEN,
  })
  const nonFriend = await waitFor(stranger, (message) => message.type === "error")
  assert.match(nonFriend.message, /مقبولين|accepted friends/)

  const guest = makeClient()
  await new Promise((resolve, reject) => {
    guest.socket.once("open", resolve)
    guest.socket.once("error", reject)
  })
  send(guest, {
    type: "join",
    code: created.code,
    name: "Guest",
    category: "العلوم",
    accessToken: GUEST_TOKEN,
  })
  const joined = await waitFor(guest, (message) => message.type === "lobby")
  assert.equal(joined.members.length, 2)
  assert.ok(joined.members.some((member) => member.id === GUEST_ID))

  send(guest, { type: "team", team: "B" })
  await waitFor(guest, (message) => message.type === "lobby" && message.members.find((member) => member.id === GUEST_ID)?.team === "B")

  const guestA = makeClient()
  await new Promise((resolve, reject) => {
    guestA.socket.once("open", resolve)
    guestA.socket.once("error", reject)
  })
  send(guestA, {
    type: "join",
    code: created.code,
    name: "Guest A",
    category: "العلوم",
    accessToken: GUEST2_TOKEN,
  })
  await waitFor(guestA, (message) => message.type === "lobby")
  send(guestA, { type: "team", team: "A" })
  await waitFor(guestA, (message) => message.type === "lobby" && message.members.find((member) => member.id === GUEST2_ID)?.team === "A")

  send(guest, { type: "start" })
  const deniedStart = await waitFor(guest, (message) => message.type === "error")
  assert.match(deniedStart.message, /المضيف/)

  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.equal(state.phase, "playing")
  assert.match(state.item.image, /^https:\/\/flagcdn\.com\/w320\/[a-z]{2}\.png$/)
  assert.equal(state.timers.A, 45)
  assert.equal(state.timers.B, 45)
  assert.ok(state.item.answer)
  assert.equal(state.isHost, true)
  const guestState = await waitFor(guest, (message) => message.type === "state")
  assert.equal(guestState.teamMembers.A.length, 1)
  assert.equal(guestState.teamMembers.B.length, 1)
  assert.equal(guestState.item.answer, null)

  send(host, { type: "correct" })
  const switched = await waitFor(host, (message) => message.type === "state" && message.activeTeam === "B")
  assert.equal(switched.activeTeam, "B")

  send(host, { type: "skip" })
  const skipped = await waitFor(host, (message) => message.type === "state" && message.timers.B === 42)
  assert.equal(skipped.timers.B, 42)
})

test("challenge teams get names and the host is not assigned to a team", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "create",
    name: "Player One",
    categories: ["أعلام الدول"],
    accessToken: HOST_TOKEN,
  })
  const lobby = await waitFor(host, (message) => message.type === "lobby")
  assert.equal(lobby.teamNames.A, "الفريق الأول")
  assert.equal(lobby.teamNames.B, "الفريق الثاني")
  send(host, { type: "start" })
  const error = await waitFor(host, (message) => message.type === "error")
  assert.match(error.message, /لاعبًا|فريق/)
})

test("rejects creating multiple rooms on a single socket", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "create",
    name: "Host",
    categories: ["أعلام الدول"],
    teamAName: "الفريق الأول",
    teamBName: "الفريق الثاني",
    accessToken: HOST_TOKEN,
  })
  await waitFor(host, (message) => message.type === "lobby")
  send(host, {
    type: "create",
    name: "Second Room",
    categories: ["الحيوانات"],
    teamAName: "الفريق الأول",
    teamBName: "الفريق الثاني",
    accessToken: HOST_TOKEN,
  })
  const duplicateRoom = await waitFor(host, (message) => message.type === "error")
  assert.match(duplicateRoom.message, /غرفة بالفعل/)
})
