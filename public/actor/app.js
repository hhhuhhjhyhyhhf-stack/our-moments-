const $ = (selector) => document.querySelector(selector)
const setupView = $("#setup-view")
const lobbyView = $("#lobby-view")
const gameView = $("#game-view")
const toast = $("#toast")
let socket = null
let currentState = null
let connectionPromise = null
let manualClose = false
let toastTimer = null

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]))

function showView(view) {
  setupView.classList.toggle("hidden", view !== "setup")
  lobbyView.classList.toggle("hidden", view !== "lobby")
  gameView.classList.toggle("hidden", view !== "game")
}

function showToast(message) {
  toast.textContent = message
  toast.classList.add("visible")
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3200)
}

function setError(message) {
  const target = currentState?.type === "lobby"
    ? $("#lobby-error")
    : currentState?.type === "state"
      ? $("#game-error")
      : $("#setup-error")
  target.textContent = message || ""
  if (message) showToast(message)
}

function send(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    setError("الاتصال غير جاهز. حاول مرة أخرى.")
    return
  }
  socket.send(JSON.stringify(payload))
}

function requestParentAccessToken() {
  if (window.parent === window) {
    return Promise.reject(new Error("افتح اللعبة من حسابك في Our Moments للانضمام إلى غرفة خاصة."))
  }
  return new Promise((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const timeout = setTimeout(() => {
      window.removeEventListener("message", receiveResponse)
      reject(new Error("تعذّر التحقق من جلستك. أعد فتح اللعبة من Our Moments."))
    }, 8000)
    function receiveResponse(event) {
      if (event.origin !== location.origin || event.source !== window.parent) return
      if (!event.data || typeof event.data !== "object" || event.data.type !== "actor:auth-response" || event.data.requestId !== requestId) return
      clearTimeout(timeout)
      window.removeEventListener("message", receiveResponse)
      if (typeof event.data.accessToken === "string") resolve(event.data.accessToken)
      else reject(new Error(typeof event.data.error === "string" ? event.data.error : "سجّل الدخول إلى Our Moments للعب."))
    }
    window.addEventListener("message", receiveResponse)
    window.parent.postMessage({ type: "actor:auth-request", requestId }, location.origin)
  })
}

function ensureConnection() {
  if (socket?.readyState === WebSocket.OPEN) return Promise.resolve()
  if (connectionPromise) return connectionPromise
  manualClose = false
  const protocol = location.protocol === "https:" ? "wss:" : "ws:"
  const connection = new WebSocket(`${protocol}//${location.host}/actor/ws`)
  socket = connection
  $("#connection-dot").parentElement.classList.remove("connected")
  $("#connection-label").textContent = "جارٍ الاتصال بالغرفة…"
  connectionPromise = new Promise((resolve, reject) => {
    connection.addEventListener("open", () => {
      if (socket !== connection) return
      $("#connection-dot").parentElement.classList.add("connected")
      $("#connection-label").textContent = "متصل"
      connectionPromise = null
      resolve()
    }, { once: true })
    connection.addEventListener("error", () => {
      if (socket !== connection) return
      connectionPromise = null
      reject(new Error("تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مجددًا."))
    }, { once: true })
    connection.addEventListener("message", (event) => {
      if (socket !== connection) return
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        setError("وصل رد غير صالح من الخادم.")
        return
      }
      if (message.type === "error") setError(message.message)
      else if (message.type === "lobby") renderLobby(message)
      else if (message.type === "state") renderGame(message)
    })
    connection.addEventListener("close", () => {
      if (socket !== connection) return
      socket = null
      connectionPromise = null
      $("#connection-dot").parentElement.classList.remove("connected")
      $("#connection-label").textContent = "انقطع الاتصال"
      if (!manualClose && currentState) setError("انقطع اتصال اللعبة. أعد فتحها للانضمام من جديد.")
    })
  })
  return connectionPromise
}

function renderLobby(state) {
  currentState = state
  showView("lobby")
  $("#room-code").textContent = state.code
  $("#lobby-count").textContent = `${state.members.length} / ${state.maxPlayers} لاعبًا`
  $("#lobby-players").innerHTML = state.members.map((member) => `
    <div class="lobby-player">
      <span class="player-avatar">${escapeHtml([...member.name][0]?.toUpperCase() || "؟")}</span>
      <span>${escapeHtml(member.name)}</span>
      ${member.isHost ? '<span class="host-tag">المضيف</span>' : ""}
    </div>`).join("")
  const startButton = $("#start-game")
  startButton.classList.toggle("hidden", state.myId !== state.hostId)
  startButton.disabled = state.members.length < 3
  startButton.textContent = state.members.length < 3
    ? `بانتظار ${3 - state.members.length} لاعبين على الأقل`
    : "ابدأوا اللعبة ↗"
  $("#lobby-error").textContent = ""
}

function renderGame(state) {
  currentState = state
  showView("game")
  $("#round-label").textContent = `المحاولة ${state.round} من ${state.maxRounds}`
  $("#game-title").textContent = state.phase === "finished" ? "انتهى التصويت." : "هل عرفتم الممثل؟"
  const roleChip = $("#role-chip")
  roleChip.textContent = state.role === "actor" ? "دورك سرّي · أنت الممثل" : "دورك سرّي · لاعب"
  roleChip.classList.toggle("actor", state.role === "actor")
  const taskContent = $("#task-content")
  const voteContent = $("#vote-content")
  const resultContent = $("#result-content")
  const beginVote = $("#begin-vote")
  const taskHint = $("#task-hint")
  taskContent.classList.toggle("hidden", state.phase !== "task")
  voteContent.classList.toggle("hidden", state.phase !== "voting")
  resultContent.classList.toggle("hidden", state.phase !== "roundResult" && state.phase !== "finished")
  beginVote.classList.toggle("hidden", state.phase !== "task")
  $("#game-error").textContent = ""

  if (state.phase === "task") {
    taskContent.innerHTML = state.role === "actor"
      ? "<h2>أنت الممثل!</h2><p>لم تصلك المهمة. راقب أصدقاءك، سايرهم بهدوء، ولا تكشف دورك.</p>"
      : `<h2>مهمتكم</h2><p>نفّذ المهمة مع أصدقائك من دون كشفها للآخرين.</p><p class="task-prompt">${escapeHtml(state.task)}</p>`
    taskHint.textContent = "كل لاعب يرى هذه الشاشة على هاتفه فقط. خذوا وقتكم قبل التصويت."
    beginVote.textContent = "انتهت المهمة · ابدأوا التصويت ↗"
  } else {
    taskContent.innerHTML = ""
    taskHint.textContent = ""
  }

  if (state.phase === "voting") {
    voteContent.innerHTML = `<h2>من تشكّون به؟</h2><p>${state.hasVoted
      ? `تم تسجيل صوتك سرًا. بانتظار بقية اللاعبين (${state.votesReceived} من ${state.players.length}).`
      : `اختاروا شخصًا واحدًا سرًا. يحتاج الحسم ${state.majorityNeeded} أصوات؛ وصلت ${state.votesReceived} من ${state.players.length}.`}</p>
      <div class="vote-list">${state.players.map((player) => `<button class="vote-player" type="button" data-player-id="${escapeHtml(player.id)}" ${state.hasVoted ? "disabled" : ""}>
        <span class="player-avatar">${escapeHtml([...player.name][0]?.toUpperCase() || "؟")}</span>
        <span>${escapeHtml(player.name)}</span><span class="vote-label">${state.hasVoted ? "" : "صوّت له"}</span>
      </button>`).join("")}</div>`
    voteContent.querySelectorAll("[data-player-id]").forEach((button) => {
      button.addEventListener("click", () => send({ type: "vote", targetId: button.dataset.playerId }))
    })
  }

  if (state.phase === "roundResult") {
    resultContent.innerHTML = `<span class="result-mark">↻</span><h2>لا توجد أغلبية بعد.</h2><p>تبدأ مهمة جديدة بعد لحظات. تبقّت ${state.maxRounds - state.round} محاولات.</p>`
  } else if (state.phase === "finished") {
    const text = state.winner === "players"
      ? `<h2>كشفتم الممثل!</h2><p>صوّتتم للممثل <b>${escapeHtml(state.actorName)}</b> وفاز الفريق.</p>`
      : state.result.kind === "innocent-accused"
        ? `<h2>نجا الممثل!</h2><p>اتهمتم ${escapeHtml(state.result.targetName)} ظلمًا، فاز الممثل <b>${escapeHtml(state.actorName)}</b>.</p>`
        : `<h2>نجا الممثل حتى النهاية!</h2><p>لم يحصل أحد على أغلبية خلال ${state.maxRounds} محاولات. كان الممثل <b>${escapeHtml(state.actorName)}</b>.</p>`
    resultContent.innerHTML = `<span class="result-mark">${state.winner === "players" ? "✓" : "؟"}</span>${text}
      <button id="rematch" class="primary-button" type="button" ${state.rematchRequested ? "disabled" : ""}>${state.rematchRequested
        ? `انتظار موافقة البقية · ${state.rematchAccepted} من ${state.rematchNeeded}`
        : "العبوا مرة أخرى ↗"}</button>
      <button id="leave-finished" class="secondary-button" type="button">العودة إلى الردهة</button>`
    $("#rematch")?.addEventListener("click", () => send({ type: "rematch" }))
    $("#leave-finished").addEventListener("click", leaveRoom)
  }
}

async function submitRoomAction(type, values) {
  $("#setup-error").textContent = ""
  try {
    const accessToken = await requestParentAccessToken()
    await ensureConnection()
    send({ type, ...values, accessToken })
  } catch (error) {
    setError(error instanceof Error ? error.message : "تعذّر دخول الغرفة.")
  }
}

async function loadConfig() {
  try {
    const response = await fetch("/actor/api/config", { cache: "no-store" })
    if (!response.ok) throw new Error("تعذّر تحميل إعدادات اللعبة.")
    const config = await response.json()
    if (!config.onlineEnabled) {
      $("#setup-error").textContent = "اللعب الجماعي غير متاح حاليًا. تحقق من إعدادات الخادم."
      document.querySelectorAll("#create-form button,#join-form button").forEach((button) => { button.disabled = true })
    }
  } catch (error) {
    $("#setup-error").textContent = error instanceof Error ? error.message : "تعذّر الاتصال بالخادم."
    document.querySelectorAll("#create-form button,#join-form button").forEach((button) => { button.disabled = true })
  }
}

function leaveRoom() {
  if (!socket) {
    currentState = null
    showView("setup")
    return
  }
  manualClose = true
  if (socket.readyState === WebSocket.OPEN) send({ type: "leave" })
  socket.close()
  socket = null
  currentState = null
  showView("setup")
}

$("#create-form").addEventListener("submit", (event) => {
  event.preventDefault()
  const name = $("#display-name").value.trim()
  if (name) void submitRoomAction("create", { name })
})

$("#join-form").addEventListener("submit", (event) => {
  event.preventDefault()
  const name = $("#display-name").value.trim()
  const code = $("#room-code-input").value.trim().toUpperCase()
  if (!name) {
    setError("اكتب اسمك أولاً.")
    $("#display-name").focus()
    return
  }
  void submitRoomAction("join", { code, name })
})

$("#start-game").addEventListener("click", () => send({ type: "start" }))
$("#begin-vote").addEventListener("click", () => send({ type: "begin-vote" }))
$("#leave-lobby").addEventListener("click", leaveRoom)
$("#leave-game").addEventListener("click", leaveRoom)
$("#copy-invite").addEventListener("click", async () => {
  const inviteUrl = new URL("/", location.origin)
  inviteUrl.searchParams.set("actorRoom", currentState.code)
  try {
    await navigator.clipboard.writeText(inviteUrl.toString())
    showToast("نُسخ رابط الدعوة. أرسله إلى أصدقائك.")
  } catch {
    showToast(`رمز الغرفة: ${currentState.code}`)
  }
})

const inviteCode = new URLSearchParams(location.search).get("room")
if (inviteCode && /^[A-F0-9]{16}$/i.test(inviteCode)) {
  $("#room-code-input").value = inviteCode.toUpperCase()
}
void loadConfig()
