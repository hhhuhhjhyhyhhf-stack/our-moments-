const $ = (selector) => document.querySelector(selector)
const setupView = $("#setup-view")
const lobbyView = $("#lobby-view")
const gameView = $("#game-view")
const toast = $("#toast")

let socket = null
let roomCode = ""
let toastTimer = null
let manualClose = false
const preloadedChallengeImages = new Map()

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]))

function showToast(message) {
  toast.textContent = message
  toast.classList.add("visible")
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3000)
}

function showView(view) {
  setupView.classList.toggle("hidden", view !== "setup")
  lobbyView.classList.toggle("hidden", view !== "lobby")
  gameView.classList.toggle("hidden", view !== "game")
}

function setConnection(connected, label) {
  $("#connection-dot").parentElement.classList.toggle("connected", connected)
  $("#connection-label").textContent = label
}

function send(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showToast("الاتصال غير جاهز. حاول مجددًا.")
    return
  }
  socket.send(JSON.stringify(payload))
}

function requestParentAccessToken() {
  if (window.parent === window) return Promise.reject(new Error("افتح الغرفة من داخل حساب Our Moments وسجّل الدخول."))
  return new Promise((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const timeout = setTimeout(() => {
      window.removeEventListener("message", receiveResponse)
      reject(new Error("تعذّر التحقق من جلسة الحساب."))
    }, 8000)
    function receiveResponse(event) {
      if (event.origin !== location.origin || event.source !== window.parent) return
      if (!event.data || event.data.type !== "dominion:auth-response" || event.data.requestId !== requestId) return
      clearTimeout(timeout)
      window.removeEventListener("message", receiveResponse)
      if (typeof event.data.accessToken === "string") resolve(event.data.accessToken)
      else reject(new Error(event.data.error || "سجّل الدخول للمتابعة."))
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
  setConnection(false, "جار الاتصال…")
  connection.addEventListener("open", () => setConnection(true, "متصل"))
  connection.addEventListener("message", (event) => {
    let message
    try { message = JSON.parse(event.data) } catch { showToast("استجابة الغرفة غير صالحة."); return }
    if (message.type === "error") {
      $("#setup-error").textContent = message.message
      $("#lobby-error").textContent = message.message
      showToast(message.message)
    } else if (message.type === "lobby") {
      roomCode = message.code
      renderLobby(message)
    } else if (message.type === "state") {
      roomCode = message.code
      renderGame(message)
    }
  })
  connection.addEventListener("close", () => {
    socket = null
    setConnection(false, "غير متصل")
    if (!manualClose) showToast("انقطع الاتصال بالغرفة.")
  })
  connection.addEventListener("error", () => setConnection(false, "خطأ في الاتصال"))
}

function renderLobby(lobby) {
  showView("lobby")
  $("#setup-error").textContent = ""
  $("#lobby-error").textContent = ""
  $("#room-code").textContent = lobby.code
  $("#team-a-lobby-name").value = lobby.teamNames.A
  $("#team-b-lobby-name").value = lobby.teamNames.B

  const teamMembers = (team) => lobby.members
    .filter((member) => member.team === team)
    .map((member) => `<span class="${member.team === lobby.me ? "mine" : ""}">${escapeHtml(member.name)}</span>`)
    .join("")
  $("#team-a-members").innerHTML = teamMembers("A") || `<small>لا يوجد لاعبين بعد</small>`
  $("#team-b-members").innerHTML = teamMembers("B") || `<small>لا يوجد لاعبين بعد</small>`

  document.querySelectorAll(".team-choice").forEach((button) => {
    button.onclick = () => send({ type: "team", team: button.dataset.team })
  })

  const startButton = $("#start-match")
  startButton.disabled = !lobby.isHost
  startButton.textContent = lobby.isHost ? "ابدأ اللعبة" : "بانتظار المضيف"
  startButton.onclick = () => send({ type: "start" })

  const teamInputs = [$("#team-a-lobby-name"), $("#team-b-lobby-name")]
  teamInputs.forEach((input, index) => {
    const team = index === 0 ? "A" : "B"
    const ownTeam = lobby.members.some((member) => member.team === team && member.id === lobby.me)
    input.disabled = !ownTeam
    input.onchange = () => send({ type: "teamName", team, name: input.value.trim() })
  })
}

function preloadChallengeImage(url) {
  if (!url) return Promise.resolve()
  if (preloadedChallengeImages.has(url)) return Promise.resolve()
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => {
      preloadedChallengeImages.set(url, image)
      resolve()
    }
    image.onerror = resolve
    image.src = url
  })
}

function renderGame(state) {
  showView("game")
  const teamNames = state.teamNames
  $("#team-a-label").textContent = teamNames.A
  $("#team-b-label").textContent = teamNames.B
  $("#team-a-wins").textContent = state.roundWins.A
  $("#team-b-wins").textContent = state.roundWins.B
  $("#team-a-time").textContent = state.timers.A
  $("#team-b-time").textContent = state.timers.B
  $("#round-label").textContent = `الجولة ${state.round}`
  $("#active-team-label").textContent = `${teamNames[state.activeTeam]} يجيب الآن`

  document.querySelectorAll(".team-score").forEach((score) => score.classList.remove("active"))
  document.querySelector(`.team-${state.activeTeam.toLowerCase()}-score`).classList.add("active")

  $("#image-category").textContent = state.item.category
  const challengeImage = $("#challenge-image")
  challengeImage.onerror = () => {
    const fallbackUrl = challengeImage.dataset.fallbackUrl
    if (fallbackUrl && challengeImage.src !== fallbackUrl) challengeImage.src = fallbackUrl
  }
  challengeImage.dataset.fallbackUrl = state.item.fallbackImage || ""
  const imageCredit = $("#image-credit")
  const imageSource = $("#image-source")
  const imageLicense = $("#image-license")
  const credit = state.item.credit
  imageCredit.classList.toggle("hidden", !credit?.sourceUrl)
  if (credit?.sourceUrl) {
    imageSource.href = credit.sourceUrl
    imageSource.textContent = [credit.title, credit.creator].filter(Boolean).join(" · ") || "المصدر"
    imageSource.title = credit.attribution || imageSource.textContent
    imageLicense.href = credit.licenseUrl?.startsWith("https://") ? credit.licenseUrl : credit.sourceUrl
    imageLicense.textContent = credit.license || "ترخيص مفتوح"
  } else {
    imageSource.removeAttribute("href")
    imageSource.removeAttribute("title")
    imageSource.textContent = ""
    imageLicense.removeAttribute("href")
    imageLicense.textContent = ""
  }
  if (!state.item.image) {
    challengeImage.removeAttribute("src")
    challengeImage.dataset.pendingUrl = ""
  }
  void preloadChallengeImage(state.item.image).then(() => {
    if (state.item.image !== challengeImage.dataset.pendingUrl) return
    challengeImage.removeAttribute("data-pending-url")
    challengeImage.src = state.item.image
  })
  challengeImage.dataset.pendingUrl = state.item.image

  const judgePanel = $("#judge-panel")
  judgePanel.classList.toggle("hidden", !state.isHost || state.phase !== "playing")
  $("#judge-answer").textContent = state.item.answer || ""
  $("#judge-correct").onclick = () => send({ type: "correct" })
  $("#judge-skip").onclick = () => send({ type: "skip" })
  $("#judge-pause").onclick = () => send({ type: "pause" })
  $("#judge-pause").textContent = state.paused ? "استئناف العدّاد" : "إيقاف مؤقت"

  const roundPanel = $("#round-end-panel")
  roundPanel.classList.toggle("hidden", state.phase === "playing")
  $("#next-round").classList.toggle("hidden", !state.isHost || state.phase !== "roundEnd")
  $("#rematch").classList.toggle("hidden", !state.isHost || state.phase !== "matchEnd")

  if (state.phase === "roundEnd") {
    $("#round-end-kicker").textContent = "انتهت الجولة"
    $("#round-end-title").textContent = `${teamNames[state.roundWinner]} فاز بالجولة`
  } else if (state.phase === "matchEnd") {
    $("#round-end-kicker").textContent = "انتهت المباراة"
    $("#round-end-title").textContent = `${teamNames[state.matchWinner]} فاز بالمباراة`
  }
  $("#next-round").onclick = () => send({ type: "nextRound" })
  $("#rematch").onclick = () => send({ type: "rematch" })

  if (state.paused) $("#active-team-label").textContent = "العدّاد متوقف مؤقتًا"
}

async function createRoom(event) {
  event.preventDefault()
  const hostName = $("#host-name").value.trim()
  if (!hostName) { $("#setup-error").textContent = "أدخل اسم المضيف."; return }
  const selectedCategories = [...document.querySelectorAll(".category-option input:checked")].map((input) => input.value)
  if (!selectedCategories.length) { $("#setup-error").textContent = "اختر تصنيفًا واحدًا على الأقل."; return }
  if (window.parent === window) {
    ensureConnection()
    const sendPreview = () => send({
      type: "preview",
      name: hostName,
      categories: selectedCategories,
    })
    if (socket.readyState === WebSocket.OPEN) sendPreview()
    else socket.addEventListener("open", sendPreview, { once: true })
    return
  }
  let accessToken
  try { accessToken = await requestParentAccessToken() } catch (error) { $("#setup-error").textContent = error.message; return }
  ensureConnection()
  const sendCreate = () => send({
    type: "create",
    name: hostName,
    categories: selectedCategories,
    accessToken,
  })
  if (socket.readyState === WebSocket.OPEN) sendCreate()
  else socket.addEventListener("open", sendCreate, { once: true })
}

async function joinRoom(event) {
  event.preventDefault()
  const name = $("#join-name").value.trim()
  const code = $("#room-code-input").value.trim().toUpperCase()
  if (!name) { $("#setup-error").textContent = "أدخل اسمك."; return }
  if (!/^[A-HJKLMNPQRSTUVWXYZ23456789]{5}$/.test(code)) { $("#setup-error").textContent = "أدخل رمز الغرفة المؤلف من 5 أحرف وأرقام."; return }
  let accessToken
  try { accessToken = await requestParentAccessToken() } catch (error) { $("#setup-error").textContent = error.message; return }
  ensureConnection()
  const sendJoin = () => send({ type: "join", code, name, accessToken })
  if (socket.readyState === WebSocket.OPEN) sendJoin()
  else socket.addEventListener("open", sendJoin, { once: true })
}

function leaveRoom() {
  manualClose = true
  if (socket) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "leave" }))
    socket.close()
  }
  socket = null
  roomCode = ""
  showView("setup")
  setConnection(false, "غير متصل")
}

async function initialize() {
  const categories = [
    "أعلام الدول", "الحيوانات", "الفواكه والخضروات", "وسائل النقل", "الرياضات",
    "أشهر المباني", "الأطعمة", "الحرف والأدوات", "الطيور",
    "الكائنات البحرية", "الملابس", "الألعاب", "الأفلام والمسلسلات", "المهن",
  ]
  $("#category-options").innerHTML = categories.map((category, index) =>
    `<label class="category-option"><input type="checkbox" value="${escapeHtml(category)}" ${index < 2 ? "checked" : ""}><span>${escapeHtml(category)}</span></label>`,
  ).join("")

  $("#create-form").addEventListener("submit", createRoom)
  $("#join-form").addEventListener("submit", joinRoom)
  $("#leave-lobby").addEventListener("click", leaveRoom)
  $("#copy-invite").addEventListener("click", async () => {
    if (!roomCode) return
    const invite = new URL("/", location.origin)
    invite.searchParams.set("dominionRoom", roomCode)
    try { await navigator.clipboard.writeText(invite.toString()); showToast("تم نسخ رابط الدعوة.") }
    catch { showToast(`رمز الغرفة: ${roomCode}`) }
  })

  const invitedRoom = new URLSearchParams(location.search).get("room") || new URLSearchParams(location.search).get("dominionRoom")
  if (invitedRoom) {
    $("#room-code-input").value = invitedRoom.toUpperCase()
  }
  setConnection(true, "جاهز لإنشاء غرفة")
}

initialize()
