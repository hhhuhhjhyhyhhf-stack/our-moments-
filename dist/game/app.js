(() => {
  const byId = (id) => document.getElementById(id);
  const homeScreen = byId("home-screen");
  const gameScreen = byId("game-screen");
  const homeHero = homeScreen.querySelector(".hero");
  const joinCard = byId("join-form");
  const discoverySection = byId("room-discovery");
  const hostSetup = byId("host-setup");
  const createButton = byId("create-button");
  const privateGameButton = byId("private-game-button");
  const joinForm = byId("join-form-element");
  const hostSetupForm = byId("host-setup-form");
  const themeToggle = byId("theme-toggle");
  const themeToggleIcon = byId("theme-toggle-icon");
  const themeToggleLabel = byId("theme-toggle-label");
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  const socketUrl = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/game/ws`;
  let socket;
  let previewSocket;
  let previewTimer;
  let countdownInterval;
  let gameState;
  let myPlayerId;
  let role;
  let audioContext;
  let buzzNoticeKey;
  let buzzNoticeSequence = 0;
  let buzzNoticeUntil = 0;
  let buzzNoticeTimeout;
  let mistakeNoticeTeam;
  let mistakeNoticeSequence = 0;
  let mistakeNoticeUntil = 0;
  let mistakeNoticeTimeout;
  let roundResultKey = "";
  let roundResultDismissed = false;

  function applyTheme(theme) {
    const isLight = theme === "light";
    document.documentElement.dataset.theme = isLight ? "light" : "dark";
    themeToggle.setAttribute("aria-pressed", String(isLight));
    themeToggle.setAttribute(
      "aria-label",
      isLight ? "التبديل إلى الوضع الليلي" : "التبديل إلى الوضع النهاري",
    );
    themeToggleIcon.textContent = isLight ? "🌙" : "☀️";
    themeToggleLabel.textContent = isLight ? "الوضع الليلي" : "الوضع النهاري";
    if (themeColorMeta) themeColorMeta.content = isLight ? "#f4f6fb" : "#10182d";
  }

  let savedTheme = "dark";
  try {
    savedTheme = localStorage.getItem("laabati-theme") || "dark";
  } catch (error) {
    console.warn("تعذّر قراءة تفضيل المظهر:", error.message);
  }
  applyTheme(savedTheme);
  themeToggle.addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(nextTheme);
    try {
      localStorage.setItem("laabati-theme", nextTheme);
    } catch (error) {
      console.warn("تعذّر حفظ تفضيل المظهر:", error.message);
    }
  });

  function showError(id, message) {
    const element = byId(id);
    element.textContent = message || "";
    element.classList.toggle("visible", Boolean(message));
  }

  function getTurnTeam(state) {
    if (!state) return null;
    if (state.phase === "faceoffAnswer") return state.firstBuzzTeam;
    if (state.phase === "faceoffReply") return state.replyTeam;
    if (state.phase === "choice") return state.choiceTeam;
    if (state.phase === "playing") return state.activeTeam;
    if (state.phase === "steal") return state.stealTeam;
    if (state.phase === "finale") return state.finalTeam;
    return null;
  }

  function showTurnNotice(team) {
    buzzNoticeKey = `${team}:${++buzzNoticeSequence}`;
    buzzNoticeUntil = Date.now() + 1000;
    clearTimeout(buzzNoticeTimeout);
    const noticeKey = buzzNoticeKey;
    buzzNoticeTimeout = setTimeout(() => {
      if (buzzNoticeKey === noticeKey && gameState && role === "player") {
        renderPlayer(gameState);
      }
    }, 1000);
  }

  function showMistakeNotice(team) {
    mistakeNoticeTeam = team;
    mistakeNoticeSequence += 1;
    mistakeNoticeUntil = Date.now() + 1000;
    clearTimeout(mistakeNoticeTimeout);
    const noticeSequence = mistakeNoticeSequence;
    mistakeNoticeTimeout = setTimeout(() => {
      if (mistakeNoticeSequence === noticeSequence && gameState && role === "player") {
        renderPlayer(gameState);
      }
    }, 1000);
  }

  function connect() {
    return new Promise((resolve, reject) => {
      socket = new WebSocket(socketUrl);
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener(
        "error",
        () =>
          reject(
            new Error(
              "تعذّر الاتصال بخادم اللعبة. شغّل npm.cmd start وافتح http://localhost:3000.",
            ),
          ),
        { once: true },
      );
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(event.data);
        if (message.type === "error") {
          showError(gameState ? "game-error" : "home-error", message.message);
          if (!gameState) socket.close();
          return;
        }
        if (message.type === "state") {
          const previousState = gameState;
          const previousTurnTeam = getTurnTeam(previousState);
          const previousMistakeSequence = previousState?.mistakeSequence || 0;
          gameState = message.state;
          myPlayerId = message.me;
          role = message.role;
          const currentTurnTeam = getTurnTeam(gameState);
          if (role === "player" && currentTurnTeam && currentTurnTeam !== previousTurnTeam) {
            showTurnNotice(currentTurnTeam);
          }
          if (
            role === "player" &&
            gameState.mistakeSequence > previousMistakeSequence
          ) {
            showMistakeNotice(gameState.mistakeTeam);
          }
          render();
        }
      });
      socket.addEventListener("close", () => {
        if (gameState) showError("game-error", "انقطع الاتصال بالغرفة. حدّث الصفحة لإعادة المحاولة.");
      });
    });
  }

  function send(message) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  function connectAndSend(message) {
    showError("home-error", "");
    connect()
      .then(() => send(message))
      .catch((error) => showError("home-error", error.message));
  }

  function openHostSetup() {
    showError("home-error", "");
    homeHero.classList.add("hidden");
    joinCard.classList.add("hidden");
    discoverySection.classList.add("hidden");
    hostSetup.classList.remove("hidden");
  }

  function closeHostSetup() {
    hostSetup.classList.add("hidden");
    homeHero.classList.remove("hidden");
    joinCard.classList.remove("hidden");
    discoverySection.classList.remove("hidden");
  }

  function createRoom(settings) {
    connectAndSend({ type: "create", settings });
  }

  createButton.addEventListener("click", openHostSetup);
  privateGameButton.addEventListener("click", openHostSetup);
  byId("cancel-setup-button").addEventListener("click", closeHostSetup);

  hostSetupForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(hostSetupForm);
    createRoom({
      roomName: formData.get("roomName"),
      teams: {
        red: { name: formData.get("redTeamName"), color: formData.get("redTeamColor") },
        blue: { name: formData.get("blueTeamName"), color: formData.get("blueTeamColor") },
      },
      roundCount: Number(formData.get("roundCount")),
      categories: formData.getAll("categories"),
      answerSeconds: Number(formData.get("answerSeconds")),
      multiplier: Number(formData.get("multiplier")),
      maxPlayers: Number(formData.get("maxPlayers")),
    });
  });

  function resetJoinTeamOptions() {
    const options = byId("join-team").options;
    options[0].textContent = "الفريق الأول";
    options[1].textContent = "الفريق الثاني";
    options[0].style.color = "";
    options[1].style.color = "";
    byId("join-room-preview").textContent = "أدخل رمز الدعوة الذي يظهر على شاشة المضيف";
  }

  function previewRoom() {
    const code = byId("room-code").value.replace(/\D/g, "").slice(0, 6);
    if (previewSocket) previewSocket.close();
    if (code.length !== 6) {
      resetJoinTeamOptions();
      return;
    }
    resetJoinTeamOptions();

    const currentSocket = new WebSocket(socketUrl);
    previewSocket = currentSocket;
    currentSocket.addEventListener("open", () => {
      currentSocket.send(JSON.stringify({ type: "preview", code }));
    }, { once: true });
    currentSocket.addEventListener("message", (event) => {
      if (previewSocket !== currentSocket) return;
      const message = JSON.parse(event.data);
      if (message.type === "error") {
        byId("join-room-preview").textContent = message.message;
        return;
      }
      if (message.type !== "roomPreview") return;
      const redOption = byId("join-team").options[0];
      const blueOption = byId("join-team").options[1];
      redOption.textContent = message.teams.red.name;
      redOption.style.color = message.teams.red.color;
      blueOption.textContent = message.teams.blue.name;
      blueOption.style.color = message.teams.blue.color;
      byId("join-room-preview").textContent =
        `${message.roomName} · ${message.players}/${message.maxPlayers} لاعباً`;
    });
    currentSocket.addEventListener("error", () => {
      if (previewSocket === currentSocket) {
        byId("join-room-preview").textContent = "تعذّر تحميل تفاصيل الغرفة.";
      }
    }, { once: true });
  }

  byId("room-code").addEventListener("input", () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(previewRoom, 300);
  });

  joinForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const code = byId("room-code").value.replace(/\D/g, "").slice(0, 6);
    const playerName = byId("join-name").value.trim();
    if (code.length !== 6) {
      showError("home-error", "رمز الغرفة يتكون من ستة أرقام.");
      return;
    }
    if (previewSocket) previewSocket.close();
    const playerTeam = byId("join-team").value;
    connectAndSend({
      type: "join",
      code,
      name: playerName,
      team: playerTeam,
      avatar: byId("join-avatar").value,
    });
  });

  function renderDiscoveredRooms(rooms) {
    const list = byId("discovered-rooms");
    list.replaceChildren();
    if (!rooms.length) {
      byId("discovery-status").textContent = "لا توجد غرف مفتوحة حالياً على هذا الخادم.";
      return;
    }

    byId("discovery-status").textContent = `عُثر على ${rooms.length} غرفة مفتوحة.`;
    rooms.forEach((room) => {
      const card = document.createElement("article");
      card.className = "discovered-room";
      const title = document.createElement("h3");
      title.textContent = room.name;
      const details = document.createElement("p");
      details.textContent =
        `${room.teams.red.name} ضد ${room.teams.blue.name} · ${room.players}/${room.maxPlayers} لاعباً`;
      const joinButton = document.createElement("button");
      joinButton.type = "button";
      joinButton.className = "button button-dark";
      joinButton.textContent = "اختيار الغرفة";
      joinButton.addEventListener("click", () => {
        byId("room-code").value = room.code;
        previewRoom();
        byId("join-name").focus();
        joinCard.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      card.append(title, details, joinButton);
      list.append(card);
    });
  }

  byId("discover-rooms-button").addEventListener("click", async () => {
    const button = byId("discover-rooms-button");
    button.disabled = true;
    byId("discovery-status").textContent = "جارٍ البحث عن الغرف...";
    try {
      const response = await fetch("/game/api/rooms", { cache: "no-store" });
      if (!response.ok) throw new Error("تعذّر تحميل قائمة الغرف.");
      const rooms = await response.json();
      if (!Array.isArray(rooms)) throw new Error("استجابة قائمة الغرف غير صالحة.");
      renderDiscoveredRooms(rooms);
    } catch (error) {
      byId("discovery-status").textContent = error.message || "تعذّر اكتشاف الغرف.";
    } finally {
      button.disabled = false;
    }
  });

  byId("show-invite-button").addEventListener("click", async () => {
    const panel = byId("invite-panel");
    panel.classList.toggle("hidden");
    if (panel.classList.contains("hidden")) return;
    showError("game-error", "");
    try {
      const response = await fetch(`/game/api/rooms/${gameState.code}/invite`, { cache: "no-store" });
      if (!response.ok) throw new Error("تعذّر إنشاء رابط الدعوة.");
      const invite = await response.json();
      byId("invite-link").value = invite.url;
      byId("invite-qr").src = `/game/api/rooms/${gameState.code}/qr.svg`;
    } catch (error) {
      panel.classList.add("hidden");
      showError("game-error", error.message || "تعذّر إنشاء الدعوة.");
    }
  });

  byId("copy-invite-button").addEventListener("click", () => {
    const input = byId("invite-link");
    if (!navigator.clipboard) {
      input.focus();
      input.select();
      showError("game-error", "تعذّر النسخ تلقائياً؛ انسخ الرابط المحدد يدوياً.");
      return;
    }
    navigator.clipboard.writeText(input.value)
      .then(() => showError("game-error", ""))
      .catch(() => showError("game-error", "تعذّر نسخ الرابط؛ انسخه يدوياً."));
  });

  const inviteCode = new URLSearchParams(location.search).get("room");
  if (/^\d{6}$/.test(inviteCode || "")) {
    byId("room-code").value = inviteCode;
    previewRoom();
  }

  byId("start-button").addEventListener("click", () => send({ type: "start" }));

  byId("leave-button").addEventListener("click", () => {
    if (socket) socket.close();
    window.location.reload();
  });

  byId("round-multiplier-select").addEventListener("change", (event) => {
    send({ type: "setMultiplier", multiplier: Number(event.target.value) });
  });

  function submitHostJudgement(matched, answerIndex) {
    if (matched && !Number.isInteger(answerIndex)) {
      showError("game-error", "اختر الإجابة المطابقة من اللوحة.");
      return;
    }
    showError("game-error", "");
    send({
      type: gameState?.pendingAnswer ? "judgeAnswer" : "judgeFaceoff",
      matched,
      answerIndex: matched ? answerIndex : null,
    });
  }

  byId("host-reject-button").addEventListener("click", () => submitHostJudgement(false));

  function playBuzz() {
    try {
      audioContext = audioContext || new AudioContext();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 620;
      gain.gain.setValueAtTime(0.18, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.24);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + 0.24);
    } catch (error) {
      console.warn("تعذّر تشغيل صوت الجرس:", error.message);
    }
  }

  function teamName(team) {
    return gameState?.teams?.[team]?.name || (team === "red" ? "الفريق الأول" : "الفريق الثاني");
  }

  function renderRoundResultOverlay(state) {
    const existing = document.getElementById("round-result-overlay");
    if (state.phase !== "result") {
      existing?.remove();
      roundResultKey = "";
      roundResultDismissed = false;
      return;
    }

    const nextKey = `${state.round}:${state.winner}:${state.scores.red}:${state.scores.blue}`;
    if (nextKey !== roundResultKey) {
      roundResultKey = nextKey;
      roundResultDismissed = false;
    }
    if (roundResultDismissed) {
      existing?.remove();
      return;
    }

    const winner = state.winner === "red" ? "red" : "blue";
    const loser = winner === "red" ? "blue" : "red";
    const award = Number(state.roundAward ?? (state.roundPoints * state.roundMultiplier));
    const winnerPrevious = Math.max(0, state.scores[winner] - award);
    const winnerName = teamName(winner);
    const loserName = teamName(loser);

    const overlay = existing || document.createElement("section");
    overlay.id = "round-result-overlay";
    overlay.className = "round-result-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "نتيجة الجولة");
    overlay.style.setProperty("--winner-color", teamColor(winner));

    overlay.innerHTML = `
      <div class="round-result-content">
        <p class="round-result-eyebrow">انتهت الجولة ${state.round}</p>
        <h2>الفائز هو <strong>${escapeHtml(winnerName)}</strong></h2>
        <div class="round-result-award">
          <span>النقاط المكتسبة هذه الجولة</span>
          <b>+${award}</b>
          ${state.roundMultiplier > 1 ? `<small>مضاعف ×${state.roundMultiplier}</small>` : ""}
        </div>
        <div class="round-result-scores">
          <article class="round-result-team round-result-winner">
            <span>الفائز</span>
            <b>${escapeHtml(winnerName)}</b>
            <strong>${state.scores[winner]}</strong>
            <small>المجموع السابق ${winnerPrevious}</small>
          </article>
          <article class="round-result-team round-result-loser">
            <span>الفريق الخاسر</span>
            <b>${escapeHtml(loserName)}</b>
            <strong>${state.scores[loser]}</strong>
            <small>مجموع النقاط</small>
          </article>
        </div>
        ${role === "host" ? `
          <div class="round-result-actions">
            <button id="round-result-reveal" type="button" class="button button-ghost">كشف إجابات الجولة</button>
            <button id="round-result-next" type="button" class="button button-primary">${state.round >= state.roundCount ? "ابدأ الفرصة الأخيرة" : "السؤال التالي"}</button>
          </div>
        ` : '<p class="round-result-wait">انتظر تعليمات المضيف للمتابعة</p>'}
      </div>`;

    if (!existing) document.body.append(overlay);
    if (role === "host") {
      byId("round-result-reveal").addEventListener("click", () => {
        roundResultDismissed = true;
        overlay.remove();
      });
      byId("round-result-next").addEventListener("click", () => {
        send({ type: state.round >= state.roundCount ? "finale" : "start" });
      });
    }
  }

  function teamColor(team) {
    return gameState?.teams?.[team]?.color || (team === "red" ? "#ff6b73" : "#70a5ff");
  }

  function renderRoster(players) {
    const red = players.filter((player) => player.team === "red");
    const blue = players.filter((player) => player.team === "blue");
    byId("red-players").parentElement.style.setProperty("--team-color", teamColor("red"));
    byId("blue-players").parentElement.style.setProperty("--team-color", teamColor("blue"));
    renderTeamHeading("red", red.length);
    renderTeamHeading("blue", blue.length);
    byId("red-players").innerHTML = renderLobbyPlayers(red, "blue");
    byId("blue-players").innerHTML = renderLobbyPlayers(blue, "red");
    byId("side-roster").innerHTML = `
      <div class="side-team side-red" style="--team-color:${teamColor("red")}"><b>${escapeHtml(teamName("red"))}</b>${renderPlayerNames(red)}</div>
      <div class="side-team side-blue" style="--team-color:${teamColor("blue")}"><b>${escapeHtml(teamName("blue"))}</b>${renderPlayerNames(blue)}</div>`;
    document.querySelectorAll(".team-move-button").forEach((button) => {
      button.addEventListener("click", () => {
        send({
          type: "assignTeam",
          playerId: button.dataset.playerId,
          team: button.dataset.team,
        });
      });
    });
  }

  function renderTeamHeading(team, count) {
    const heading = byId(`${team}-players`).previousElementSibling;
    const dot = document.createElement("span");
    dot.className = "team-color-dot";
    dot.style.setProperty("--team-color", teamColor(team));
    const countLabel = document.createElement("span");
    countLabel.id = `${team}-count`;
    countLabel.textContent = count;
    heading.replaceChildren(dot, document.createTextNode(`${teamName(team)} `), countLabel);
  }

  function renderLobbyPlayers(players, targetTeam) {
    return players.map((player) => {
      const moveButton =
        role === "host" && gameState.phase === "lobby"
          ? `<button class="team-move-button" type="button" data-player-id="${escapeHtml(player.id)}" data-team="${targetTeam}">نقل إلى ${escapeHtml(teamName(targetTeam))}</button>`
          : "";
      return `<li><span class="roster-player"><span>${escapeHtml(player.avatar || "⭐")}</span>${escapeHtml(player.name)}</span>${moveButton}</li>`;
    }).join("");
  }

  function renderPlayerNames(players) {
    if (!players.length) return '<span class="empty-team">بانتظار اللاعبين</span>';
    return players
      .map((player) => `<span>${escapeHtml(player.avatar || "⭐")} ${player.buzzes ? "⚡ " : ""}${escapeHtml(player.name)}</span>`)
      .join("");
  }

  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  }

  function renderAnswers(state) {
    const panel = byId("answers-panel");
    if (!state.question || !state.question.answers) {
      panel.innerHTML = "";
      return;
    }
    const answers = state.question.answers;
    panel.innerHTML = answers.map((answer, index) => {
      const isRevealed = state.revealed[index];
      return `<div class="answer-row ${isRevealed ? "revealed" : ""}">
        <span class="answer-number">${String(index + 1).padStart(2, "0")}</span>
        <span class="answer-value">${isRevealed ? escapeHtml(answer.text) : "؟ ؟ ؟ ؟ ؟"}</span>
        <span class="answer-points">${isRevealed ? answer.points : "••"}</span>
      </div>`;
    }).join("");
  }

  function renderHostAnswerKey(state) {
    const panel = byId("host-answer-key");
    const answers = role === "host" && state.question ? state.question.answers : null;
    panel.classList.toggle("hidden", !answers || answers.length === 0);
    const list = byId("host-answer-list");
    list.replaceChildren();
    if (!answers) return;

    const canJudge =
      ["faceoffAnswer", "faceoffReply"].includes(state.phase) ||
      Boolean(state.pendingAnswer);
    const canRevealAfterRound = state.phase === "result";
    const finaleOnly = state.phase === "finale" && Boolean(state.pendingAnswer);
    answers.forEach((answer, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "host-answer-row";
      row.disabled =
        (!canJudge && !canRevealAfterRound) ||
        state.revealed[index] ||
        (finaleOnly && index !== 0);
      row.setAttribute(
        "aria-label",
        `الإجابة ${index + 1}: ${answer.text}، ${answer.points} نقطة`,
      );
      row.addEventListener("click", () => {
        if (canRevealAfterRound) {
          send({ type: "revealAnswer", answerIndex: index });
        } else {
          submitHostJudgement(true, index);
        }
      });
      const number = document.createElement("span");
      number.className = "answer-number";
      number.textContent = String(index + 1).padStart(2, "0");
      const value = document.createElement("span");
      value.textContent = answer.text;
      const points = document.createElement("b");
      points.textContent = answer.points;
      row.append(number, value, points);
      list.append(row);
    });
  }

  function setStatus(text, tone) {
    const panel = byId("status-panel");
    panel.textContent = text || "";
    panel.className = `status-panel${tone ? ` ${tone}` : ""}`;
  }

  function addControl(label, action, style = "button-primary") {
    const button = document.createElement("button");
    button.className = `button ${style}`;
    button.textContent = label;
    button.addEventListener("click", action);
    byId("host-controls").append(button);
  }

  function populateJudgementOptions(state, finaleOnly = false) {
    const options = byId("judgement-answer-options");
    options.replaceChildren();
    state.question.answers.forEach((answer, index) => {
      if (state.revealed[index] || (finaleOnly && index !== 0)) return;
      const option = document.createElement("button");
      option.type = "button";
      option.className = "judgement-answer-option";
      option.textContent = `${String(index + 1).padStart(2, "0")} — ${answer.text} (${answer.points})`;
      option.addEventListener("click", () => submitHostJudgement(true, index));
      options.append(option);
    });
    if (!options.childElementCount) {
      const empty = document.createElement("p");
      empty.className = "judgement-no-options";
      empty.textContent = "لا توجد إجابات متبقية؛ اختر «الإجابة خاطئة».";
      options.append(empty);
    }
  }

  function renderControls(state) {
    const controls = byId("host-controls");
    controls.innerHTML = "";
    byId("start-button").classList.add("hidden");
    byId("multiplier-control").classList.add("hidden");
    byId("host-judgement-panel").classList.add("hidden");

    if (state.phase === "lobby") {
      byId("lobby-panel").classList.remove("hidden");
      byId("multiplier-control").classList.remove("hidden");
      byId("start-button").classList.remove("hidden");
      const hasRed = state.players.some((player) => player.team === "red");
      const hasBlue = state.players.some((player) => player.team === "blue");
      const ready = hasRed && hasBlue;
      byId("start-button").disabled = !ready;
      byId("start-button").textContent = ready ? "ابدأ الجولة ←" : "بانتظار لاعب في كل فريق";
    } else {
      byId("lobby-panel").classList.add("hidden");
    }

    if (state.phase === "result") {
      byId("multiplier-control").classList.remove("hidden");
      if (state.round < state.roundCount) {
        addControl("السؤال التالي ←", () => send({ type: "start" }));
      } else {
        addControl("ابدأ الفرصة الأخيرة ✦", () => send({ type: "finale" }));
      }
    }

    if (["faceoff", "faceoffAnswer", "faceoffReply", "choice", "playing", "steal"].includes(state.phase)) {
      addControl(
        "تغيير السؤال ↻",
        () => {
          if (window.confirm("سيُلغى تقدم هذه الجولة ويبدأ سؤال جديد. هل تريد المتابعة؟")) {
            send({ type: "changeQuestion" });
          }
        },
        "button-ghost",
      );
    }

    if (["faceoffAnswer", "faceoffReply"].includes(state.phase)) {
      const answeringTeam = state.phase === "faceoffAnswer" ? state.firstBuzzTeam : state.replyTeam;
      byId("judgement-prompt").textContent =
        state.phase === "faceoffAnswer"
          ? `المضيف يستمع لإجابة ${teamName(answeringTeam)}`
          : `محاولة الفريق المنافس: ${teamName(answeringTeam)}`;
      byId("judgement-instructions").textContent = "اضغط على الإجابة التي سمعتها من اللاعب:";
      byId("judgement-player-answer").classList.add("hidden");
      populateJudgementOptions(state);
      byId("host-judgement-panel").classList.remove("hidden");
    }

    if (state.pendingAnswer) {
      byId("judgement-prompt").textContent =
        state.phase === "finale"
          ? "قيّم إجابة الفرصة الأخيرة"
          : `قيّم إجابة لاعب من ${teamName(state.pendingAnswer.team)}`;
      const answerLabel = byId("judgement-player-answer");
      answerLabel.textContent = `${state.pendingAnswer.playerName} مستعد للإجابة شفهياً.`;
      answerLabel.classList.remove("hidden");
      byId("judgement-instructions").textContent =
        "استمع إلى إجابة اللاعب شفهياً، ثم اختر الإجابة المطابقة أو ارفضها:";
      populateJudgementOptions(state, state.phase === "finale");
      byId("host-judgement-panel").classList.remove("hidden");
    }

    if (["playing", "steal"].includes(state.phase)) {
      setStatus(
        state.phase === "steal"
          ? `${teamName(state.stealTeam)} أمامه إجابة واحدة لسرقة ${state.roundPoints} نقطة من أجهزته.`
          : `دور ${teamName(state.activeTeam)} — أجيبوا شفهياً؛ المضيف يختار المطابقة.`,
        state.phase === "steal" ? "warning" : "",
      );
    }

    if (state.phase === "faceoff") {
      setStatus("أسرع لاعب من كل فريق يضغط الجرس لبدء المواجهة.");
    }
    if (state.phase === "faceoffAnswer") {
      setStatus(`المضيف يسمع إجابة ${teamName(state.firstBuzzTeam)} ويقيّم مطابقتها للوحة.`);
    }
    if (state.phase === "faceoffReply") {
      setStatus(`${teamName(state.replyTeam)} لديه محاولة واحدة لتجاوز نتيجة المواجهة.`);
    }
    if (state.phase === "choice") {
      setStatus(
        `${teamName(state.choiceTeam)} فاز بالمواجهة. يختار الفريق اللعب أو تمرير اللوحة.`,
        "highlight",
      );
    }
    if (state.phase === "result") {
      setStatus(
        `انتهى السؤال! ${teamName(state.winner)} يحصل على ${state.roundPoints * state.roundMultiplier} نقطة (×${state.roundMultiplier}).`,
        "highlight",
      );
    }
    if (state.phase === "finale") {
      setStatus(`الفرصة الأخيرة لـ ${teamName(state.finalTeam)} — أجيبوا شفهياً ليقيّم المضيف الإجابة.`, "warning");
    }
    if (state.phase === "finished") {
      setStatus(`انتهت اللعبة! نجم السهرة: ${escapeHtml(state.mvpName || teamName(state.winner))} ✦`, "highlight");
    }
    if (state.pendingAnswer) {
      setStatus(
        `المضيف يستمع لإجابة ${state.pendingAnswer.playerName} من ${teamName(state.pendingAnswer.team)}.`,
        "highlight",
      );
    }
    byId("round-multiplier-select").value = String(state.nextMultiplier);
  }

  function renderAnswerTimer(state) {
    const timer = byId("answer-timer");
    clearInterval(countdownInterval);
    const deadline = state.turnDeadline;
    if (!deadline || !["faceoffAnswer", "faceoffReply", "playing", "steal", "finale"].includes(state.phase)) {
      timer.classList.add("hidden");
      timer.classList.remove("urgent");
      timer.textContent = "";
      return;
    }

    timer.classList.remove("hidden");
    const update = () => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      timer.textContent = `الوقت المتبقي: ${seconds} ث`;
      timer.classList.toggle("urgent", seconds <= 5);
    };
    update();
    countdownInterval = setInterval(update, 250);
  }

  function renderPlayer(state) {
    const player = state.players.find((item) => item.id === myPlayerId);
    if (!player) return;
    byId("player-welcome-text").textContent = `أهلاً ${player.name}!`;
    byId("player-team-label").textContent = teamName(player.team);
    byId("player-avatar").textContent = player.avatar || "⭐";
    const action = byId("player-action");
    action.innerHTML = "";
    const answeringTeam = getTurnTeam(state);
    if (Date.now() < mistakeNoticeUntil && player.team === mistakeNoticeTeam) {
      const notice = document.createElement("div");
      notice.className = "mistake-notice";
      notice.setAttribute("role", "status");
      notice.setAttribute("aria-live", "assertive");
      notice.textContent = "✕";
      action.append(notice);
      return;
    }
    if (Date.now() < buzzNoticeUntil && answeringTeam) {
      const notice = document.createElement("div");
      const isMyTurn = player.team === answeringTeam;
      notice.className = `turn-notice ${isMyTurn ? "turn-notice-active" : "turn-notice-opponent"}`;
      notice.setAttribute("role", "status");
      notice.setAttribute("aria-live", "assertive");
      notice.textContent = isMyTurn ? "دورك الآن" : "دور الخصم";
      action.append(notice);
      return;
    }

    if (state.judgmentPending) {
      const pendingTeam =
        state.phase === "steal"
          ? state.stealTeam
          : state.phase === "finale"
            ? state.finalTeam
            : state.activeTeam;
      action.innerHTML =
        `<div class="player-wait">أرسل ${escapeHtml(teamName(pendingTeam))} إجابته؛ بانتظار تقييم المضيف.</div>`;
    } else if (state.phase === "faceoff") {
      const button = document.createElement("button");
      button.className = `buzz-button ${player.team}`;
      button.style.setProperty("--team-color", teamColor(player.team));
      button.setAttribute("aria-label", "اضغط الجرس لتأخذ فرصة الإجابة");
      button.innerHTML =
        "<span>أسرع لاعب يبدأ المواجهة</span><b>اضغط في أي مكان!</b><small>اضغط الجرس لتأخذ فرصة الإجابة</small>";
      button.addEventListener("click", () => {
        playBuzz();
        send({ type: "buzz" });
        action.innerHTML = '<div class="player-wait buzzer-confirmation">تم الضغط على الجرس؛ أجب بصوت واضح!</div>';
      });
      action.append(button);
    } else if (state.phase === "faceoffAnswer") {
      if (player.team === state.firstBuzzTeam) {
        action.innerHTML = '<div class="player-wait">أجب بصوت واضح؛ المضيف سيقيّم إجابتكم.</div>';
      } else {
        action.innerHTML =
          `<div class="player-wait">الفريق المنافس يجيب الآن؛ استعدوا لمحاولتكم.</div>`;
      }
    } else if (state.phase === "faceoffReply") {
      action.innerHTML = `<div class="player-wait">${escapeHtml(teamName(state.replyTeam))} لديه محاولة واحدة للمواجهة.</div>`;
    } else if (state.phase === "choice") {
      if (player.team === state.choiceTeam) {
        const overlay = document.createElement("div");
        overlay.className = "choice-overlay";
        overlay.style.setProperty("--team-color", teamColor(player.team));
        overlay.setAttribute("role", "group");
        overlay.setAttribute("aria-label", "اختاروا قرار فريقكم");

        const prompt = document.createElement("p");
        prompt.textContent = "فاز فريقكم بالمواجهة";
        const title = document.createElement("h2");
        title.textContent = "ماذا ستختارون؟";

        const choices = document.createElement("div");
        choices.className = "choice-actions";
        const play = document.createElement("button");
        play.type = "button";
        play.className = "choice-button choice-button-primary";
        play.textContent = "نلعب";
        const pass = document.createElement("button");
        pass.type = "button";
        pass.className = "choice-button";
        pass.textContent = "نمرر اللوحة";
        const choose = (choice, label) => {
          play.disabled = true;
          pass.disabled = true;
          send({ type: "faceoffChoice", choice });
          action.innerHTML = `<div class="player-wait choice-confirmation" role="status">تم اختيار «${label}»؛ بانتظار بدء اللعب.</div>`;
        };
        play.addEventListener("click", () => choose("play", "نلعب"));
        pass.addEventListener("click", () => choose("pass", "نمرر اللوحة"));

        choices.append(play, pass);
        overlay.append(prompt, title, choices);
        action.append(overlay);
      } else {
        action.innerHTML = `<div class="player-wait">ينتظر الجميع قرار ${escapeHtml(teamName(state.choiceTeam))}.</div>`;
      }
    } else if (["playing", "steal", "finale"].includes(state.phase)) {
      const answeringTeam =
        state.phase === "steal"
          ? state.stealTeam
          : state.phase === "finale"
            ? state.finalTeam
            : state.activeTeam;
      if (answeringTeam === player.team) {
        const promptText =
          state.phase === "finale"
            ? "هذه فرصتكم لقلب النتيجة؛ قولوا إجابتكم بصوت واضح."
            : state.phase === "steal"
              ? "قولوا إجابتكم بصوت واضح؛ المضيف سيقيّمها."
              : "قولوا إجابة فريقكم بصوت واضح؛ المضيف سيقيّمها.";
        const prompt = document.createElement("div");
        prompt.className = "player-wait";
        prompt.textContent = promptText;
        const answerButton = document.createElement("button");
        answerButton.type = "button";
        answerButton.className = "button button-primary";
        answerButton.textContent = "أجب شفهياً الآن";
        answerButton.addEventListener("click", () => {
          send({ type: "requestJudgment" });
          answerButton.disabled = true;
        });
        action.append(prompt, answerButton);
      } else {
        action.innerHTML = `<div class="player-wait">الدور الآن لـ ${escapeHtml(teamName(answeringTeam))}.</div>`;
      }
    } else if (state.phase === "finished") {
      action.innerHTML = '<div class="player-wait">أحسنتم اللعب! نلتقي في التحدي القادم ✦</div>';
    } else {
      action.innerHTML = '<div class="player-wait">استعد، قد يأتي دورك في أي لحظة.</div>';
    }
  }

  function render() {
    if (!gameState) return;
    homeScreen.classList.add("hidden");
    gameScreen.classList.remove("hidden");
    renderRoundResultOverlay(gameState);
    byId("room-code-label").textContent = gameState.code;
    byId("lobby-code").textContent = gameState.code;
    byId("player-capacity").textContent =
      `${gameState.players.length}/${gameState.settings.maxPlayers} لاعباً`;
    byId("game-heading-title").textContent = gameState.roomName;
    byId("red-team-name-label").textContent = teamName("red");
    byId("blue-team-name-label").textContent = teamName("blue");
    byId("red-score").parentElement.style.setProperty("--team-color", teamColor("red"));
    byId("blue-score").parentElement.style.setProperty("--team-color", teamColor("blue"));
    byId("red-score").textContent = gameState.scores.red;
    byId("blue-score").textContent = gameState.scores.blue;
    byId("round-label").textContent = gameState.round
      ? `السؤال ${gameState.round} / ${gameState.roundCount}`
      : "الاستراحة";
    const hostQuestion = role === "host" ? gameState.question : null;
    byId("category-label").textContent = hostQuestion
      ? hostQuestion.category
      : gameState.question
        ? "السؤال لدى المضيف"
        : "بانتظار اللاعبين";
    byId("question-text").textContent = hostQuestion
      ? hostQuestion.question
      : gameState.phase === "result"
        ? "انتهى السؤال؛ استعدوا للجولة التالية."
        : gameState.phase === "finished"
          ? "انتهت المباراة."
          : gameState.question
            ? "استمعوا إلى السؤال من المضيف."
            : "شارك رمز الغرفة مع أصدقائك للبدء";
    byId("survey-hint").classList.toggle("hidden", !gameState.question);
    byId("double-label").classList.toggle(
      "hidden",
      !gameState.question || gameState.phase === "finale" || gameState.roundMultiplier <= 1,
    );
    byId("double-label").textContent = `×${gameState.roundMultiplier} نقاط مضاعفة`;
    byId("strike-label").textContent = `${gameState.strikes} / ٣`;
    document.querySelectorAll("#strike-markers span").forEach((marker, index) => {
      marker.classList.toggle("struck", index < gameState.strikes);
    });
    renderRoster(gameState.players);
    renderAnswerTimer(gameState);
    renderAnswers(gameState);
    byId("answers-panel").classList.toggle(
      "hidden",
      !gameState.question ||
        !gameState.question.answers ||
        gameState.question.answers.length === 0 ||
        gameState.phase === "lobby",
    );
    renderHostAnswerKey(gameState);
    byId("host-controls").innerHTML = "";
    if (role === "host") {
      document.querySelectorAll(".host-only").forEach((element) => element.classList.remove("hidden"));
      byId("player-panel").classList.add("hidden");
      renderControls(gameState);
      if (gameState.phase === "faceoff") setStatus("أسرع لاعب من كل فريق يضغط الجرس لبدء المواجهة.");
    } else {
      document.querySelectorAll(".host-only").forEach((element) => element.classList.add("hidden"));
      byId("lobby-panel").classList.add("hidden");
      byId("player-panel").classList.remove("hidden");
      renderPlayer(gameState);
      if (gameState.judgmentPending) {
        const answeringTeam =
          gameState.phase === "steal"
            ? gameState.stealTeam
            : gameState.phase === "finale"
              ? gameState.finalTeam
              : gameState.activeTeam;
        setStatus(`المضيف يستمع لإجابة ${teamName(answeringTeam)} ويقيّمها.`, "highlight");
      } else if (gameState.phase === "faceoff") setStatus("استعدوا؛ أسرع لاعب يضغط الجرس يحصل على أول فرصة.");
      else if (gameState.phase === "faceoffAnswer") setStatus(`المضيف يسمع إجابة ${teamName(gameState.firstBuzzTeam)}.`);
      else if (gameState.phase === "faceoffReply") setStatus(`محاولة واحدة متاحة لفريق ${teamName(gameState.replyTeam)}.`);
      else if (gameState.phase === "choice") setStatus(`${teamName(gameState.choiceTeam)} يختار اللعب أو التمرير.`);
      else if (gameState.phase === "playing") setStatus(`دور ${teamName(gameState.activeTeam)} — قولوا إجابتكم شفهياً؛ المضيف يختار المطابقة.`);
      else if (gameState.phase === "steal") setStatus(`فرصة سرقة النقاط لفريق ${teamName(gameState.stealTeam)} — أجيبوا شفهياً ليقيّم المضيف الإجابة.`, "warning");
      else if (gameState.phase === "result") setStatus(`انتهى السؤال — ${teamName(gameState.winner)} فاز بهذه الجولة.`);
      else if (gameState.phase === "finished") {
        setStatus(`نجم السهرة: ${escapeHtml(gameState.mvpName || teamName(gameState.winner))} ✦`, "highlight");
      }
      else if (gameState.phase === "finale") setStatus(`الفرصة الأخيرة لفريق ${teamName(gameState.finalTeam)} — أجيبوا شفهياً ليقيّم المضيف الإجابة.`, "warning");
    }
  }
})();
