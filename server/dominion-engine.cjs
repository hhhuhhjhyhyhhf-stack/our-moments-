const PLAYER_COUNTS = [8, 16, 25, 36, 49, 64, 81, 100]
const DEFAULT_TIME_LIMIT_SECONDS = 10

function normalizeAnswer(value) {
  if (typeof value !== "string") return ""
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[ؤئ]/g, (letter) => letter === "ؤ" ? "و" : "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ")
}

function shuffle(items, random = Math.random) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    ;[result[index], result[swapIndex]] = [result[swapIndex], result[index]]
  }
  return result
}

function validateGameInput({ participants, categories, settings = {} }) {
  if (!Array.isArray(participants) || participants.length < 2 || participants.length > 100) {
    throw new Error("A Dominion match needs between 2 and 100 participants.")
  }
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new Error("At least one question category is required.")
  }
  const ids = new Set()
  for (const participant of participants) {
    if (!participant || typeof participant.id !== "string" || !participant.id.trim()) {
      throw new Error("Every participant needs a valid id.")
    }
    if (ids.has(participant.id)) throw new Error("Participant ids must be unique.")
    ids.add(participant.id)
    if (!categories.includes(participant.category)) {
      throw new Error(`Unknown category for participant ${participant.id}.`)
    }
  }
  const timeLimitSeconds = settings.timeLimitSeconds ?? DEFAULT_TIME_LIMIT_SECONDS
  if (!Number.isInteger(timeLimitSeconds) || timeLimitSeconds < 5 || timeLimitSeconds > 60) {
    throw new Error("The answer timer must be between 5 and 60 seconds.")
  }
  return { timeLimitSeconds }
}

function getNeighborIndexes(game, index) {
  const row = Math.floor(index / game.width)
  const column = index % game.width
  const candidates = [
    row > 0 ? index - game.width : -1,
    row < game.height - 1 ? index + game.width : -1,
    column > 0 ? index - 1 : -1,
    column < game.width - 1 ? index + 1 : -1,
  ]
  return candidates.filter((candidate) => candidate >= 0 && game.cells[candidate] !== null)
}

function getEligibleOpponents(game, playerId) {
  if (!game || !game.players.has(playerId)) return []
  const player = game.players.get(playerId)
  if (player.status !== "active") return []
  const opponentIds = new Set()
  for (let index = 0; index < game.cells.length; index += 1) {
    if (game.cells[index] !== playerId) continue
    for (const neighborIndex of getNeighborIndexes(game, index)) {
      const ownerId = game.cells[neighborIndex]
      if (ownerId && ownerId !== playerId && game.players.get(ownerId)?.status === "active") {
        opponentIds.add(ownerId)
      }
    }
  }
  return [...opponentIds]
}

function createGame({ id, code, mode = "online", participants, categories, settings = {} }, random = Math.random) {
  const { timeLimitSeconds } = validateGameInput({ participants, categories, settings })
  const players = new Map()
  for (const participant of participants) {
    const name = typeof participant.name === "string" ? participant.name.trim().slice(0, 40) : ""
    if (!name) throw new Error("Every participant needs a display name.")
    players.set(participant.id, {
      id: participant.id,
      name,
      avatar: typeof participant.avatar === "string" ? participant.avatar.slice(0, 8) : "",
      category: participant.category,
      kind: participant.kind === "ai" ? "ai" : "human",
      difficulty: ["easy", "medium", "hard", "expert"].includes(participant.difficulty)
        ? participant.difficulty
        : "medium",
      status: "active",
      wins: 0,
      losses: 0,
      territories: 0,
    })
  }
  const width = participants.length === 8 ? 4 : Math.ceil(Math.sqrt(participants.length))
  const height = Math.ceil(participants.length / width)
  const cellCount = width * height
  const cells = Array(cellCount).fill(null)
  const positions = shuffle(Array.from({ length: cellCount }, (_, index) => index), random)
    .filter((index) => Math.floor(index / width) < height)
    .slice(0, participants.length)
  const orderedIds = participants.map((participant) => participant.id)
  shuffle(orderedIds, random).forEach((playerId, playerIndex) => {
    cells[positions[playerIndex]] = playerId
    players.get(playerId).territories = 1
  })

  const initialEligible = orderedIds.filter((playerId) => getEligibleOpponents({ width, height, cells, players }, playerId).length > 0)
  if (initialEligible.length === 0) throw new Error("The starting floor has no eligible challenges.")
  const activePlayerId = initialEligible[Math.floor(random() * initialEligible.length)]
  return {
    id: id || `dominion-${Date.now()}`,
    code: code || null,
    mode,
    phase: "turnSelection",
    settings: { ...settings, timeLimitSeconds },
    width,
    height,
    cells,
    players,
    playerOrder: orderedIds,
    activePlayerId,
    duel: null,
    winnerId: null,
    usedQuestionIds: new Set(),
    history: [],
    createdAt: Date.now(),
    finishedAt: null,
  }
}

function selectQuestion(game, questions, category, random = Math.random) {
  const candidates = questions.filter((question) =>
    question.category === category &&
    !game.usedQuestionIds.has(question.id) &&
    (!game.settings.language || question.language === game.settings.language),
  )
  if (candidates.length === 0) {
    const error = new Error(`No unused ${category} questions remain for this match.`)
    error.code = "QUESTION_BANK_EXHAUSTED"
    throw error
  }
  const question = candidates[Math.floor(random() * candidates.length)]
  game.usedQuestionIds.add(question.id)
  return question
}

function beginDuel(game, actorId, defenderId, questions, now = Date.now(), random = Math.random) {
  if (game.phase !== "turnSelection") throw new Error("A challenge cannot start during the current phase.")
  if (game.activePlayerId !== actorId) throw new Error("Only the active player can choose a challenge.")
  if (!getEligibleOpponents(game, actorId).includes(defenderId)) {
    throw new Error("Choose an active neighboring territory.")
  }
  const defender = game.players.get(defenderId)
  let question
  try {
    question = selectQuestion(game, questions, defender.category, random)
  } catch (error) {
    if (error.code !== "QUESTION_BANK_EXHAUSTED") throw error
    game.phase = "questionBankExhausted"
    game.exhaustedCategory = defender.category
    game.history.push({ type: "questionBankExhausted", category: defender.category, at: now })
    return game
  }
  game.phase = "duel"
  game.duel = {
    challengerId: actorId,
    defenderId,
    category: defender.category,
    turnPlayerId: actorId,
    turnNumber: 1,
    question,
    deadlineAt: now + game.settings.timeLimitSeconds * 1000,
  }
  game.history.push({ type: "duelStarted", challengerId: actorId, defenderId, category: defender.category, at: now })
  return game
}

function chooseNextActivePlayer(game, startAfterId) {
  const startIndex = game.playerOrder.indexOf(startAfterId)
  for (let offset = 1; offset <= game.playerOrder.length; offset += 1) {
    const candidateId = game.playerOrder[(startIndex + offset) % game.playerOrder.length]
    if (game.players.get(candidateId)?.status === "active" && getEligibleOpponents(game, candidateId).length > 0) {
      return candidateId
    }
  }
  return null
}

function finishDuel(game, loserId, reason, now) {
  const duel = game.duel
  if (!duel || game.phase !== "duel") throw new Error("There is no active duel.")
  if (loserId !== duel.challengerId && loserId !== duel.defenderId) {
    throw new Error("Only a duelist can lose this challenge.")
  }
  const winnerId = loserId === duel.challengerId ? duel.defenderId : duel.challengerId
  const loser = game.players.get(loserId)
  const winner = game.players.get(winnerId)
  loser.status = "eliminated"
  loser.losses += 1
  winner.wins += 1
  let transferred = 0
  for (let index = 0; index < game.cells.length; index += 1) {
    if (game.cells[index] === loserId) {
      game.cells[index] = winnerId
      transferred += 1
    }
  }
  winner.territories += transferred
  loser.territories = 0
  game.history.push({ type: "duelFinished", winnerId, loserId, reason, territoriesCaptured: transferred, at: now })
  game.duel = null
  const activePlayers = [...game.players.values()].filter((player) => player.status === "active")
  if (activePlayers.length === 1) {
    game.phase = "finished"
    game.winnerId = activePlayers[0].id
    game.activePlayerId = activePlayers[0].id
    game.finishedAt = now
    return { winnerId, loserId, territoriesCaptured: transferred, finished: true }
  }
  game.phase = "turnSelection"
  game.activePlayerId = getEligibleOpponents(game, winnerId).length > 0
    ? winnerId
    : chooseNextActivePlayer(game, winnerId)
  if (!game.activePlayerId) throw new Error("No eligible challenge remains although multiple players are active.")
  return { winnerId, loserId, territoriesCaptured: transferred, finished: false }
}

function answerMatches(question, value) {
  const normalized = normalizeAnswer(value)
  if (!normalized) return false
  return [question.correctAnswer, ...(question.aliases || [])]
    .some((answer) => normalizeAnswer(answer) === normalized)
}

function submitAnswer(game, playerId, answer, questions, now = Date.now(), random = Math.random) {
  if (game.phase !== "duel" || !game.duel) throw new Error("There is no active duel.")
  const duel = game.duel
  if (now >= duel.deadlineAt) return finishDuel(game, duel.turnPlayerId, "timeout", now)
  if (duel.turnPlayerId !== playerId) throw new Error("It is not your turn to answer.")
  if (typeof answer !== "string" || answer.length > 200) throw new Error("Enter a valid answer.")
  if (!answerMatches(duel.question, answer)) {
    game.history.push({ type: "answerWrong", playerId, questionId: duel.question.id, at: now })
    return finishDuel(game, playerId, "incorrect", now)
  }
  game.history.push({ type: "answerCorrect", playerId, questionId: duel.question.id, at: now })
  const nextResponderId = playerId === duel.challengerId ? duel.defenderId : duel.challengerId
  let nextQuestion
  try {
    nextQuestion = selectQuestion(game, questions, duel.category, random)
  } catch (error) {
    if (error.code !== "QUESTION_BANK_EXHAUSTED") throw error
    game.phase = "questionBankExhausted"
    game.exhaustedCategory = duel.category
    game.duel = null
    game.history.push({ type: "questionBankExhausted", category: duel.category, at: now })
    return { correct: true, exhausted: true, finished: false }
  }
  game.duel = {
    ...duel,
    turnPlayerId: nextResponderId,
    turnNumber: duel.turnNumber + 1,
    question: nextQuestion,
    deadlineAt: now + game.settings.timeLimitSeconds * 1000,
  }
  return { correct: true, nextResponderId, finished: false }
}

function expireDuel(game, now = Date.now()) {
  if (game.phase !== "duel" || !game.duel) return null
  if (now < game.duel.deadlineAt) return null
  return finishDuel(game, game.duel.turnPlayerId, "timeout", now)
}

function getPublicState(game, viewerId = null) {
  const players = [...game.players.values()].map(({ id, name, avatar, category, kind, difficulty, status, wins, losses, territories }) => ({
    id, name, avatar, category, kind, difficulty, status, wins, losses, territories,
  }))
  const duel = game.duel ? {
    challengerId: game.duel.challengerId,
    defenderId: game.duel.defenderId,
    category: game.duel.category,
    turnPlayerId: game.duel.turnPlayerId,
    turnNumber: game.duel.turnNumber,
    deadlineAt: game.duel.deadlineAt,
    question: {
      id: game.duel.question.id,
      type: game.duel.question.type,
      prompt: game.duel.question.prompt,
      choices: game.duel.question.choices || [],
    },
  } : null
  return {
    id: game.id,
    code: game.code,
    mode: game.mode,
    phase: game.phase,
    settings: { ...game.settings },
    width: game.width,
    height: game.height,
    cells: [...game.cells],
    players,
    playerOrder: [...game.playerOrder],
    activePlayerId: game.activePlayerId,
    eligibleOpponentIds: game.phase === "turnSelection" ? getEligibleOpponents(game, game.activePlayerId) : [],
    duel,
    winnerId: game.winnerId,
    exhaustedCategory: game.exhaustedCategory || null,
    history: game.history.map((item) => ({ ...item })),
    me: viewerId,
  }
}

module.exports = {
  DEFAULT_TIME_LIMIT_SECONDS,
  PLAYER_COUNTS,
  answerMatches,
  beginDuel,
  createGame,
  expireDuel,
  getEligibleOpponents,
  getPublicState,
  normalizeAnswer,
  submitAnswer,
  validateGameInput,
}
