const $ = (selector) => document.querySelector(selector)
const setupView = $("#setup-view")
const lobbyView = $("#lobby-view")
const gameView = $("#game-view")
const reviewView = $("#review-view")
const toast = $("#toast")

let socket = null
let roomCode = ""
let toastTimer = null
let manualClose = false
const preloadedChallengeImages = new Map()
const reviewStorageKey = "challenge-photo-review-v1"
const customPhotosStorageKey = "challenge-custom-photo-review-v1"
let reviewCategory = ""
let reviewSearch = ""
let reviewOffset = 0
let reviewLimit = 40
let reviewItems = []
let approvedReviewIds = new Set()
let rejectedReviewIds = new Set()
let customReviewPhotos = []
let editedReviewImages = new Map()
let editedReviewAnswers = new Map()
let activeEditorItem = null
let editorTool = "mask"
let editorBaseImage = null
let editorHistory = []
let editorDrawing = false
let editorStart = null
let editorPreviewBox = null
const editedImagesStorageKey = "challenge-edited-images-v1"
const editedAnswersStorageKey = "challenge-edited-answers-v1"
const CHALLENGE_CATEGORIES_FOR_STATS = [
  "أعلام الدول", "الحيوانات", "الفواكه", "الخضروات", "ماركات السيارات", "وسائل النقل", "الرياضات",
  "أشهر المباني", "الأطعمة", "الحرف والأدوات", "الطيور", "الكائنات البحرية",
  "الملابس", "الألعاب", "الأفلام والمسلسلات", "المهن", "أسماء العطور", "ماركات عالمية",
]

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
  reviewView.classList.toggle("hidden", view !== "review")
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
  $("#lobby-team-duration").textContent = lobby.teamDurationSeconds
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
  const teamDurationSeconds = $("#team-duration").valueAsNumber
  if (!Number.isInteger(teamDurationSeconds) || teamDurationSeconds < 15 || teamDurationSeconds > 180 || teamDurationSeconds % 15 !== 0) {
    $("#setup-error").textContent = "اختر مدة من 15 إلى 180 ثانية، بزيادات 15 ثانية."
    $("#team-duration").focus()
    return
  }
  const selectedCategories = [...document.querySelectorAll(".category-option input:checked")].map((input) => input.value)
  if (!selectedCategories.length) { $("#setup-error").textContent = "اختر تصنيفًا واحدًا على الأقل."; return }
  const approvedImageIds = [...approvedReviewIds]
  const editedImageOverrides = [...editedReviewImages.entries()].map(([id, image]) => ({ id, image }))
  const editedAnswerOverrides = [...editedReviewAnswers.entries()].map(([id, answer]) => ({ id, answer }))
  if (window.parent === window) {
    ensureConnection()
    const sendPreview = () => send({
      type: "preview",
      name: hostName,
      categories: selectedCategories,
      teamDurationSeconds,
      approvedImageIds,
      editedImageOverrides,
      editedAnswerOverrides,
      reviewMode: approvedReviewIds.size > 0 || rejectedReviewIds.size > 0 ? "selected" : "all",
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
    teamDurationSeconds,
    approvedImageIds,
    editedImageOverrides,
    editedAnswerOverrides,
    reviewMode: approvedReviewIds.size > 0 || rejectedReviewIds.size > 0 ? "selected" : "all",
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

function loadReviewChoices() {
  try {
    const stored = JSON.parse(localStorage.getItem(reviewStorageKey) || "null")
    if (stored && typeof stored === "object") {
      approvedReviewIds = new Set(Array.isArray(stored.approved) ? stored.approved.map(String) : [])
      rejectedReviewIds = new Set(Array.isArray(stored.rejected) ? stored.rejected.map(String) : [])
    }
  } catch {
    approvedReviewIds = new Set()
    rejectedReviewIds = new Set()
  }
  try {
    const stored = JSON.parse(localStorage.getItem(customPhotosStorageKey) || "[]")
    customReviewPhotos = Array.isArray(stored)
      ? stored.filter((item) => item && typeof item.id === "string" && typeof item.image === "string")
      : []
  } catch {
    customReviewPhotos = []
  }
}

function saveReviewChoices() {
  localStorage.setItem(reviewStorageKey, JSON.stringify({
    approved: [...approvedReviewIds],
    rejected: [...rejectedReviewIds],
  }))
  $("#review-count").textContent = `${approvedReviewIds.size} صورة مختارة`
  $("#catalog-approved").textContent = String(approvedReviewIds.size)
  $("#catalog-rejected").textContent = String(rejectedReviewIds.has("__all__") ? "الكل" : rejectedReviewIds.size)
  $("#catalog-custom").textContent = String(customReviewPhotos.length)
}

function loadEditedReviewImages() {
  try {
    const stored = JSON.parse(localStorage.getItem(editedImagesStorageKey) || "{}")
    editedReviewImages = new Map(Object.entries(stored).filter(([, value]) => typeof value === "string"))
  } catch {
    editedReviewImages = new Map()
  }
}

function saveEditedReviewImages() {
  localStorage.setItem(editedImagesStorageKey, JSON.stringify(Object.fromEntries(editedReviewImages)))
}

function loadEditedReviewAnswers() {
  try {
    const stored = JSON.parse(localStorage.getItem(editedAnswersStorageKey) || "{}")
    editedReviewAnswers = new Map(
      Object.entries(stored).filter(([, answer]) => typeof answer === "string" && answer.trim() && answer.length <= 80),
    )
  } catch {
    editedReviewAnswers = new Map()
  }
}

function saveEditedReviewAnswers() {
  localStorage.setItem(editedAnswersStorageKey, JSON.stringify(Object.fromEntries(editedReviewAnswers)))
}

function restoreEditorSnapshot() {
  const canvas = $("#image-editor-canvas")
  if (!canvas || !editorBaseImage) return
  const context = canvas.getContext("2d")
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.drawImage(editorBaseImage, 0, 0, canvas.width, canvas.height)
}

function pushEditorSnapshot() {
  const canvas = $("#image-editor-canvas")
  if (!canvas) return
  try {
    editorHistory.push(canvas.toDataURL("image/png"))
    if (editorHistory.length > 20) editorHistory.shift()
  } catch {
    showToast("تعذّر حفظ خطوة التراجع لهذه الصورة.")
  }
}

async function openImageEditor(item) {
  activeEditorItem = item
  editorTool = "mask"
  editorHistory = []
  document.querySelectorAll(".editor-tool").forEach((button) => {
    button.classList.toggle("active", button.dataset.editorTool === "mask")
  })
  $("#image-editor-title").textContent = `تعديل ${item.answer}`
  const editorModal = $("#image-editor-modal")
  if (editorModal.parentElement !== document.body) document.body.appendChild(editorModal)
  editorModal.classList.remove("hidden")
  document.body.classList.add("editor-open")
  requestAnimationFrame(() => {
    editorModal.scrollTop = 0
    window.scrollTo({ top: 0, behavior: "instant" })
    $("#image-editor-card")?.scrollTo?.(0, 0)
  })

  const canvas = $("#image-editor-canvas")
  const context = canvas.getContext("2d")
  const source = editedReviewImages.get(item.id) || item.image
  const imageUrl = /^https?:/.test(source) && !editedReviewImages.has(item.id)
    ? `/dominion/api/edit-image?id=${encodeURIComponent(item.id)}`
    : source

  await new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("تعذّر تحميل الصورة للتعديل."))
    image.src = imageUrl
  }).then((image) => {
    const maxWidth = Math.min(920, window.innerWidth - 80)
    const maxHeight = Math.min(620, window.innerHeight - 220)
    const scale = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight, 1)
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    editorBaseImage = image
    restoreEditorSnapshot()
  }).catch((error) => showToast(error.message))
}

function closeImageEditor() {
  $("#image-editor-modal").classList.add("hidden")
  document.body.classList.remove("editor-open")
  activeEditorItem = null
  editorPreviewBox = null
  editorBaseImage = null
}

function getEditorPoint(event) {
  const canvas = $("#image-editor-canvas")
  const rect = canvas.getBoundingClientRect()
  const clientX = event.touches?.[0]?.clientX ?? event.clientX
  const clientY = event.touches?.[0]?.clientY ?? event.clientY
  return {
    x: Math.max(0, Math.min(canvas.width, (clientX - rect.left) * canvas.width / rect.width)),
    y: Math.max(0, Math.min(canvas.height, (clientY - rect.top) * canvas.height / rect.height)),
  }
}

async function loadReviewPage() {
  const params = new URLSearchParams({
    category: reviewCategory,
    search: reviewSearch,
    offset: String(reviewOffset),
    limit: String(reviewLimit),
  })
  try {
    const response = await fetch(`/dominion/api/catalog?${params}`, { cache: "no-store" })
    if (!response.ok) throw new Error("تعذّر تحميل مراجعة الصور.")
    const data = await response.json()
    $("#catalog-total").textContent = String(data.verifiedApprovedConcepts ?? data.totalCatalog ?? data.total ?? "—")
    const targetLabel = $("#catalog-target")
    if (targetLabel) targetLabel.textContent = String(data.targetConcepts || 5000)
    const remainingLabel = $("#catalog-remaining")
    if (remainingLabel) remainingLabel.textContent = String(data.remainingConceptsTo5000 ?? 0)
    const pendingFlagsLabel = $("#catalog-pending-flags")
    if (pendingFlagsLabel) pendingFlagsLabel.textContent = String(data.pendingFlagCandidates ?? 0)
    const categoryGrid = $("#category-stats")
    if (categoryGrid) {
      categoryGrid.innerHTML = CHALLENGE_CATEGORIES_FOR_STATS.map((category) => {
        const count = data.categoryCounts?.[category] || 0
        return `<article class="category-stat"><span>${escapeHtml(category)}</span><strong>${count}</strong></article>`
      }).join("")
    }
    const remoteItems = (Array.isArray(data.items) ? data.items : [])
      .filter((item) => !rejectedReviewIds.has(item.id))
      .map((item) => ({
        ...item,
        originalAnswer: item.answer,
        answer: editedReviewAnswers.get(item.id) || item.answer,
      }))
    const customItems = customReviewPhotos
      .filter((item) => !reviewCategory || item.category === reviewCategory)
      .filter((item) => !reviewSearch || item.answer.toLowerCase().includes(reviewSearch.toLowerCase()))
      .filter((item) => !rejectedReviewIds.has(item.id))
      .map((item) => ({
        ...item,
        custom: true,
        originalAnswer: item.answer,
        answer: editedReviewAnswers.get(item.id) || item.answer,
      }))
    reviewItems = [...customItems, ...remoteItems]
    const grid = $("#review-grid")
    grid.innerHTML = reviewItems.map((item) => {
      const selected = approvedReviewIds.has(item.id)
      const rejected = rejectedReviewIds.has(item.id)
      return `<article class="review-card ${selected ? "selected" : ""} ${rejected ? "rejected" : ""}" data-id="${escapeHtml(item.id)}">
        <img src="${escapeHtml(editedReviewImages.get(item.id) || item.image)}" data-fallback="${escapeHtml(item.originalUrl || "")}" alt="${escapeHtml(item.answer)}" loading="lazy">
        <div class="review-card-meta">
          <strong class="review-answer">${escapeHtml(item.answer)}</strong>
          <small>${escapeHtml(item.category)}</small>
          ${item.pendingFlagCandidate ? `<small class="pending-license">مرشح علم — الترخيص يحتاج تحققًا</small>` : ""}
          <div class="review-card-actions">
            <button type="button" class="review-approve" data-action="approve">اعتماد</button>
            <button type="button" class="review-reject" data-action="reject">رفض</button>
            <button type="button" class="review-edit" data-action="edit">تعديل</button>
          </div>
          <button type="button" class="review-rename" data-action="rename">تغيير الاسم</button>
          <form class="review-answer-form hidden">
            <label>اسم الصورة
              <input type="text" name="answer" maxlength="80" value="${escapeHtml(item.answer)}" required>
            </label>
            <div class="review-answer-form-actions">
              <button type="submit" class="secondary-button">حفظ الاسم</button>
              <button type="button" class="ghost-button" data-action="cancel-rename">إلغاء</button>
            </div>
            <small class="review-answer-error" role="alert"></small>
          </form>
        </div>
      </article>`
    }).join("")
    grid.querySelectorAll(".review-card img").forEach((image) => {
      image.addEventListener("error", () => {
        const fallback = image.dataset.fallback
        if (fallback && image.src !== fallback) {
          image.src = fallback
          return
        }
        image.closest(".review-card")?.classList.add("rejected")
      })
    })
    grid.querySelectorAll(".review-card").forEach((card) => {
      const id = card.dataset.id
      const item = reviewItems.find((entry) => entry.id === id)
      const answerForm = card.querySelector(".review-answer-form")
      const answerInput = answerForm.querySelector('input[name="answer"]')
      answerForm.addEventListener("submit", (event) => {
        event.preventDefault()
        const answer = answerInput.value.trim()
        const error = answerForm.querySelector(".review-answer-error")
        if (!answer) {
          error.textContent = "أدخل اسمًا للصورة."
          answerInput.focus()
          return
        }
        const previousAnswer = editedReviewAnswers.get(id)
        if (answer === item.originalAnswer) editedReviewAnswers.delete(id)
        else editedReviewAnswers.set(id, answer)
        try {
          saveEditedReviewAnswers()
        } catch {
          if (previousAnswer === undefined) editedReviewAnswers.delete(id)
          else editedReviewAnswers.set(id, previousAnswer)
          error.textContent = "تعذّر حفظ الاسم في المتصفح."
          return
        }
        item.answer = answer
        card.querySelector(".review-answer").textContent = answer
        card.querySelector("img").alt = answer
        answerForm.classList.add("hidden")
        showToast("تم حفظ اسم الصورة.")
      })
      card.querySelectorAll("button").forEach((button) => {
        button.addEventListener("click", () => {
          if (!button.dataset.action) return
          if (button.dataset.action === "rename") {
            answerForm.classList.remove("hidden")
            answerForm.querySelector(".review-answer-error").textContent = ""
            answerInput.value = item.answer
            answerInput.focus()
            answerInput.select()
            return
          }
          if (button.dataset.action === "cancel-rename") {
            answerForm.classList.add("hidden")
            return
          }
          if (button.dataset.action === "edit") {
            if (item) void openImageEditor(item)
            return
          }
          if (button.dataset.action === "approve") {
            approvedReviewIds.add(id)
            rejectedReviewIds.delete(id)
            card.classList.remove("rejected")
            card.classList.add("selected")
          } else {
            rejectedReviewIds.add(id)
            approvedReviewIds.delete(id)
            card.classList.add("removing")
            setTimeout(() => card.remove(), 180)
          }
          saveReviewChoices()
          card.classList.toggle("selected", approvedReviewIds.has(id))
          card.classList.toggle("rejected", rejectedReviewIds.has(id))
        })
      })
    })
    const page = Math.floor(reviewOffset / reviewLimit) + 1
    $("#review-page-label").textContent = `صفحة ${page}`
    $("#review-prev").disabled = reviewOffset <= 0
    $("#review-next").disabled = reviewOffset + reviewLimit >= Number(data.total || 0)
  } catch (error) {
    showToast(error instanceof Error ? error.message : "تعذّر تحميل الصور.")
  }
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
  loadEditedReviewImages()
  loadEditedReviewAnswers()
  const categories = [
    "أعلام الدول", "الحيوانات", "الفواكه", "الخضروات", "ماركات السيارات", "وسائل النقل", "الرياضات",
    "أشهر المباني", "الأطعمة", "الحرف والأدوات", "الطيور",
    "الكائنات البحرية", "الملابس", "الألعاب", "الأفلام والمسلسلات", "المهن", "أسماء العطور", "ماركات عالمية",
  ]
  $("#category-options").innerHTML = categories.map((category, index) => {
    return `<label class="category-option"><input type="checkbox" value="${escapeHtml(category)}" ${index < 2 ? "checked" : ""}><span>${escapeHtml(category)}</span></label>`
  }).join("")
  loadReviewChoices()
  $("#review-count").textContent = `${approvedReviewIds.size} صورة مختارة`
  $("#review-category").innerHTML = `<option value="">كل التصنيفات</option>${categories.map((category) =>
    `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`,
  ).join("")}`
  $("#open-photo-review").addEventListener("click", () => {
    showView("review")
    reviewOffset = 0
    void loadReviewPage()
  })
  $("#close-photo-review").addEventListener("click", () => showView("setup"))
  $("#review-category").addEventListener("change", () => {
    reviewCategory = $("#review-category").value
    reviewOffset = 0
    void loadReviewPage()
  })
  let reviewSearchTimer = null
  $("#review-search").addEventListener("input", () => {
    clearTimeout(reviewSearchTimer)
    reviewSearchTimer = setTimeout(() => {
      reviewSearch = $("#review-search").value.trim()
      reviewOffset = 0
      void loadReviewPage()
    }, 300)
  })
  $("#review-prev").addEventListener("click", () => {
    reviewOffset = Math.max(0, reviewOffset - reviewLimit)
    void loadReviewPage()
  })
  $("#review-next").addEventListener("click", () => {
    reviewOffset += reviewLimit
    void loadReviewPage()
  })
  $("#approve-page").addEventListener("click", () => {
    reviewItems.forEach((item) => {
      approvedReviewIds.add(item.id)
      rejectedReviewIds.delete(item.id)
    })
    saveReviewChoices()
    void loadReviewPage()
  })
  $("#reject-page").addEventListener("click", () => {
    reviewItems.forEach((item) => {
      rejectedReviewIds.add(item.id)
      approvedReviewIds.delete(item.id)
    })
    saveReviewChoices()
    void loadReviewPage()
  })
  $("#approve-all-review").addEventListener("click", () => {
    void (async () => {
      let offset = 0
      let total = Infinity
      while (offset < total) {
        const response = await fetch(`/dominion/api/catalog?limit=1000&offset=${offset}`, { cache: "no-store" })
        const data = await response.json()
        total = Number(data.total || 0)
        ;(data.items || []).forEach((item) => {
          approvedReviewIds.add(item.id)
          rejectedReviewIds.delete(item.id)
        })
        if (!data.items?.length) break
        offset += data.items.length
        if (offset % 1000 === 0) showToast(`تم جلب ${offset} صورة…`)
      }
      saveReviewChoices()
      void loadReviewPage()
    })()
  })
  $("#reject-all-review").addEventListener("click", () => {
    approvedReviewIds.clear()
    rejectedReviewIds.clear()
    rejectedReviewIds.add("__all__")
    saveReviewChoices()
    void loadReviewPage()
  })
  $("#custom-photo-category").innerHTML = categories.map((category) =>
    `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`,
  ).join("")
  $("#custom-photo-form").addEventListener("submit", async (event) => {
    event.preventDefault()
    const file = $("#custom-photo-file").files?.[0]
    const answer = $("#custom-photo-answer").value.trim()
    const category = $("#custom-photo-category").value
    if (!file || !answer || !category) {
      showToast("اختر صورة وأدخل الإجابة والتصنيف.")
      return
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      showToast("الصورة يجب أن تكون JPEG أو PNG أو WebP وأقل من 10 ميغابايت.")
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const id = `custom-${crypto.randomUUID()}`
      const item = {
        id,
        answer,
        category,
        image: String(reader.result),
        originalUrl: "",
        sourceUrl: "",
        creator: "رفع شخصي",
        license: "خاص",
        licenseUrl: "",
        attribution: "",
        custom: true,
      }
      customReviewPhotos.unshift(item)
      try {
        localStorage.setItem(customPhotosStorageKey, JSON.stringify(customReviewPhotos))
        $("#custom-photo-form").reset()
        showToast("أُضيفت الصورة للمراجعة.")
        void loadReviewPage()
      } catch {
        customReviewPhotos.shift()
        showToast("الصورة كبيرة جدًا للتخزين المحلي.")
      }
    }
    reader.readAsDataURL(file)
  })

  $("#create-form").addEventListener("submit", createRoom)
  $("#team-duration").addEventListener("input", () => {
    const duration = $("#team-duration").valueAsNumber
    if (Number.isInteger(duration) && duration >= 15 && duration <= 180 && duration % 15 === 0) {
      $("#team-duration-summary").textContent = `${duration} ثانية لكل فريق`
    }
  })
  $("#close-image-editor").addEventListener("click", closeImageEditor)
  document.querySelectorAll(".editor-tool").forEach((button) => {
    button.addEventListener("click", () => {
      editorTool = button.dataset.editorTool
      document.querySelectorAll(".editor-tool").forEach((tool) => tool.classList.toggle("active", tool === button))
    })
  })
  const editorCanvas = $("#image-editor-canvas")
  editorCanvas.addEventListener("pointerdown", (event) => {
    if (!editorBaseImage) return
    pushEditorSnapshot()
    editorDrawing = true
    editorStart = getEditorPoint(event)
    editorCanvas.setPointerCapture?.(event.pointerId)
  })
  editorCanvas.addEventListener("pointermove", (event) => {
    if (!editorDrawing) return
    const point = getEditorPoint(event)
    editorPreviewBox = {
      x: Math.min(editorStart.x, point.x),
      y: Math.min(editorStart.y, point.y),
      width: Math.abs(point.x - editorStart.x),
      height: Math.abs(point.y - editorStart.y),
    }
    restoreEditorSnapshot()
    const context = editorCanvas.getContext("2d")
    context.save()
    context.strokeStyle = "#FF6A00"
    context.lineWidth = 3
    context.setLineDash([10, 7])
    if (editorTool === "circle-mask") {
      context.beginPath()
      context.ellipse(
        editorPreviewBox.x + editorPreviewBox.width / 2,
        editorPreviewBox.y + editorPreviewBox.height / 2,
        editorPreviewBox.width / 2,
        editorPreviewBox.height / 2,
        0,
        0,
        Math.PI * 2,
      )
      context.stroke()
    } else {
      context.strokeRect(editorPreviewBox.x, editorPreviewBox.y, editorPreviewBox.width, editorPreviewBox.height)
    }
    context.restore()
  })
  editorCanvas.addEventListener("pointerup", (event) => {
    if (!editorDrawing) return
    editorDrawing = false
    const point = getEditorPoint(event)
    const box = editorPreviewBox || {
      x: Math.min(editorStart.x, point.x),
      y: Math.min(editorStart.y, point.y),
      width: Math.abs(point.x - editorStart.x),
      height: Math.abs(point.y - editorStart.y),
    }
    if (box.width < 8 || box.height < 8) {
      editorPreviewBox = null
      restoreEditorSnapshot()
      return
    }
    if (editorTool === "mask") {
      const context = editorCanvas.getContext("2d")
      context.fillStyle = $("#editor-mask-color").value
      context.fillRect(box.x, box.y, box.width, box.height)
    } else if (editorTool === "circle-mask") {
      const context = editorCanvas.getContext("2d")
      context.save()
      context.fillStyle = $("#editor-mask-color").value
      context.beginPath()
      context.ellipse(
        box.x + box.width / 2,
        box.y + box.height / 2,
        box.width / 2,
        box.height / 2,
        0,
        0,
        Math.PI * 2,
      )
      context.fill()
      context.restore()
    } else if (editorTool === "crop") {
      const cropped = document.createElement("canvas")
      cropped.width = Math.max(1, Math.round(box.width))
      cropped.height = Math.max(1, Math.round(box.height))
      cropped.getContext("2d").drawImage(editorCanvas, box.x, box.y, box.width, box.height, 0, 0, cropped.width, cropped.height)
      editorCanvas.width = cropped.width
      editorCanvas.height = cropped.height
      editorCanvas.getContext("2d").drawImage(cropped, 0, 0)
    }
    editorPreviewBox = null
  })
  $("#editor-undo").addEventListener("click", () => {
    const snapshot = editorHistory.pop()
    if (!snapshot) return
    const image = new Image()
    image.onload = () => {
      const canvas = $("#image-editor-canvas")
      const context = canvas.getContext("2d")
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
    }
    image.src = snapshot
  })
  $("#editor-reset").addEventListener("click", () => {
    pushEditorSnapshot()
    restoreEditorSnapshot()
  })
  $("#save-image-edit").addEventListener("click", () => {
    if (!activeEditorItem) return
    const canvas = $("#image-editor-canvas")
    const dataUrl = canvas.toDataURL("image/png")
    if (dataUrl.length > 5 * 1024 * 1024) {
      showToast("الصورة المعدلة كبيرة جدًا. قصرها أو قلل مساحتها.")
      return
    }
    editedReviewImages.set(activeEditorItem.id, dataUrl)
    try {
      saveEditedReviewImages()
      closeImageEditor()
      void loadReviewPage()
      showToast("حُفظ تعديل الصورة.")
    } catch {
      showToast("تعذّر حفظ التعديل في المتصفح.")
    }
  })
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
