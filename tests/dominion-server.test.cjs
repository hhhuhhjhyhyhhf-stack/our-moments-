const assert = require("node:assert/strict")
const http = require("node:http")
const { after, before, test } = require("node:test")
const WebSocket = require("ws")
const {
  attachDominionServer,
  CHALLENGE_CONCEPT_CATALOG,
  listChallengeCatalogPage,
} = require("../server/dominion-server.cjs")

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
const GUEST_TWO_ID = "40000000-0000-4000-8000-000000000004"
const HOST_TOKEN = "host-access-token-for-tests"
const GUEST_TOKEN = "guest-access-token-for-tests"
const STRANGER_TOKEN = "stranger-access-token-for-tests"
const GUEST_TWO_TOKEN = "guest-two-access-token-for-tests"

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

function waitFor(client, predicate, timeout = 20000) {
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
      [GUEST_TWO_TOKEN, GUEST_TWO_ID],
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
        : token === GUEST_TWO_TOKEN
          ? [
            { user_id: HOST_ID, friend_id: GUEST_TWO_ID },
            { user_id: GUEST_TWO_ID, friend_id: HOST_ID },
            { user_id: GUEST_ID, friend_id: GUEST_TWO_ID },
            { user_id: GUEST_TWO_ID, friend_id: GUEST_ID },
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

test("challenge library counts unique concepts and one official image per concept", () => {
  const page = listChallengeCatalogPage({ offset: 0, limit: 1000 })
  assert.equal(page.targetConcepts, 5000)
  assert.equal(page.verifiedApprovedConcepts, CHALLENGE_CONCEPT_CATALOG.verifiedApprovedConcepts)
  assert.equal(page.uniqueOfficialImages, page.verifiedApprovedConcepts)
  assert.equal(page.remainingConceptsTo5000, 5000 - page.verifiedApprovedConcepts)
  assert.equal(page.pendingFlagCandidates, 0)
  assert.ok(page.verifiedApprovedConcepts < 5000)

  const conceptIds = new Set()
  const imageIds = new Set()
  let approvedFlags = 0
  for (const category of Object.keys(CHALLENGE_CONCEPT_CATALOG.categories || {})) {
    for (const concept of CHALLENGE_CONCEPT_CATALOG.categories[category]) {
      if (concept.category === "أعلام الدول") {
        approvedFlags += 1
        assert.equal(concept.approvalStatus, "approved")
        assert.equal(concept.verificationStatus, "approved")
        assert.match(concept.license, /permission to publish/i)
        assert.equal(concept.licenseVerificationStatus, "permission_reported")
      }
      assert.equal(concept.approvalStatus, "approved")
      assert.equal(concept.verificationStatus, "approved")
      assert.equal(typeof concept.officialImage?.imageUrl, "string")
      assert.equal(concept.officialImage.archived, false)
      assert.equal(conceptIds.has(concept.conceptId), false)
      conceptIds.add(concept.conceptId)
      assert.equal(imageIds.has(concept.officialImage.imageUrl), false)
      imageIds.add(concept.officialImage.imageUrl)
    }
  }
  assert.equal(conceptIds.size, page.verifiedApprovedConcepts)
  assert.equal(approvedFlags, 196)
  assert.equal(page.items.filter((item) => item.category === "أعلام الدول").length, 196)
})

test("car brand concepts use unique masked local images", () => {
  const category = "ماركات السيارات"
  const concepts = CHALLENGE_CONCEPT_CATALOG.categories[category]
  const page = listChallengeCatalogPage({ category, limit: 1000 })
  const imageUrls = new Set()

  assert.ok(concepts.length >= 500)
  assert.equal(page.categoryCounts[category], concepts.length)
  assert.equal(page.items.length, concepts.length)

  for (const concept of concepts) {
    assert.equal(concept.category, category)
    assert.equal(concept.approvalStatus, "approved")
    assert.equal(concept.verificationStatus, "approved")
    assert.equal(concept.sourceName, "CarBrandLogos")
    assert.equal(concept.licenseVerificationStatus, "permission_reported")
    assert.equal(concept.officialImage.archived, false)
    assert.equal(concept.officialImage.textMasked, true)
    assert.match(concept.officialImage.imageUrl, /^\/dominion\/assets\/car-brands\/.+\.png\?text-mask=narrow-v2$/)
    assert.equal(imageUrls.has(concept.officialImage.imageUrl), false)
    imageUrls.add(concept.officialImage.imageUrl)
  }
})

test("vegetable concepts use unique botan images and contain no fruit category collisions", () => {
  const category = "الخضروات"
  const concepts = CHALLENGE_CONCEPT_CATALOG.categories[category]
  const page = listChallengeCatalogPage({ category, limit: 1000 })
  const imageUrls = new Set()
  const answerOwners = new Map()

  assert.ok(concepts.length >= 80)
  assert.equal(page.categoryCounts[category], concepts.length)
  assert.equal(page.items.length, concepts.length)

  for (const concept of concepts) {
    assert.equal(concept.category, category)
    assert.equal(concept.approvalStatus, "approved")
    assert.equal(concept.verificationStatus, "approved")
    assert.equal(concept.sourceName, "Botan")
    assert.equal(concept.licenseVerificationStatus, "permission_reported")
    assert.equal(concept.officialImage.archived, false)
    assert.equal(new URL(concept.officialImage.imageUrl).hostname, "botan-seo-prod.fly.storage.tigris.dev")
    assert.equal(imageUrls.has(concept.officialImage.imageUrl), false)
    imageUrls.add(concept.officialImage.imageUrl)

    for (const answer of [...concept.alternativesAr, ...concept.alternativeNamesEn]) {
      const answerKey = String(answer).normalize("NFKC").trim().toLowerCase()
      const existingOwner = answerOwners.get(answerKey)
      assert.ok(!existingOwner || existingOwner === concept.conceptId, `Ambiguous vegetable answer: ${answer}`)
      answerOwners.set(answerKey, concept.conceptId)
    }
  }
})

test("fruit concepts use the live eat learn tropical fruit source with unique answers", () => {
  const category = "الفواكه"
  const concepts = CHALLENGE_CONCEPT_CATALOG.categories[category]
  const page = listChallengeCatalogPage({ category, limit: 1000 })
  const imageUrls = new Set()
  const answerOwners = new Map()

  assert.ok(concepts.length >= 90)
  assert.equal(page.categoryCounts[category], concepts.length)
  assert.equal(page.items.length, concepts.length)
  assert.equal(CHALLENGE_CONCEPT_CATALOG.categories["الفواكه والخضروات"], undefined)

  for (const concept of concepts) {
    assert.equal(concept.category, category)
    assert.equal(concept.approvalStatus, "approved")
    assert.equal(concept.verificationStatus, "approved")
    assert.equal(concept.sourceName, "Live Eat Learn")
    assert.equal(concept.sourceUrl, "https://www.liveeatlearn.com/tropical-fruits/")
    assert.equal(concept.licenseVerificationStatus, "permission_reported")
    assert.equal(concept.officialImage.archived, false)
    assert.equal(new URL(concept.officialImage.imageUrl).hostname, "www.liveeatlearn.com")
    assert.equal(imageUrls.has(concept.officialImage.imageUrl), false)
    imageUrls.add(concept.officialImage.imageUrl)

    for (const answer of [...concept.alternativesAr, ...concept.alternativeNamesEn]) {
      const answerKey = String(answer).normalize("NFKC").trim().toLowerCase()
      const existingOwner = answerOwners.get(answerKey)
      assert.ok(!existingOwner || existingOwner === concept.conceptId, `Ambiguous fruit answer: ${answer}`)
      answerOwners.set(answerKey, concept.conceptId)
    }
  }
})

test("animal concepts use one unique approved image from the authorized sources", () => {
  const category = "الحيوانات"
  const concepts = CHALLENGE_CONCEPT_CATALOG.categories[category]
  const page = listChallengeCatalogPage({ category, limit: 1000 })
  const imageUrls = new Set()
  const answerOwners = new Map()
  const normalizeAnswer = (value) => String(value)
    .normalize("NFKC")
    .replace(/[ـًٌٍَُِّْ]/g, "")
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^ال/, "")

  assert.ok(concepts.length > 200)
  assert.equal(page.categoryCounts[category], concepts.length)
  assert.equal(page.items.length, concepts.length)
  for (const concept of concepts) {
    const sourceHost = new URL(concept.sourceUrl).hostname
    const imageHost = new URL(concept.officialImage.imageUrl).hostname
    assert.equal(concept.category, category)
    assert.equal(concept.approvalStatus, "approved")
    assert.equal(concept.verificationStatus, "approved")
    assert.equal(concept.licenseVerificationStatus, "permission_reported")
    assert.match(concept.licensePermissionEvidence, /project owner reports/i)
    assert.ok(["www.7ywn.com", "www.animals-wd.com"].includes(sourceHost))
    assert.equal(imageHost, sourceHost)
    assert.equal(concept.officialImage.originalUrl, concept.officialImage.imageUrl)
    assert.equal(concept.officialImage.archived, false)
    assert.ok(concept.alternativesAr.includes(concept.primaryAnswerAr))
    assert.equal(imageUrls.has(concept.officialImage.imageUrl), false)
    imageUrls.add(concept.officialImage.imageUrl)
    for (const answer of concept.alternativesAr) {
      const answerKey = normalizeAnswer(answer)
      const existingOwner = answerOwners.get(answerKey)
      assert.ok(!existingOwner || existingOwner === concept.conceptId, `Ambiguous animal answer: ${answer}`)
      answerOwners.set(answerKey, concept.conceptId)
    }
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
    categories: ["الحيوانات"],
    accessToken: "invalid-access-token-for-tests",
  })
  const invalidSession = await waitFor(host, (message) => message.type === "error")
  assert.match(invalidSession.message, /سجّل الدخول/)

  send(host, {
    type: "create",
    name: "Host",
    categories: ["الحيوانات"],
    accessToken: HOST_TOKEN,
  })
  const created = await waitFor(host, (message) => message.type === "lobby")
  assert.match(created.code, /^[A-HJ-NP-Z2-9]{5}$/)
  assert.equal(created.members.length, 1)
  assert.equal(created.members[0].id, HOST_ID)

  const stranger = makeClient()
  await new Promise((resolve, reject) => {
    stranger.socket.once("open", resolve)
    stranger.socket.once("error", reject)
  })
  send(stranger, {
    type: "join",
    code: "0000000000000000",
    name: "Stranger",
    accessToken: STRANGER_TOKEN,
  })
  const rejected = await waitFor(stranger, (message) => message.type === "error")
  assert.match(rejected.message, /5 أحرف/)

  send(stranger, {
    type: "join",
    code: created.code,
    name: "Stranger",
    accessToken: STRANGER_TOKEN,
  })
  const nonFriend = await waitFor(stranger, (message) => message.type === "error")
  assert.ok(typeof nonFriend.message === "string" && nonFriend.message.length > 0)

  const guest = makeClient()
  await new Promise((resolve, reject) => {
    guest.socket.once("open", resolve)
    guest.socket.once("error", reject)
  })
  send(guest, {
    type: "join",
    code: created.code,
    name: "Guest",
    accessToken: GUEST_TOKEN,
  })
  const joined = await waitFor(guest, (message) => message.type === "lobby")
  assert.equal(joined.members.length, 2)
  assert.ok(joined.members.some((member) => member.id === GUEST_ID))
  send(guest, { type: "team", team: "A" })
  await waitFor(host, (message) => message.type === "lobby")

  send(guest, { type: "start" })
  const deniedStart = await waitFor(guest, (message) => message.type === "error")
  assert.match(deniedStart.message, /المضيف/)

  const guestTwo = makeClient()
  await new Promise((resolve, reject) => {
    guestTwo.socket.once("open", resolve)
    guestTwo.socket.once("error", reject)
  })
  send(guestTwo, {
    type: "join",
    code: created.code,
    name: "Guest Two",
    accessToken: GUEST_TWO_TOKEN,
  })
  await waitFor(guestTwo, (message) => message.type === "lobby")
  send(guestTwo, { type: "team", team: "B" })
  await waitFor(host, (message) => message.type === "lobby")

  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.equal(state.phase, "playing")
  assert.ok(state.item?.image)
  assert.equal("answer" in state.item, true)
  assert.ok(Array.isArray(state.teamMembers.A))
  assert.ok(Array.isArray(state.teamMembers.B))
})

test("challenge room accepts team names and starts with one team on each side", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "create",
    name: "Player One",
    categories: ["الحيوانات"],
    accessToken: HOST_TOKEN,
  })
  const lobby = await waitFor(host, (message) => message.type === "lobby")

  const player = makeClient()
  await new Promise((resolve, reject) => {
    player.socket.once("open", resolve)
    player.socket.once("error", reject)
  })
  send(player, {
    type: "join",
    code: lobby.code,
    name: "Player Two",
    accessToken: GUEST_TOKEN,
  })
  await waitFor(player, (message) => message.type === "lobby")
  send(player, { type: "team", team: "A" })
  await waitFor(player, (message) => message.type === "lobby")
  send(player, { type: "teamName", team: "A", name: "أسود" })
  const teamLobby = await waitFor(player, (message) => message.type === "lobby")
  assert.equal(teamLobby.teamNames.A, "أسود")
})

test("standalone preview creates a solo room and starts images", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "preview",
    name: "صاحب التجربة",
    categories: ["الحيوانات"],
  })
  const lobby = await waitFor(host, (message) => message.type === "lobby")
  assert.equal(lobby.isHost, true)
  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.equal(state.phase, "playing")
  assert.ok(state.item?.image)
  assert.deepEqual(state.timers, { A: 45, B: 45 })
})

test("standalone preview applies an edited image override", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "preview",
    name: "محرر الصور",
    categories: ["ماركات السيارات"],
    approvedImageIds: ["concept_b8510932dad3ddf0fc34661a"],
    reviewMode: "selected",
    editedImageOverrides: [{
      id: "concept_b8510932dad3ddf0fc34661a",
      image: "data:image/png;base64,aGVsbG8=",
    }],
  })
  await waitFor(host, (message) => message.type === "lobby")
  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.equal(state.phase, "playing")
  assert.equal(state.item.category, "ماركات السيارات")
  assert.equal(state.item.image, "data:image/png;base64,aGVsbG8=")
})

test("standalone preview applies a renamed answer to the selected image", async () => {
  const lion = listChallengeCatalogPage({ category: "الحيوانات", search: "أسد" }).items[0]
  assert.ok(lion)
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "preview",
    name: "محرر أسماء الصور",
    categories: ["الحيوانات"],
    approvedImageIds: [lion.id],
    reviewMode: "selected",
    editedAnswerOverrides: [{
      id: lion.id,
      answer: "ملك الغابة",
    }],
  })
  await waitFor(host, (message) => message.type === "lobby")
  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.equal(state.phase, "playing")
  assert.equal(state.item.image, lion.image)
  assert.equal(state.item.answer, "ملك الغابة")
})

test("standalone preview applies the configured team duration", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "preview",
    name: "صاحب التجربة",
    categories: ["الحيوانات"],
    teamDurationSeconds: 90,
  })
  const lobby = await waitFor(host, (message) => message.type === "lobby")
  assert.equal(lobby.teamDurationSeconds, 90)
  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.deepEqual(state.timers, { A: 90, B: 90 })
})

test("challenge preview rejects unsupported team durations", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "preview",
    name: "صاحب التجربة",
    categories: ["الحيوانات"],
    teamDurationSeconds: 14,
  })
  const error = await waitFor(host, (message) => message.type === "error")
  assert.match(error.message, /15 إلى 180/)
})

test("host can start a challenge match without assigned players", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "create",
    name: "Solo Host",
    categories: ["الحيوانات"],
    accessToken: HOST_TOKEN,
  })
  const lobby = await waitFor(host, (message) => message.type === "lobby")
  assert.equal(lobby.members.length, 1)
  assert.equal(lobby.members[0].team, null)
  send(host, { type: "start" })
  const state = await waitFor(host, (message) => message.type === "state")
  assert.equal(state.phase, "playing")
  assert.equal(state.teamNames.A, "الفريق الأول")
  assert.equal(state.teamNames.B, "الفريق الثاني")
  assert.ok(state.item?.image)
})

test("rejects a second room while a challenge room is already open", async () => {
  const host = makeClient()
  await new Promise((resolve, reject) => {
    host.socket.once("open", resolve)
    host.socket.once("error", reject)
  })
  send(host, {
    type: "create",
    name: "Host",
    categories: ["الحيوانات"],
    accessToken: HOST_TOKEN,
  })
  await waitFor(host, (message) => message.type === "lobby")
  send(host, {
    type: "create",
    name: "Second Room",
    categories: ["الحيوانات"],
    accessToken: HOST_TOKEN,
  })
  const duplicateRoom = await waitFor(host, (message) => message.type === "error")
  assert.match(duplicateRoom.message, /غرفة/)
})
