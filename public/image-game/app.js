(() => {
  const $ = (id) => document.getElementById(id)
  const setupView = $("setup-view")
  const roomView = $("room-view")
  const displayView = $("display-view")
  const toast = $("toast")
  const params = new URLSearchParams(location.search)
  const displayMode = params.get("display") === "1"
  const initialRoomCode = (params.get("room") || "").toUpperCase()
  const storageKey = "lahma-image-game-session"
  let socket = null
  let roomCode = ""
  let playerSession = null
  let currentRole = ""
  let currentLobby = null
  let currentState = null
  let serverSyncAt = Date.now()
  let timerInterval = null
  let reconnectTimer = null
  let reconnectDelay = 800
  let manualClose = false
  let soundEnabled = true
  let lightTheme = false
  let audioContext = null
  let toastTimer = null
  let lowSoundTeam = ""
  let csvRows = []
  let latestImportReport = []

  function showToast(message) {
    toast.textContent = message
    toast.classList.add("visible")
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 3600)
  }

  function applyTheme() {
    document.body.dataset.theme = lightTheme ? "light" : "dark"
    $("theme-toggle").textContent = `الوضع: ${lightTheme ? "فاتح" : "داكن"}`
    $("theme-toggle").setAttribute("aria-pressed", String(lightTheme))
  }

  function setConnection(connected, message) {
    const status = $("connection-status")
    status.classList.toggle("connected", connected)
    status.querySelector("span").textContent = message
  }

  function loadSession() {
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || "null")
      if (!parsed || typeof parsed !== "object") return null
      if (typeof parsed.role !== "string" || typeof parsed.code !== "string") return null
      return parsed
    } catch (error) {
      console.warn("تعذّر استعادة جلسة اللعبة:", error.message)
      return null
    }
  }

  function saveSession(value) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(value))
    } catch (error) {
      showToast("تعذّر حفظ جلسة إعادة الاتصال على هذا الجهاز.")
      console.warn("تعذّر حفظ جلسة اللعبة:", error.message)
    }
  }

  function clearSession() {
    try {
      localStorage.removeItem(storageKey)
    } catch (error) {
      console.warn("تعذّر حذف جلسة اللعبة:", error.message)
    }
    playerSession = null
    currentRole = ""
  }

  function requestParentAccessToken() {
    if (window.parent === window) return Promise.reject(new Error("افتح اللعبة من داخل الموقع وسجّل الدخول لإنشاء غرفة."))
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID()
      const timeout = setTimeout(() => {
        window.removeEventListener("message", receiveResponse)
        reject(new Error("تعذّر التحقق من جلسة الحساب."))
      }, 8000)
      function receiveResponse(event) {
        if (event.origin !== location.origin || event.source !== window.parent) return
        if (!event.data || event.data.type !== "image-game:auth-response" || event.data.requestId !== requestId) return
        clearTimeout(timeout)
        window.removeEventListener("message", receiveResponse)
        if (typeof event.data.accessToken === "string") resolve(event.data.accessToken)
        else reject(new Error(event.data.error || "سجّل الدخول للمتابعة."))
      }
      window.addEventListener("message", receiveResponse)
      window.parent.postMessage({ type: "image-game:auth-request", requestId }, location.origin)
    })
  }

  function send(message) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      showToast("الاتصال غير جاهز. جارٍ إعادة المحاولة.")
      return false
    }
    const actionTypes = new Set([
      "team", "teamName", "categories", "removePlayer", "draw", "start", "correct",
      "changeImage", "pause", "rematch", "close", "leave",
    ])
    socket.send(JSON.stringify(actionTypes.has(message.type)
      ? { ...message, requestId: crypto.randomUUID() }
      : message))
    return true
  }

  async function restoreConnection() {
    if (displayMode) {
      if (!initialRoomCode) {
        $("display-error").textContent = "رابط شاشة العرض لا يحتوي على رمز غرفة."
        return
      }
      send({ type: "display", code: initialRoomCode })
      return
    }
    const saved = playerSession || loadSession()
    if (!saved) return
    if (saved.role === "player") {
      playerSession = saved
      clearSession()
      currentRole = "player"
      send({
        type: "reconnectPlayer",
        code: saved.code,
        playerId: saved.playerId,
        reconnectToken: saved.reconnectToken,
      })
    } else if (saved.role === "host") {
      currentRole = "host"
      try {
        const accessToken = await requestParentAccessToken()
        send({ type: "reconnectHost", code: saved.code, accessToken })
      } catch {
        showToast("سجّل الدخول مجددًا لاستعادة تحكم المضيف.")
      }
    }
  }

  function connect() {
    if (socket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(socket.readyState)) return
    manualClose = false
    const protocol = location.protocol === "https:" ? "wss:" : "ws:"
    const connection = new WebSocket(`${protocol}//${location.host}/image-game/ws`)
    socket = connection
    setConnection(false, "جار الاتصال…")
    connection.addEventListener("open", () => {
      reconnectDelay = 800
      setConnection(true, "متصل")
      void restoreConnection()
    })
    connection.addEventListener("message", (event) => {
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        showToast("وصلت استجابة غير صالحة من الخادم.")
        return
      }
      if (message.type === "adminImported" || message.type === "error") {
        window.dispatchEvent(new CustomEvent("image-game-admin-result", { detail: message }))
      }
      handleMessage(message)
    })
    connection.addEventListener("close", () => {
      const isCurrentConnection = socket === connection
      if (isCurrentConnection) socket = null
      setConnection(false, "انقطع الاتصال")
      if (isCurrentConnection && !manualClose && (roomCode || playerSession || displayMode)) {
        clearTimeout(reconnectTimer)
        reconnectTimer = setTimeout(connect, reconnectDelay)
        reconnectDelay = Math.min(10_000, reconnectDelay * 1.7)
      }
    })
    connection.addEventListener("error", () => setConnection(false, "مشكلة في الاتصال"))
  }

  function handleMessage(message) {
    if (message.type === "error") {
      const target = !$("history-panel").classList.contains("hidden")
        ? $("history-message")
        : !$("admin-panel").classList.contains("hidden")
          ? $("admin-error")
          : currentRole === "host" ? $("lobby-error") : $("setup-error")
      if (target) target.textContent = message.message
      showToast(message.message || "تعذّر تنفيذ الإجراء.")
      return
    }
    if (message.type === "history") {
      renderHistory(message.items || [])
      return
    }
    if (message.type === "joined") {
      roomCode = message.code
      playerSession = {
        role: "player",
        code: message.code,
        playerId: message.playerId,
        reconnectToken: message.reconnectToken,
      }
      currentRole = "player"
      saveSession(playerSession)
      return
    }
    if (message.type === "lobby") {
      roomCode = message.code
      currentRole = message.isHost ? "host" : "player"
      if (message.isHost) saveSession({ role: "host", code: message.code })
      if (message.isHost && !playerSession) currentRole = "host"
      currentLobby = message
      currentState = null
      if (displayMode) {
        renderDisplay(message)
        return
      }
      renderLobby(message)
      return
    }
    if (message.type === "state") {
      roomCode = message.code
      currentRole = message.isHost ? "host" : "player"
      currentLobby = message
      currentState = message.match
      serverSyncAt = Date.now()
      if (displayMode) renderDisplay(message)
      else renderMatch(message)
      return
    }
    if (message.type === "closed" || message.type === "removed") {
      showToast(message.message || "انتهى اتصالك بالغرفة.")
      clearSession()
      leaveRoom(false)
      return
    }
    if (message.type === "left") {
      leaveRoom()
      return
    }
    if (message.type === "adminImages") {
      renderAdminImages(message.rows || [], message.categories || [])
      return
    }
    if (message.type === "adminImageSaved") {
      showToast("تم حفظ الصورة وهي قيد المراجعة.")
      sendAdminList()
      sendAdminList()
      return
    }
    if (message.type === "adminImageDeleted") {
      showToast("حُذفت الصورة من المكتبة.")
      sendAdminList()
      return
    }
    if (message.type === "adminImported") {
      showToast(`اكتمل الاستيراد: ${message.imported} صورة، ${message.errors} أخطاء.`)
      sendAdminList()
      return
    }
    if (message.type === "adminPermissionSaved") showToast("مُنحت صلاحية إدارة الصور.")
    if (message.type === "adminPermissionRevoked") showToast("أُلغيت صلاحية إدارة الصور.")
  }

  function renderCategories(categories, selected = []) {
    const options = $("category-options")
    options.replaceChildren()
    const available = (categories || []).filter((category) => category.active && Number(category.approvedCount ?? category.approved_count) > 0)
    if (!available.length) {
      const empty = document.createElement("span")
      empty.className = "muted"
      empty.textContent = "لا توجد صور معتمدة بعد. يلزم إعداد مكتبة الصور أولًا."
      options.append(empty)
      return
    }
    available.forEach((category) => {
      const label = document.createElement("label")
      label.className = "category-option"
      const input = document.createElement("input")
      input.type = "checkbox"
      input.value = category.id
      input.checked = selected.includes(category.id)
      const name = document.createElement("span")
      name.textContent = category.nameAr || category.name_ar
      const count = document.createElement("small")
      count.textContent = new Intl.NumberFormat("ar").format(Number(category.approvedCount ?? category.approved_count))
      label.append(input, name, count)
      options.append(label)
    })
  }

  async function loadConfig() {
    try {
      const response = await fetch("/image-game/api/config", { cache: "no-store" })
      const config = await response.json()
      renderCategories(config.categories || [])
      if (!config.configured || !config.ready) {
        $("setup-notice").textContent = config.message || "تحتاج اللعبة إلى إعداد قاعدة البيانات على الخادم."
      } else if (!config.categories?.some((category) => Number(category.approved_count) > 0)) {
        $("setup-notice").textContent = "أضف صورًا معتمدة من لوحة الإدارة قبل إنشاء أول غرفة."
      }
    } catch {
      $("setup-notice").textContent = "تعذّر تحميل تصنيفات الصور. تحقق من اتصال الخادم."
    }
  }

  function renderLobby(lobby) {
    setupView.classList.add("hidden")
    roomView.classList.remove("hidden")
    $("display-view").classList.add("hidden")
    $("lobby-panel").classList.remove("hidden")
    $("match-panel").classList.add("hidden")
    $("result-panel").classList.add("hidden")
    $("room-code").textContent = lobby.code
    $("room-title").textContent = lobby.hostName ? `غرفة ${lobby.hostName}` : "غرفة لمحة"
    $("room-eyebrow").textContent = lobby.isHost ? "أنت المضيف والحَكَم" : "غرفة خاصة · اختر فريقك"
    $("leave-room").textContent = lobby.isHost ? "إغلاق الغرفة" : "مغادرة"
    $("lobby-team-a").value = lobby.teamNames.A
    $("lobby-team-b").value = lobby.teamNames.B
    $("lobby-team-a").disabled = !lobby.isHost || Boolean(lobby.match && lobby.match.status !== "ready")
    $("lobby-team-b").disabled = !lobby.isHost || Boolean(lobby.match && lobby.match.status !== "ready")
    $("host-lobby-controls").classList.toggle("hidden", !lobby.isHost)
    $("host-game-controls").classList.add("hidden")
    $("host-result-controls").classList.add("hidden")
    const drawResult = $("draw-result")
    drawResult.textContent = lobby.match?.startingTeam
      ? `الفريق الأول في اللعب: ${lobby.teamNames[lobby.match.startingTeam]}`
      : ""
    $("start-button").disabled = !lobby.isHost || lobby.match?.status !== "ready"
    $("draw-button").disabled = !lobby.isHost || Boolean(lobby.match && lobby.match.status !== "finished")
    $("draw-button").textContent = lobby.match?.status === "ready" ? "أُجريت القرعة" : "سحب القرعة"
    $("lobby-team-a-members").replaceChildren()
    $("lobby-team-b-members").replaceChildren()
    for (const player of lobby.players || []) {
      const chip = document.createElement("span")
      chip.className = `member-chip${player.connected ? "" : " offline"}`
      chip.textContent = `${player.displayName}${player.connected ? "" : " · غير متصل"}`
      if (lobby.isHost) {
        const remove = document.createElement("button")
        remove.type = "button"
        remove.textContent = "×"
        remove.setAttribute("aria-label", `إزالة ${player.displayName}`)
        remove.addEventListener("click", () => send({ type: "removePlayer", playerId: player.id }))
        chip.append(remove)
      }
      const target = player.team === "B" ? $("lobby-team-b-members") : $("lobby-team-a-members")
      target.append(chip)
    }
    document.querySelectorAll(".team-join-button").forEach((button) => {
      button.classList.toggle("selected", lobby.viewerTeam === button.dataset.team)
      button.disabled = lobby.isHost || (lobby.match && lobby.match.status !== "ready")
      button.onclick = () => send({ type: "team", team: button.dataset.team })
    })
    const lobbyCategories = $("lobby-categories")
    if (lobbyCategories) {
      renderCategorySet(lobbyCategories, lobby.categories, lobby.selectedCategoryIds, !lobby.isHost || Boolean(lobby.match && lobby.match.status !== "ready"))
      lobbyCategories.querySelectorAll("input").forEach((input) => {
        input.addEventListener("change", () => {
          const categoryIds = [...lobbyCategories.querySelectorAll("input:checked")].map((checkbox) => checkbox.value)
          send({ type: "categories", categoryIds })
        })
      })
    }
    $("lobby-error").textContent = ""
  }

  function renderCategorySet(container, categories, selected, disabled) {
    container.replaceChildren()
    const available = (categories || []).filter((category) => category.active && Number(category.approvedCount ?? category.approved_count) > 0)
    available.forEach((category) => {
      const label = document.createElement("label")
      label.className = "category-option"
      const input = document.createElement("input")
      input.type = "checkbox"
      input.value = category.id
      input.checked = selected.includes(category.id)
      input.disabled = disabled
      const name = document.createElement("span")
      name.textContent = category.nameAr || category.name_ar
      const count = document.createElement("small")
      count.textContent = new Intl.NumberFormat("ar").format(Number(category.approvedCount ?? category.approved_count))
      label.append(input, name, count)
      container.append(label)
    })
  }

  function renderMatch(message) {
    if (message.match.status === "ready") {
      renderLobby(message)
      return
    }
    setupView.classList.add("hidden")
    roomView.classList.remove("hidden")
    $("lobby-panel").classList.add("hidden")
    $("match-panel").classList.toggle("hidden", message.match.status === "finished")
    $("result-panel").classList.toggle("hidden", message.match.status !== "finished" && message.match.status !== "pool_exhausted")
    $("room-code").textContent = message.code
    $("room-title").textContent = `غرفة ${message.hostName || "لمحة"}`
    $("leave-room").textContent = message.isHost ? "إغلاق الغرفة" : "مغادرة"
    const match = message.match
    const names = match.teamNames
    $("match-team-a-name").textContent = names.A
    $("match-team-b-name").textContent = names.B
    $("team-a-timer").textContent = formatSeconds(match.timersMs.A)
    $("team-b-timer").textContent = formatSeconds(match.timersMs.B)
    $("team-a-correct").textContent = new Intl.NumberFormat("ar").format(match.correctAnswers.A)
    $("team-b-correct").textContent = new Intl.NumberFormat("ar").format(match.correctAnswers.B)
    $("image-count").textContent = new Intl.NumberFormat("ar").format(match.imageCount)
    const activeName = match.activeTeam ? names[match.activeTeam] : ""
    $("active-team-label").textContent = match.status === "paused"
      ? "المباراة متوقفة مؤقتًا"
      : match.status === "pool_exhausted"
        ? "نفدت الصور المعتمدة"
        : match.status === "ready"
          ? `القرعة: ${names[match.startingTeam]}`
          : `${activeName} يجيب الآن`
    $("match-status-label").textContent = match.status === "paused"
      ? "إيقاف مؤقت"
      : match.status === "pool_exhausted"
        ? "المكتبة تحتاج صورًا إضافية"
        : match.status === "ready" ? "جاهز للبدء" : "مباراة مباشرة"
    $("team-a-score").classList.toggle("active", match.status === "playing" && match.activeTeam === "A")
    $("team-b-score").classList.toggle("active", match.status === "playing" && match.activeTeam === "B")
    $("team-a-score").classList.toggle("low", match.status === "playing" && match.activeTeam === "A" && match.timersMs.A <= 10_000)
    $("team-b-score").classList.toggle("low", match.status === "playing" && match.activeTeam === "B" && match.timersMs.B <= 10_000)
    $("host-game-controls").classList.toggle("hidden", !message.isHost || !["playing", "paused"].includes(match.status))
    $("correct-button").disabled = match.status !== "playing"
    $("change-image-button").disabled = match.status !== "playing"
    $("pause-button").disabled = !["playing", "paused"].includes(match.status)
    $("pause-button").textContent = match.status === "paused" ? "استئناف المباراة" : "إيقاف مؤقت"

    const image = match.currentImage
    $("image-empty").classList.toggle("hidden", Boolean(image?.imageUrl))
    $("question-image").hidden = !image?.imageUrl
    if (image?.imageUrl && $("question-image").src !== image.imageUrl) $("question-image").src = image.imageUrl
    $("question-image").alt = image?.answer?.mainAnswerAr || "الصورة الحالية في التحدي"
    $("image-category").textContent = (message.categories || []).find((category) => category.id === image?.categoryId)?.nameAr || ""
    const credit = $("image-credit")
    if (image?.sourceUrl) {
      credit.href = image.sourceUrl
      credit.textContent = [image.sourceName, image.creator, image.license].filter(Boolean).join(" · ")
      credit.classList.remove("hidden")
    } else {
      credit.removeAttribute("href")
      credit.textContent = ""
      credit.classList.add("hidden")
    }
    $("host-answer").textContent = image?.answer?.mainAnswerAr || ""
    const answer = image?.answer
    $("host-answer-details").textContent = answer
      ? [answer.alternativeAnswers?.length ? `بدائل: ${answer.alternativeAnswers.join("، ")}` : "", answer.descriptionAr, answer.scientificName, answer.locationDetails].filter(Boolean).join(" · ")
      : ""
    $("players-summary").replaceChildren(...(message.players || []).map((player) => {
      const chip = document.createElement("span")
      chip.textContent = `${names[player.team]}: ${player.displayName}${player.connected ? "" : " · غير متصل"}`
      return chip
    }))
    renderResults(message)
    if (match.status === "pool_exhausted") {
      $("winner-title").textContent = "توقفت المباراة مؤقتًا"
    }
    if (match.status === "finished") playSound("finish")
  }

  function renderResults(message) {
    const match = message.match
    if (!["finished", "pool_exhausted"].includes(match.status)) return
    const names = match.teamNames
    if (match.status === "finished") {
      $("winner-title").textContent = `الفائز: ${names[match.winnerTeam]}`
      $("result-summary").replaceChildren(
        resultChip(`${names.A}: ${match.correctAnswers.A} إجابة صحيحة · ${formatSeconds(match.timersMs.A)} متبقية`),
        resultChip(`${names.B}: ${match.correctAnswers.B} إجابة صحيحة · ${formatSeconds(match.timersMs.B)} متبقية`),
        resultChip(`${match.imageCount} صورة · ${formatDuration(match.startedAt, match.finishedAt)}`),
        ...["A", "B"].map((team) => resultChip(`${names[team]} — ${(message.players || []).filter((player) => player.team === team).map((player) => player.displayName).join("، ") || "لاعب بلا أسماء"}`)),
      )
    } else {
      $("result-summary").replaceChildren(resultChip("لا توجد صور أخرى غير مستخدمة في التصنيفات المختارة. أضف صورًا معتمدة ثم أعد إعداد المباراة."))
    }
    $("host-result-controls").classList.toggle("hidden", !message.isHost)
    $("rematch-button").textContent = match.status === "pool_exhausted"
      ? "إعداد مباراة جديدة"
      : "إعادة المباراة في الغرفة نفسها"
    renderCategorySet($("rematch-categories"), message.categories, message.selectedCategoryIds, !message.isHost)
    $("rematch-categories").querySelectorAll("input").forEach((input) => {
      input.addEventListener("change", () => {
        const categoryIds = [...$("rematch-categories").querySelectorAll("input:checked")].map((checkbox) => checkbox.value)
        send({ type: "categories", categoryIds })
      })
    })
  }

  function resultChip(text) {
    const span = document.createElement("span")
    span.textContent = text
    return span
  }

  function renderHistory(items) {
    const results = $("history-results")
    results.replaceChildren()
    $("history-message").textContent = items.length
      ? `آخر ${new Intl.NumberFormat("ar").format(items.length)} غرفة أنشأتها. السجل محفوظ حتى بعد إغلاق الغرفة.`
      : "لا توجد مباريات محفوظة لهذا الحساب بعد."
    items.forEach((room) => {
      const details = document.createElement("details")
      details.className = "history-room"
      const summary = document.createElement("summary")
      summary.textContent = `غرفة ${room.code} · ${room.hostName} · ${room.closedAt ? new Date(room.closedAt).toLocaleDateString("ar") : "مفتوحة"}`
      details.append(summary)
      if (!room.matches?.length) {
        const empty = document.createElement("p")
        empty.className = "muted"
        empty.textContent = "لا توجد مباراة مكتملة في هذه الغرفة."
        details.append(empty)
      }
      for (const match of [...(room.matches || [])].reverse()) {
        const matchDetails = document.createElement("details")
        matchDetails.className = "history-match"
        const matchSummary = document.createElement("summary")
        const winner = match.winnerTeam ? `فاز ${match.teamNames[match.winnerTeam]}` : "انتهت دون فائز"
        matchSummary.textContent = `${winner} · ${match.correctAnswers.A} — ${match.correctAnswers.B} إجابة · ${match.imageCount} صورة`
        const matchInfo = document.createElement("p")
        matchInfo.textContent = `${match.teamNames.A}: ${formatStaticSeconds(match.timersMs.A)} متبقية · ${match.teamNames.B}: ${formatStaticSeconds(match.timersMs.B)} متبقية`
        const answers = document.createElement("div")
        answers.className = "history-answers"
        for (const entry of match.answers || []) {
          const chip = document.createElement("span")
          chip.textContent = `${entry.sequence}. ${entry.answer}`
          answers.append(chip)
        }
        matchDetails.append(matchSummary, matchInfo, answers)
        details.append(matchDetails)
      }
      results.append(details)
    })
  }

  function renderImportReport(imported, report) {
    latestImportReport = report
    const errors = report.filter((entry) => entry.status === "error")
    $("import-report-title").textContent = `تم استيراد ${new Intl.NumberFormat("ar").format(imported)} · أخطاء ${new Intl.NumberFormat("ar").format(errors.length)}`
    $("import-report").classList.remove("hidden")
    $("download-import-report").classList.toggle("hidden", errors.length === 0)
    const rows = $("import-report-rows")
    rows.replaceChildren()
    errors.forEach((entry) => {
      const row = document.createElement("div")
      row.className = "import-report-row"
      row.textContent = `السطر ${entry.row}: ${entry.message}`
      rows.append(row)
    })
    if (!errors.length) rows.textContent = "اكتمل الاستيراد دون أخطاء. جميع الصور الجديدة بانتظار المراجعة."
  }

  function renderDisplay(message) {
    setupView.classList.add("hidden")
    roomView.classList.add("hidden")
    displayView.classList.remove("hidden")
    $("display-code").textContent = message.code
    const match = message.match
    if (!match) {
      $("display-status-label").textContent = "غرفة الانتظار"
      $("display-active-team").textContent = "بانتظار بدء المباراة"
      return
    }
    const names = match.teamNames
    $("display-team-a-name").textContent = names.A
    $("display-team-b-name").textContent = names.B
    $("display-team-a-timer").textContent = formatSeconds(match.timersMs.A)
    $("display-team-b-timer").textContent = formatSeconds(match.timersMs.B)
    $("display-team-a-correct").textContent = new Intl.NumberFormat("ar").format(match.correctAnswers.A)
    $("display-team-b-correct").textContent = new Intl.NumberFormat("ar").format(match.correctAnswers.B)
    $("display-team-a").classList.toggle("active", match.status === "playing" && match.activeTeam === "A")
    $("display-team-b").classList.toggle("active", match.status === "playing" && match.activeTeam === "B")
    $("display-status-label").textContent = match.status === "paused" ? "إيقاف مؤقت" : match.status === "finished" ? "انتهت المباراة" : "مباراة مباشرة"
    $("display-active-team").textContent = match.status === "paused"
      ? "استراحة قصيرة"
      : match.status === "finished"
        ? `فاز ${names[match.winnerTeam]}`
        : match.activeTeam ? `${names[match.activeTeam]} يجيب الآن` : "استعدوا"
    const image = match.currentImage
    $("display-empty").classList.toggle("hidden", Boolean(image?.imageUrl))
    $("display-image").hidden = !image?.imageUrl
    if (image?.imageUrl && $("display-image").src !== image.imageUrl) $("display-image").src = image.imageUrl
    $("display-image").alt = "الصورة الحالية في التحدي"
    $("display-category").textContent = (message.categories || []).find((category) => category.id === image?.categoryId)?.nameAr || ""
    const result = $("display-result")
    result.classList.toggle("hidden", match.status !== "finished")
    if (match.status === "finished") {
      $("display-winner").textContent = names[match.winnerTeam]
      $("display-result-details").textContent = `${match.correctAnswers.A} — ${match.correctAnswers.B} إجابة صحيحة · ${match.imageCount} صورة`
    }
  }

  function formatSeconds(milliseconds) {
    const seconds = Math.max(0, Math.ceil((milliseconds - (currentState?.status === "playing" ? Date.now() - serverSyncAt : 0)) / 1000))
    return new Intl.NumberFormat("ar", { minimumIntegerDigits: 2 }).format(seconds)
  }

  function formatStaticSeconds(milliseconds) {
    return new Intl.NumberFormat("ar", { minimumIntegerDigits: 2 }).format(Math.max(0, Math.ceil(milliseconds / 1000)))
  }

  function formatDuration(startedAt, finishedAt) {
    if (!startedAt || !finishedAt) return "المدة غير متاحة"
    const total = Math.max(0, Math.floor((finishedAt - startedAt) / 1000))
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} دقيقة`
  }

  function tickVisuals() {
    if (currentState && roomView && !roomView.classList.contains("hidden")) {
      $("team-a-timer").textContent = formatSeconds(currentState.timersMs.A)
      $("team-b-timer").textContent = formatSeconds(currentState.timersMs.B)
      const remaining = currentState.timersMs[currentState.activeTeam]
      if (currentState.status === "playing" && remaining <= 10_000 && currentState.activeTeam !== lowSoundTeam) {
        lowSoundTeam = currentState.activeTeam
        playSound("low")
      }
    }
    if (displayMode && currentState) {
      $("display-team-a-timer").textContent = formatSeconds(currentState.timersMs.A)
      $("display-team-b-timer").textContent = formatSeconds(currentState.timersMs.B)
    }
  }

  function playSound(kind) {
    if (!soundEnabled) return
    try {
      audioContext ||= new AudioContext()
      if (audioContext.state === "suspended") void audioContext.resume()
      const tones = {
        correct: [660, 880],
        change: [330],
        low: [480, 390],
        pause: [420],
        resume: [540],
        finish: [520, 660, 880],
      }
      const sequence = tones[kind] || [500]
      sequence.forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator()
        const gain = audioContext.createGain()
        oscillator.type = "sine"
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0.0001, audioContext.currentTime + index * 0.11)
        gain.gain.exponentialRampToValueAtTime(0.06, audioContext.currentTime + index * 0.11 + 0.015)
        gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + index * 0.11 + 0.12)
        oscillator.connect(gain)
        gain.connect(audioContext.destination)
        oscillator.start(audioContext.currentTime + index * 0.11)
        oscillator.stop(audioContext.currentTime + index * 0.11 + 0.13)
      })
    } catch (error) {
      console.warn("تعذّر تشغيل المؤثر الصوتي:", error.message)
    }
  }

  function leaveRoom(closeSocket = true) {
    if (closeSocket) {
      manualClose = true
      clearTimeout(reconnectTimer)
      socket?.close()
      socket = null
      clearSession()
      roomCode = ""
      currentLobby = null
      currentState = null
    }
    roomCode = ""
    currentLobby = null
    currentState = null
    roomView.classList.add("hidden")
    if (!displayMode) setupView.classList.remove("hidden")
  }

  function resetConnectionForEntry() {
    manualClose = true
    clearTimeout(reconnectTimer)
    socket?.close()
    socket = null
    clearSession()
  }

  async function createRoom(event) {
    event.preventDefault()
    $("setup-error").textContent = ""
    let accessToken
    try {
      accessToken = await requestParentAccessToken()
    } catch (error) {
      $("setup-error").textContent = error.message
      return
    }
    const categoryIds = [...document.querySelectorAll("#category-options input:checked")].map((input) => input.value)
    if (!categoryIds.length) {
      $("setup-error").textContent = "اختر تصنيفًا واحدًا على الأقل."
      return
    }
    resetConnectionForEntry()
    currentRole = "host"
    connect()
    const payload = {
      type: "create",
      name: $("host-name").value.trim(),
      accessToken,
      categoryIds,
      teamNames: { A: $("new-team-a").value.trim(), B: $("new-team-b").value.trim() },
    }
    waitForOpenAndSend(payload)
  }

  function waitForOpenAndSend(payload) {
    if (socket?.readyState === WebSocket.OPEN) send(payload)
    else if (socket) socket.addEventListener("open", () => send(payload), { once: true })
  }

  function joinRoom(event) {
    event.preventDefault()
    const name = $("player-name").value.trim()
    const code = $("room-code-input").value.trim().toUpperCase()
    if (!/^[A-HJ-NP-Z2-9]{5}$/.test(code)) {
      $("setup-error").textContent = "أدخل رمز الغرفة المؤلف من خمسة أحرف وأرقام."
      return
    }
    resetConnectionForEntry()
    currentRole = "player"
    connect()
    waitForOpenAndSend({
      type: "join",
      code,
      name,
      team: document.querySelector('input[name="join-team"]:checked')?.value || "A",
    })
  }

  function renderAdminImages(rows, categories) {
    const select = $("admin-category")
    const currentValue = select.value
    select.replaceChildren()
    categories.forEach((category) => {
      const option = document.createElement("option")
      option.value = category.id
      option.textContent = category.name_ar
      select.append(option)
    })
    if (currentValue) select.value = currentValue
    if (currentLobby) {
      currentLobby.categories = categories.map((category) => ({
        id: category.id,
        nameAr: category.name_ar,
        approvedCount: Number(category.approved_count || 0),
        active: category.active,
      }))
      if (currentState && ["finished", "pool_exhausted"].includes(currentState.status)) {
        renderResults(currentLobby)
      }
    }
    const results = $("admin-results")
    results.replaceChildren()
    rows.forEach((image) => {
      const row = document.createElement("article")
      row.className = "admin-row"
      const info = document.createElement("div")
      const title = document.createElement("strong")
      title.textContent = `${image.main_answer_ar} · ${image.approval_status}`
      const detail = document.createElement("small")
      detail.textContent = `${image.category_id} · ${image.source_name} · ${image.license}`
      info.append(title, detail)
      const actions = document.createElement("div")
      actions.className = "admin-row-actions"
      const review = document.createElement("button")
      review.className = "secondary-button"
      review.type = "button"
      review.textContent = image.approval_status === "approved" ? "إلغاء الاعتماد" : "اعتماد"
      review.onclick = () => void adminAction("adminApproveImage", {
        imageId: image.id,
        status: image.approval_status === "approved" ? "pending" : "approved",
      })
      const remove = document.createElement("button")
      remove.className = "quiet-button"
      remove.type = "button"
      remove.textContent = "حذف"
      remove.onclick = () => {
        if (window.confirm(`حذف صورة «${image.main_answer_ar}»؟`)) void adminAction("adminDeleteImage", { imageId: image.id })
      }
      actions.append(review, remove)
      row.append(info, actions)
      results.append(row)
    })
    if (!rows.length) results.textContent = "لا توجد صور مطابقة."
  }

  async function adminAction(type, data = {}) {
    try {
      const accessToken = await requestParentAccessToken()
      send({ type, ...data, accessToken })
    } catch (error) {
      $("admin-error").textContent = error.message
    }
  }

  function sendAdminList() {
    void adminAction("adminListImages", {
      filters: { status: $("admin-status-filter").value, limit: 50, offset: 0 },
    })
  }

  function parseCsv(text) {
    const rows = []
    let row = []
    let cell = ""
    let quoted = false
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index]
      if (quoted && character === '"' && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (character === '"') {
        quoted = !quoted
      } else if (!quoted && character === ",") {
        row.push(cell)
        cell = ""
      } else if (!quoted && (character === "\n" || character === "\r")) {
        if (character === "\r" && text[index + 1] === "\n") index += 1
        row.push(cell)
        if (row.some((value) => value.trim())) rows.push(row)
        row = []
        cell = ""
      } else {
        cell += character
      }
    }
    if (quoted) throw new Error("ملف CSV يحتوي على علامة اقتباس غير مكتملة.")
    row.push(cell)
    if (row.some((value) => value.trim())) rows.push(row)
    const headers = rows.shift()?.map((header) => header.trim().replace(/^\uFEFF/, "").toLowerCase()) || []
    return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ""])))
  }

  async function importCsv() {
    $("admin-error").textContent = ""
    $("import-button").disabled = true
    let imported = 0
    let report = []
    try {
      const normalizedRows = csvRows.map((row) => ({
        categoryId: row.category_id,
        mainAnswerAr: row.main_answer_ar,
        alternativeAnswers: row.alternative_answers_ar
          ? row.alternative_answers_ar.trim().startsWith("[")
            ? JSON.parse(row.alternative_answers_ar)
            : row.alternative_answers_ar.split("|")
          : [],
        descriptionAr: row.description_ar || "",
        scientificName: row.scientific_name || null,
        locationDetails: row.location_or_details || null,
        imageUrl: row.image_url || null,
        sourceName: row.source_name,
        sourceUrl: row.source_url,
        creator: row.creator || null,
        license: row.license,
        licenseUrl: row.license_url || null,
        attribution: row.attribution || null,
      }))
      const batches = []
      let batch = []
      for (const record of normalizedRows) {
        const proposed = [...batch, record]
        if (JSON.stringify(proposed).length > 48_000 && batch.length) {
          batches.push(batch)
          batch = [record]
        } else {
          batch = proposed
        }
        if (JSON.stringify(batch).length > 48_000) {
          throw new Error("أحد السجلات كبير جدًا للاستيراد. قلّل طول الإجابات البديلة أو الروابط.")
        }
      }
      if (batch.length) batches.push(batch)
      let rowOffset = 0
      for (const records of batches) {
        const result = await adminActionAndWait("adminImportImages", {
          fileName: $("csv-import").files?.[0]?.name || "images.csv",
          rowOffset,
          records,
        })
        imported += result.imported
        report = report.concat(result.report || [])
        rowOffset += records.length
      }
      renderImportReport(imported, report)
      showToast(`تم استيراد ${imported} صورة مع ${report.filter((entry) => entry.status === "error").length} أخطاء.`)
      csvRows = []
      $("import-button").disabled = true
      sendAdminList()
    } catch (error) {
      if (report.length) renderImportReport(imported, report)
      $("admin-error").textContent = error.message
    } finally {
      $("import-button").disabled = csvRows.length === 0
    }
  }

  async function adminActionAndWait(type, data) {
    const accessToken = await requestParentAccessToken()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        window.removeEventListener("image-game-admin-result", listener)
        reject(new Error("انتهت مهلة الاستيراد. تحقق من حالة السجلات قبل إعادة المحاولة."))
      }, 120_000)
      function listener(event) {
        clearTimeout(timeout)
        if (event.detail?.type === "adminImported") resolve(event.detail)
        else reject(new Error(event.detail?.message || "فشل استيراد الدفعة."))
      }
      window.addEventListener("image-game-admin-result", listener, { once: true })
      if (!send({ type, ...data, accessToken })) {
        clearTimeout(timeout)
        window.removeEventListener("image-game-admin-result", listener)
        reject(new Error("انقطع الاتصال قبل إرسال دفعة الاستيراد."))
      }
    })
  }

  $("host-form").addEventListener("submit", (event) => void createRoom(event))
  $("join-form").addEventListener("submit", joinRoom)
  $("room-code-input").addEventListener("input", (event) => { event.target.value = event.target.value.toUpperCase().slice(0, 5) })
  $("draw-button").addEventListener("click", () => send({ type: "draw" }))
  $("start-button").addEventListener("click", () => send({ type: "start" }))
  $("correct-button").addEventListener("click", () => { playSound("correct"); send({ type: "correct" }) })
  $("change-image-button").addEventListener("click", () => { playSound("change"); send({ type: "changeImage" }) })
  $("pause-button").addEventListener("click", () => {
    const paused = currentState?.status === "playing"
    playSound(paused ? "pause" : "resume")
    send({ type: "pause" })
  })
  $("rematch-button").addEventListener("click", () => send({
    type: currentState?.status === "pool_exhausted" ? "draw" : "rematch",
  }))
  $("leave-room").addEventListener("click", () => {
    if (currentRole === "host") {
      if (window.confirm("إغلاق الغرفة؟ سيُحفظ سجل المباراة في الأرشيف.")) send({ type: "close" })
    } else if (currentRole === "player") {
      send({ type: "leave" })
    } else {
      leaveRoom()
    }
  })
  $("open-display").addEventListener("click", () => {
    if (!roomCode) return
    const display = window.open(`/image-game/?display=1&room=${encodeURIComponent(roomCode)}`, "_blank")
    if (display) display.opener = null
    if (!display) showToast("اسمح بفتح نافذة جديدة لعرض المباراة.")
  })
  $("copy-code").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(roomCode)
      showToast("نُسخ رمز الغرفة.")
    } catch {
      showToast(`رمز الغرفة: ${roomCode}`)
    }
  })
  $("lobby-team-a").addEventListener("change", (event) => send({ type: "teamName", team: "A", name: event.target.value }))
  $("lobby-team-b").addEventListener("change", (event) => send({ type: "teamName", team: "B", name: event.target.value }))
  $("admin-open").addEventListener("click", () => {
    $("admin-panel").classList.remove("hidden")
    sendAdminList()
  })
  $("result-admin-open").addEventListener("click", () => {
    $("admin-panel").classList.remove("hidden")
    sendAdminList()
  })
  $("admin-close").addEventListener("click", () => $("admin-panel").classList.add("hidden"))
  $("admin-refresh").addEventListener("click", sendAdminList)
  $("admin-status-filter").addEventListener("change", sendAdminList)
  $("image-form").addEventListener("submit", async (event) => {
    event.preventDefault()
    const alternatives = $("admin-alternatives").value.split("|").map((value) => value.trim()).filter(Boolean)
    try {
      const file = $("admin-file").files?.[0]
      let storagePath = null
      if (file) {
        if (file.size > 20 * 1024 * 1024) throw new Error("حجم الصورة يتجاوز 20 ميغابايت.")
        const accessToken = await requestParentAccessToken()
        const response = await fetch("/image-game/api/upload", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": file.type },
          body: file,
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.message || "تعذّر رفع الصورة.")
        storagePath = result.storagePath
      }
      const accessToken = await requestParentAccessToken()
      send({
        type: "adminSaveImage",
        accessToken,
        image: {
          categoryId: $("admin-category").value,
          mainAnswerAr: $("admin-answer").value,
          alternativeAnswers: alternatives,
          imageUrl: storagePath ? null : $("admin-image-url").value,
          storagePath,
          sourceName: $("admin-source-name").value,
          sourceUrl: $("admin-source-url").value,
          creator: $("admin-creator").value,
          license: $("admin-license").value,
          licenseUrl: $("admin-license-url").value,
          descriptionAr: $("admin-description").value,
        },
      })
      event.currentTarget.reset()
    } catch (error) {
      $("admin-error").textContent = error.message
    }
  })
  $("csv-import").addEventListener("change", async (event) => {
    const file = event.target.files?.[0]
    csvRows = []
    latestImportReport = []
    $("import-report").classList.add("hidden")
    $("import-button").disabled = true
    if (!file) return
    if (file.size > 2_000_000) {
      $("admin-error").textContent = "حجم CSV يتجاوز الحد المسموح (٢ ميغابايت)."
      return
    }
    try {
      csvRows = parseCsv(await file.text())
      $("import-button").disabled = csvRows.length === 0 || csvRows.length > 500
      if (csvRows.length > 500) throw new Error("قسّم الاستيراد إلى ملفات لا يتجاوز كل منها ٥٠٠ سجل.")
      showToast(`تمت قراءة ${csvRows.length} سجلًا.`)
    } catch (error) {
      $("admin-error").textContent = error.message
      csvRows = []
    }
  })
  $("import-button").addEventListener("click", () => void importCsv())
  $("download-import-report").addEventListener("click", () => {
    if (!latestImportReport.length) return
    const escapeCsv = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`
    const lines = [
      ["row", "status", "message"].map(escapeCsv).join(","),
      ...latestImportReport.map((entry) => [entry.row, entry.status, entry.message || ""].map(escapeCsv).join(",")),
    ]
    const url = URL.createObjectURL(new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = "image-game-import-report.csv"
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  $("grant-manager").addEventListener("click", () => {
    const userId = $("manager-user-id").value.trim()
    if (userId) void adminAction("adminGrantManager", { userId })
  })
  $("revoke-manager").addEventListener("click", () => {
    const userId = $("manager-user-id").value.trim()
    if (userId && window.confirm("إلغاء صلاحية هذا المستخدم؟")) void adminAction("adminRevokeManager", { userId })
  })
  $("sound-toggle").addEventListener("click", (event) => {
    soundEnabled = !soundEnabled
    event.currentTarget.textContent = `الصوت: ${soundEnabled ? "يعمل" : "متوقف"}`
    event.currentTarget.setAttribute("aria-pressed", String(soundEnabled))
    if (soundEnabled) playSound("resume")
  })
  $("theme-toggle").addEventListener("click", () => {
    lightTheme = !lightTheme
    applyTheme()
    try {
      localStorage.setItem("lahma-image-game-theme", lightTheme ? "light" : "dark")
    } catch (error) {
      console.warn("تعذّر حفظ سمة اللعبة:", error.message)
    }
  })
  $("history-open").addEventListener("click", async () => {
    $("history-panel").classList.remove("hidden")
    $("history-message").textContent = "جار تحميل السجل…"
    try {
      const accessToken = await requestParentAccessToken()
      connect()
      waitForOpenAndSend({ type: "historyList", accessToken })
    } catch (error) {
      $("history-message").textContent = error.message
    }
  })
  $("history-close").addEventListener("click", () => $("history-panel").classList.add("hidden"))

  if (displayMode) {
    setupView.classList.add("hidden")
    roomView.classList.add("hidden")
    $("history-open").hidden = true
    displayView.classList.remove("hidden")
  } else {
    if (initialRoomCode) $("room-code-input").value = initialRoomCode
    void loadConfig()
  }

  const saved = loadSession()
  if (saved) {
    playerSession = saved
    roomCode = saved.code
    currentRole = saved.role
  }
  try {
    lightTheme = localStorage.getItem("lahma-image-game-theme") === "light"
  } catch (error) {
    console.warn("تعذّر استعادة سمة اللعبة:", error.message)
  }
  applyTheme()
  connect()
  timerInterval = setInterval(tickVisuals, 250)
  window.addEventListener("beforeunload", () => {
    clearInterval(timerInterval)
    manualClose = true
    socket?.close()
  })

})()
