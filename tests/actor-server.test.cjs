const assert = require("node:assert/strict")
const http = require("node:http")
const { after, before, test } = require("node:test")
const WebSocket = require("ws")
const { attachActorServer } = require("../server/actor-server.cjs")

let server
let supabaseServer
let address
let supabaseAddress
const clients = []
const previousSupabaseUrl = process.env.VITE_SUPABASE_URL
const previousSupabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY
const HOST_ID = "10000000-0000-4000-8000-000000000001"
const GUEST_ID = "20000000-0000-4000-8000-000000000002"
const THIRD_ID = "30000000-0000-4000-8000-000000000003"
const STRANGER_ID = "40000000-0000-4000-8000-000000000004"
const HOST_TOKEN = "host-access-token-for-actor-tests"
const GUEST_TOKEN = "guest-access-token-for-actor-tests"
const THIRD_TOKEN = "third-access-token-for-actor-tests"
const STRANGER_TOKEN = "stranger-access-token-for-actor-tests"
const users = new Map([
  [HOST_TOKEN, HOST_ID],
  [GUEST_TOKEN, GUEST_ID],
  [THIRD_TOKEN, THIRD_ID],
  [STRANGER_TOKEN, STRANGER_ID],
])
const friendshipLinks = [
  { user_id: HOST_ID, friend_id: GUEST_ID },
  { user_id: GUEST_ID, friend_id: HOST_ID },
  { user_id: HOST_ID, friend_id: THIRD_ID },
  { user_id: THIRD_ID, friend_id: HOST_ID },
  { user_id: GUEST_ID, friend_id: THIRD_ID },
  { user_id: THIRD_ID, friend_id: GUEST_ID },
]

function makeClient() {
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/actor/ws`)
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
        reject(new Error("Timed out waiting for the actor game server."))
      }, timeout),
    }
    client.waiters.push(waiter)
  })
}

async function open(client) {
  await new Promise((resolve, reject) => {
    client.socket.once("open", resolve)
    client.socket.once("error", reject)
  })
}

function send(client, payload) {
  if (client.socket.readyState !== WebSocket.OPEN) throw new Error("WebSocket is not open.")
  client.socket.send(JSON.stringify(payload))
}

before(async () => {
  supabaseServer = http.createServer((request, response) => {
    const token = request.headers.authorization?.replace(/^Bearer /, "")
    if (request.url === "/auth/v1/user") {
      const id = users.get(token)
      response.writeHead(id ? 200 : 401, { "Content-Type": "application/json" })
      response.end(JSON.stringify(id ? { id, user_metadata: {} } : { message: "Invalid token" }))
      return
    }
    if (request.url.startsWith("/rest/v1/friendships")) {
      const links = [GUEST_TOKEN, THIRD_TOKEN].includes(token) ? friendshipLinks : []
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify(links))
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
  const { webSocketServer } = attachActorServer({ resultPauseMs: 40 })
  server.on("upgrade", (request, socket, head) => {
    if (new URL(request.url, `http://${request.headers.host}`).pathname !== "/actor/ws") {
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
    if (client.socket.readyState === WebSocket.OPEN || client.socket.readyState === WebSocket.CONNECTING) client.socket.close()
  }
  await new Promise((resolve) => server.close(resolve))
  await new Promise((resolve) => supabaseServer.close(resolve))
  if (previousSupabaseUrl === undefined) delete process.env.VITE_SUPABASE_URL
  else process.env.VITE_SUPABASE_URL = previousSupabaseUrl
  if (previousSupabaseAnonKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY
  else process.env.VITE_SUPABASE_ANON_KEY = previousSupabaseAnonKey
})

test("private rooms require a signed-in friend and complete secret-vote rounds", async () => {
  const host = makeClient()
  await open(host)
  send(host, { type: "create", name: "Host", accessToken: "invalid-token-for-tests" })
  const rejectedSession = await waitFor(host, (message) => message.type === "error")
  assert.match(rejectedSession.message, /سجّل الدخول|Sign in to Our Moments again/)

  send(host, { type: "create", name: "Host", accessToken: HOST_TOKEN })
  const created = await waitFor(host, (message) => message.type === "lobby")
  assert.match(created.code, /^[A-Z0-9]{5}$/)
  send(host, { type: "start" })
  const notEnoughPlayers = await waitFor(host, (message) => message.type === "error")
  assert.match(notEnoughPlayers.message, /3 لاعبين/)

  const stranger = makeClient()
  await open(stranger)
  send(stranger, { type: "join", code: created.code, name: "Stranger", accessToken: STRANGER_TOKEN })
  const rejectedFriend = await waitFor(stranger, (message) => message.type === "error")
  assert.match(rejectedFriend.message, /مقبولين|accepted friends/)

  const guest = makeClient()
  const third = makeClient()
  await Promise.all([open(guest), open(third)])
  send(guest, { type: "join", code: created.code, name: "Guest", accessToken: GUEST_TOKEN })
  await waitFor(guest, (message) => message.type === "lobby")
  send(third, { type: "join", code: created.code, name: "Third", accessToken: THIRD_TOKEN })
  await waitFor(third, (message) => message.type === "lobby")

  send(host, { type: "start" })
  const states = await Promise.all([host, guest, third].map((client) => waitFor(client, (message) => message.type === "state")))
  const actorIndex = states.findIndex((state) => state.role === "actor")
  assert.notEqual(actorIndex, -1)
  const actorState = states[actorIndex]
  const playerState = states.find((state) => state.role === "player")
  assert.equal(actorState.task, null)
  assert.equal(typeof playerState.task, "string")
  assert.equal("actorId" in actorState, false)
  assert.equal("actorId" in playerState, false)
  assert.equal(states.filter((state) => state.role === "actor").length, 1)

  const playersById = new Map(states.map((state) => [state.myId, state.players.find((player) => player.id === state.myId)]))
  send(host, { type: "begin-vote" })
  await Promise.all([host, guest, third].map((client) => waitFor(client, (message) => message.type === "state" && message.phase === "voting")))
  const clientsById = new Map(states.map((state, index) => [state.myId, [host, guest, third][index]]))
  states.forEach((state, index) => {
    const target = states[(index + 1) % states.length].myId
    send([host, guest, third][index], { type: "vote", targetId: target })
  })
  await waitFor(host, (message) => message.type === "state" && message.phase === "roundResult")
  const nextRound = await waitFor(host, (message) => message.type === "state" && message.phase === "task" && message.round === 2)
  assert.equal(nextRound.role, states[0].role)

  send(host, { type: "begin-vote" })
  await Promise.all([host, guest, third].map((client) => waitFor(client, (message) => message.type === "state" && message.phase === "voting" && message.round === 2)))
  for (const state of states) {
    const targetId = state.role === "actor" ? states.find((candidate) => candidate.role === "player").myId : actorState.myId
    send(clientsById.get(state.myId), { type: "vote", targetId })
  }
  const finished = await waitFor(host, (message) => message.type === "state" && message.phase === "finished")
  assert.equal(finished.winner, "players")
  assert.equal(finished.actorName, playersById.get(actorState.myId).name)

  send(host, { type: "rematch" })
  const hostWaiting = await waitFor(host, (message) => message.type === "state" && message.phase === "finished" && message.rematchAccepted === 1)
  assert.equal(hostWaiting.rematchRequested, true)

  send(guest, { type: "rematch" })
  await waitFor(guest, (message) => message.type === "state" && message.phase === "finished" && message.rematchAccepted === 2)

  send(third, { type: "rematch" })
  const rematchStates = await Promise.all([host, guest, third].map((client) =>
    waitFor(client, (message) => message.type === "state" && message.phase === "task" && message.round === 1)))
  assert.equal(rematchStates.length, 3)
  assert.equal(rematchStates.filter((state) => state.role === "actor").length, 1)
})
