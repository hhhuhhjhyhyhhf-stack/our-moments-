const $ = (selector) => document.querySelector(selector)
const setupView = $("#setup-view")
const lobbyView = $("#lobby-view")
const gameView = $("#game-view")
const setupError = $("#setup-error")
const lobbyError = $("#lobby-error")
const toast = $("#toast")
const palette = ["#3B82F6", "#93C5FD", "#1857D6", "#E6A15D", "#C94C12", "#F28B36", "#7C3917", "#D97934", "#B85B21", "#F0C18F"]
let config = { categories: [], playerCounts: [], onlineEnabled: false }
let socket = null
let activeMode = "solo"
let roomCode = ""
let currentGame = null
let toastTimer = null
let gameTimer = null
let manualClose = false

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]))

function showToast(message) {
  toast.textContent = message
  toast.classList.add("visible")
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3200)
}

function showView(view) {
  setupView.classList.toggle("hidden", view !== "setup")
  lobbyView.classList.toggle("hidden", view !== "lobby")
  gameView.classList.toggle("hidden", view !== "game")
}

function setConnection(connected, label) {
  const dot = $("#connection-dot")
  dot.parentElement.classList.toggle("connected", connected)
  $("#connection-label").textContent = label
}

function setInlineError(target, message) {
  target.textContent = message || ""
}

function send(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showToast("The arena connection is not ready. Try again.")
    return
  }
  socket.send(JSON.stringify(payload))
}

function requestParentAccessToken() {
  if (window.parent === window) {
    return Promise.reject(new Error("Open this invite from Our Moments and sign in to join a private room."))
  }
  return new Promise((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const timeout = setTimeout(() => {
      window.removeEventListener("message", receiveResponse)
      reject(new Error("Couldn't verify your Our Moments session. Reopen the game from your private space."))
    }, 8000)
    function receiveResponse(event) {
      if (event.origin !== location.origin || event.source !== window.parent) return
      if (!event.data || typeof event.data !== "object" || event.data.type !== "dominion:auth-response" || event.data.requestId !== requestId) return
      clearTimeout(timeout)
      window.removeEventListener("message", receiveResponse)
      if (typeof event.data.accessToken === "string") resolve(event.data.accessToken)
      else reject(new Error(typeof event.data.error === "string" ? event.data.error : "Sign in to Our Moments to play online."))
    }
    window.addEventListener("message", receiveResponse)
    window.parent.postMessage({ type: "dominion:auth-request", requestId }, location.origin)
  })
}

function ensureConnection() {
  if (socket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(socket.readyState)) return
  manualClose = false
  const protocol = location.protocol === "https:" ? "wss:" : "ws:"
  const connection = new WebSocket(`${protocol}//${location.host}/dominion/ws`)
  socket = connection
  setConnection(false, "Connecting to arena…")
  connection.addEventListener("open", () => {
    if (socket !== connection) return
    setConnection(true, "Connected to arena")
  })
  connection.addEventListener("message", (event) => {
    if (socket !== connection) return
    let message
    try {
      message = JSON.parse(event.data)
    } catch {
      showToast("The arena sent an invalid response.")
      return
    }
    if (message.type === "error") {
      setInlineError(setupError, message.message)
      setInlineError(lobbyError, message.message)
      showToast(message.message)
    } else if (message.type === "lobby") {
      currentGame = null
      roomCode = message.code
      renderLobby(message)
    } else if (message.type === "state") {
      currentGame = message.state
      roomCode = message.state.code
      renderGame(message.state)
    }
  })
  connection.addEventListener("close", () => {
    if (socket !== connection) return
    socket = null
    setConnection(false, "Disconnected")
    if (!manualClose && !setupView.classList.contains("hidden")) {
      showToast("Connection closed. Reconnect to continue.")
    }
  })
  connection.addEventListener("error", () => {
    if (socket === connection) setConnection(false, "Connection error")
  })
}

function modeName(mode) {
  return mode === "solo" ? "Solo vs AI" : mode === "local" ? "Pass & play" : "Private room"
}

function renderLobby(lobby) {
  showView("lobby")
  setInlineError(lobbyError, "")
  $("#room-code").textContent = lobby.code
  $("#lobby-count").textContent = `${lobby.members.length} / ${lobby.playerCount} players`
  const memberMarkup = lobby.members.map((member, index) => {
    const isMe = member.id === lobby.me
    const canChange = !currentGame && isMe && lobby.mode === "online"
    const options = config.categories.map((category) =>
      `<option value="${escapeHtml(category)}" ${member.category === category ? "selected" : ""}>${escapeHtml(category)}</option>`,
    ).join("")
    const categoryContent = canChange
      ? `<select class="member-category" data-player-id="${escapeHtml(member.id)}" aria-label="Category for ${escapeHtml(member.name)}">${options}</select>`
      : `<small>${escapeHtml(member.category)}</small>`
    return `<div class="lobby-player">
      <span class="player-avatar" style="--owner-color:${palette[index % palette.length]}">${escapeHtml(member.name.slice(0, 1).toUpperCase())}</span>
      <span><strong>${escapeHtml(member.name)}${isMe ? " · YOU" : ""}</strong><small>${member.isHost ? "ROOM HOST" : "READY TO PLAY"}</small></span>
      ${categoryContent}
    </div>`
  }).join("")
  $("#lobby-players").innerHTML = memberMarkup || `<p class="answer-wait">Waiting for players to join.</p>`
  const startButton = $("#start-match")
  const isHost = lobby.me === lobby.hostId
  startButton.disabled = !isHost || lobby.members.length < 2
  startButton.textContent = isHost ? "Start the match ↗" : "Waiting for host"
  startButton.onclick = () => {
    setInlineError(lobbyError, "")
    send({ type: "start" })
  }
  $("#lobby-players").querySelectorAll(".member-category").forEach((select) => {
    select.addEventListener("change", () => send({ type: "category", category: select.value }))
  })
}

function playerColorMap(state) {
  return new Map(state.playerOrder.map((id, index) => [id, palette[index % palette.length]]))
}

function canControl(state, playerId) {
  return state.mode === "local" || state.me === playerId
}

function renderGame(state) {
  clearInterval(gameTimer)
  showView("game")
  const playersById = new Map(state.players.map((player) => [player.id, player]))
  const colors = playerColorMap(state)
  const alive = state.players.filter((player) => player.status === "active")
  const active = playersById.get(state.activePlayerId)
  const canChoose = state.phase === "turnSelection" && active && canControl(state, active.id)
  const eligible = new Set(canChoose ? state.eligibleOpponentIds : [])
  $("#match-status").textContent = state.phase === "finished"
    ? "THE FLOOR HAS A WINNER"
    : state.phase === "questionBankExhausted"
      ? "MATCH PAUSED"
      : "THE FLOOR IS LIVE"
  $("#match-title").innerHTML = state.phase === "finished" ? "A new <em>dominion.</em>" : "Claim your <em>territory.</em>"
  $("#match-room-code").textContent = state.mode === "online" ? state.code : modeName(state.mode)
  $("#territory-count").textContent = `${alive.length} players remain · ${state.cells.filter(Boolean).length} territories`
  $("#turn-badge").textContent = state.phase === "finished"
    ? "MATCH COMPLETE"
    : state.phase === "duel"
      ? (canControl(state, state.duel.turnPlayerId) ? "YOUR ANSWER" : "DUEL LIVE")
      : (canChoose ? "YOUR TURN" : "RIVAL'S TURN")
  $("#turn-badge").style.setProperty("--owner-color", colors.get(state.activePlayerId) || "#3B82F6")

  const grid = $("#floor-grid")
  grid.style.setProperty("--columns", state.width)
  grid.innerHTML = state.cells.map((ownerId) => {
    if (!ownerId) return `<div class="territory empty-territory" aria-hidden="true"></div>`
    const owner = playersById.get(ownerId)
    if (!owner) return `<div class="territory empty-territory" aria-hidden="true"></div>`
    const color = colors.get(ownerId) || "#3B82F6"
    const isEligible = eligible.has(ownerId)
    return `<button type="button" class="territory ${isEligible ? "eligible" : ""} ${owner.status !== "active" ? "eliminated" : ""}"
      style="--owner-color:${color}" data-owner-id="${escapeHtml(ownerId)}"
      aria-label="${isEligible ? `Challenge ${escapeHtml(owner.name)}` : `${escapeHtml(owner.name)} territory`}"
      ${isEligible ? "" : "disabled"}>
      <span class="territory-avatar">${escapeHtml(owner.avatar || owner.name.slice(0, 1).toUpperCase())}</span>
      <span class="territory-name">${escapeHtml(owner.name)}</span>
      <span class="territory-category">${escapeHtml(owner.category)}</span>
    </button>`
  }).join("")
  grid.querySelectorAll(".territory.eligible").forEach((button) => {
    button.addEventListener("click", () => send({ type: "challenge", defenderId: button.dataset.ownerId }))
  })

  $("#floor-hint").textContent = state.phase === "turnSelection"
    ? canChoose
      ? "Choose a glowing neighboring territory to challenge."
      : `${active?.name || "Your rival"} is choosing a challenge.`
    : state.phase === "duel"
      ? "The duel is live. A correct answer passes the next question."
      : state.phase === "finished"
        ? "Every territory now belongs to the winner."
        : "The question bank needs more questions to continue this match."

  $("#player-list").innerHTML = state.players.map((player) => {
    const color = colors.get(player.id) || "#3B82F6"
    return `<span class="player-chip ${player.id === state.activePlayerId ? "active" : ""}" style="--owner-color:${color}">
      <i></i>${escapeHtml(player.name)} · ${player.territories}
    </span>`
  }).join("")
  renderDuel(state, playersById)
}

function renderDuel(state, playersById) {
  const content = $("#duel-content")
  const kicker = $("#duel-kicker")
  const title = $("#duel-title")
  if (state.phase === "finished") {
    const winner = playersById.get(state.winnerId)
    kicker.textContent = "MATCH COMPLETE"
    title.textContent = "The floor is claimed."
    content.innerHTML = `<div class="winner-card"><div class="winner-crown">♛</div><h3>${escapeHtml(winner?.name || "Winner")}</h3><p>Dominion claimed · ${winner?.territories || 0} territories</p></div>
      <button class="primary-button" id="new-match" type="button" style="width:100%;margin-top:12px">Play another match ↗</button>`
    $("#new-match").addEventListener("click", leaveRoom)
    return
  }
  if (state.phase === "questionBankExhausted") {
    kicker.textContent = "MATCH PAUSED"
    title.textContent = "Question bank exhausted."
    content.innerHTML = `<div class="answer-wait">There are no unused questions left in ${escapeHtml(state.exhaustedCategory || "this category")}. The match has paused rather than repeating a question or choosing a winner unfairly.</div>`
    return
  }
  if (state.phase !== "duel" || !state.duel) {
    kicker.textContent = "NEXT MOVE"
    title.textContent = "Choose a rival."
    const active = playersById.get(state.activePlayerId)
    content.innerHTML = `<div class="answer-wait">${canControl(state, state.activePlayerId) ? "Tap one of the glowing neighboring territories to start your duel." : `${escapeHtml(active?.name || "A rival")} is choosing a territory.`}</div>`
    return
  }

  const duel = state.duel
  const responder = playersById.get(duel.turnPlayerId)
  const challenger = playersById.get(duel.challengerId)
  const defender = playersById.get(duel.defenderId)
  const playerCanAnswer = canControl(state, duel.turnPlayerId)
  kicker.textContent = `${escapeHtml(duel.category)} · QUESTION ${duel.turnNumber}`
  title.textContent = `${challenger?.name || "Player"} vs ${defender?.name || "Player"}`
  const questionMarkup = `<p class="question-category">${escapeHtml(duel.category)}</p>
    <p class="question-prompt">${escapeHtml(duel.question.prompt)}</p>
    <div class="question-turn"><span>${playerCanAnswer ? "Your turn to answer" : `${escapeHtml(responder?.name || "Rival")} is answering`}</span><b id="timer-label">10s</b></div>
    <div class="timer-track"><div id="timer-fill" class="timer-fill"></div></div>`
  if (!playerCanAnswer) {
    content.innerHTML = `${questionMarkup}<div class="answer-wait">Waiting for ${escapeHtml(responder?.name || "the current player")} to answer.</div>`
  } else {
    content.innerHTML = `${questionMarkup}<form id="answer-form" class="answer-form">
      <input id="answer-input" class="answer-input" maxlength="200" autocomplete="off" placeholder="Type your answer…" required aria-label="Your answer">
      <button class="primary-button answer-submit" type="submit" aria-label="Submit answer">↗</button>
    </form>`
    $("#answer-form").addEventListener("submit", (event) => {
      event.preventDefault()
      const answer = $("#answer-input").value.trim()
      if (!answer) return
      send({ type: "answer", answer })
      $("#answer-input").value = ""
      $("#answer-input").disabled = true
    })
  }
  gameTimer = setInterval(() => {
    const remaining = Math.max(0, Math.ceil((duel.deadlineAt - Date.now()) / 1000))
    const label = $("#timer-label")
    const fill = $("#timer-fill")
    if (label) label.textContent = `${remaining}s`
    if (fill) fill.style.transform = `scaleX(${Math.max(0, remaining / state.settings.timeLimitSeconds)})`
  }, 200)
}

function leaveRoom() {
  manualClose = true
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "leave" }))
    socket.close()
  } else if (socket) socket.close()
  socket = null
  currentGame = null
  roomCode = ""
  showView("setup")
  setConnection(false, "Disconnected")
}

function setupMode(mode) {
  if (mode === "online" && !config.onlineEnabled) {
    setInlineError(setupError, "Private rooms need the Our Moments account service to be configured.")
    return
  }
  activeMode = mode
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    const selected = tab.dataset.mode === mode
    tab.classList.toggle("active", selected)
    tab.setAttribute("aria-selected", String(selected))
  })
  $("#local-names-field").classList.toggle("hidden", mode !== "local")
  $("#join-panel").classList.toggle("hidden", mode !== "online")
  const button = $("#create-form button[type=submit]")
  button.innerHTML = mode === "solo" ? "Build my floor <span>↗</span>" : mode === "local" ? "Start local game <span>↗</span>" : "Create private room <span>↗</span>"
}

async function openRoom() {
  const name = $("#display-name").value.trim()
  const category = $("#category-select").value
  if (!name || !category) {
    setInlineError(setupError, "Enter a name and choose a category.")
    return
  }
  let accessToken
  if (activeMode === "online") {
    try {
      accessToken = await requestParentAccessToken()
    } catch (error) {
      setInlineError(setupError, error.message)
      return
    }
  }
  manualClose = false
  ensureConnection()
  localStorage.setItem("dominion-display-name", name)
  const playerCount = Number($("#floor-size").value)
  const localPlayerNames = $("#local-player-names").value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
  const payload = {
    type: "create",
    mode: activeMode,
    name,
    category,
    playerCount,
    aiDifficulty: $("#ai-difficulty").value,
    localPlayerNames,
    accessToken,
  }
  const sendWhenReady = () => send(payload)
  if (socket.readyState === WebSocket.OPEN) sendWhenReady()
  else socket.addEventListener("open", sendWhenReady, { once: true })
  setInlineError(setupError, "")
}

async function joinRoom(event) {
  event.preventDefault()
  setInlineError(setupError, "")
  const name = $("#display-name").value.trim()
  const code = $("#room-code-input").value.trim().toUpperCase()
  const category = $("#category-select").value
  if (!name || !category) {
    setInlineError(setupError, "Enter your name and choose a category first.")
    return
  }
  if (!/^[A-F0-9]{16}$/.test(code)) {
    setInlineError(setupError, "Enter the 16-character invite code.")
    return
  }
  localStorage.setItem("dominion-display-name", name)
  let accessToken
  try {
    accessToken = await requestParentAccessToken()
  } catch (error) {
    setInlineError(setupError, error.message)
    return
  }
  ensureConnection()
  const payload = { type: "join", code, name, category, accessToken }
  if (socket.readyState === WebSocket.OPEN) send(payload)
  else socket.addEventListener("open", () => send(payload), { once: true })
}

async function copyInvite() {
  if (!roomCode) return
  const invite = new URL("/", location.origin)
  invite.searchParams.set("dominionRoom", roomCode)
  try {
    await navigator.clipboard.writeText(invite.toString())
    showToast("Invite link copied.")
  } catch {
    showToast(`Share room code: ${roomCode}`)
  }
}

async function initialize() {
  $("#display-name").value = localStorage.getItem("dominion-display-name") || ""
  try {
    const response = await fetch("/dominion/api/config", { cache: "no-store" })
    if (!response.ok) throw new Error("The Dominion configuration could not be loaded.")
    config = await response.json()
    $("#category-select").innerHTML = config.categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("")
    $("#floor-size").innerHTML = config.playerCounts.map((count) => `<option value="${count}">${count} territories</option>`).join("")
    $("#floor-size").value = "8"
    const onlineTab = document.querySelector('.mode-tab[data-mode="online"]')
    onlineTab.disabled = !config.onlineEnabled
    onlineTab.title = config.onlineEnabled ? "Private rooms for signed-in friends" : "Private rooms require Supabase configuration"
    setConnection(true, "Ready to enter arena")
  } catch (error) {
    setConnection(false, "Arena unavailable")
    setInlineError(setupError, error.message)
    return
  }

  document.querySelectorAll(".mode-tab").forEach((tab) => tab.addEventListener("click", () => setupMode(tab.dataset.mode)))
  $("#create-form").addEventListener("submit", (event) => {
    event.preventDefault()
    void openRoom()
  })
  $("#join-form").addEventListener("submit", (event) => { void joinRoom(event) })
  $("#copy-invite").addEventListener("click", copyInvite)
  $("#leave-lobby").addEventListener("click", leaveRoom)
  $("#leave-match").addEventListener("click", leaveRoom)

  const invitedRoom = new URLSearchParams(location.search).get("room")
  if (invitedRoom) {
    setupMode("online")
    $("#room-code-input").value = invitedRoom.toUpperCase()
  }
}

initialize()
