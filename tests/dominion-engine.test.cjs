const test = require("node:test")
const assert = require("node:assert/strict")
const {
  beginDuel,
  createGame,
  expireDuel,
  getEligibleOpponents,
  getPublicState,
  normalizeAnswer,
  PLAYER_COUNTS,
  submitAnswer,
} = require("../server/dominion-engine.cjs")
const { categories: arenaCategories, questions: arenaQuestions } = require("../server/dominion-questions.cjs")

const categories = ["Geography", "Science"]
const questions = [
  { id: "geo-1", category: "Geography", language: "en", prompt: "Capital of Japan?", correctAnswer: "Tokyo", aliases: ["Tokyo city"] },
  { id: "geo-2", category: "Geography", language: "en", prompt: "Largest ocean?", correctAnswer: "Pacific Ocean", aliases: ["Pacific"] },
  { id: "science-1", category: "Science", language: "en", prompt: "Chemical symbol for water?", correctAnswer: "H2O", aliases: ["H₂O"] },
  { id: "science-2", category: "Science", language: "en", prompt: "Which planet is known as the Red Planet?", correctAnswer: "Mars" },
]

test("provides 30 unique Arabic questions for each of the 20 categories", () => {
  assert.equal(arenaCategories.length, 20)
  assert.equal(arenaQuestions.length, 600)
  assert.equal(new Set(arenaCategories).size, 20)
  assert.equal(new Set(arenaQuestions.map((question) => question.id)).size, 600)
  for (const category of arenaCategories) {
    const categoryQuestions = arenaQuestions.filter((question) => question.category === category)
    assert.equal(categoryQuestions.length, 30, `${category} should have 30 questions`)
    assert.equal(new Set(categoryQuestions.map((question) => question.id)).size, 30)
    assert.ok(categoryQuestions.every((question) => question.language === "ar" && question.prompt && question.correctAnswer))
    assert.deepEqual(
      Object.fromEntries(["easy", "medium", "hard"].map((difficulty) => [
        difficulty,
        categoryQuestions.filter((question) => question.difficulty === difficulty).length,
      ])),
      { easy: 10, medium: 10, hard: 10 },
    )
  }
})

function makeGame(count = 8) {
  const participants = Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Player ${index + 1}`,
    category: categories[index % categories.length],
  }))
  const game = createGame({ participants, categories, settings: { language: "en", timeLimitSeconds: 10 } }, () => 0)
  return { game, participants }
}

function setThreeByThreeFloor(game) {
  game.width = 3
  game.height = 3
  game.cells = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", null]
}

test("creates an exact 4-by-2 floor with one owned tile per participant", () => {
  const { game, participants } = makeGame(8)
  assert.equal(game.cells.filter(Boolean).length, 8)
  assert.equal(game.width, 4)
  assert.equal(game.height, 2)
  assert.equal(game.cells.includes(null), false)
  assert.equal([...game.players.values()].reduce((sum, player) => sum + player.territories, 0), 8)
  assert.ok(participants.every((player) => game.players.has(player.id)))
  assert.ok([...game.players.values()].every((player) => player.kind === "human"))
})

test("uses the configured square floor sizes without empty tiles", () => {
  const expectedSides = [4, 4, 5, 6, 7, 8, 9, 10]
  PLAYER_COUNTS.forEach((count, index) => {
    const participants = Array.from({ length: count }, (_, playerIndex) => ({
      id: `size-${count}-${playerIndex}`,
      name: `Player ${playerIndex + 1}`,
      category: arenaCategories[playerIndex % arenaCategories.length],
    }))
    const game = createGame({ participants, categories: arenaCategories }, () => 0.4)
    const expectedHeight = count === 8 ? 2 : expectedSides[index]
    assert.equal(game.width, expectedSides[index])
    assert.equal(game.height, expectedHeight)
    assert.equal(game.cells.length, count)
    assert.equal(game.cells.filter(Boolean).length, count)
  })
})

test("only orthogonally adjacent players are eligible challenges", () => {
  const { game } = makeGame(8)
  setThreeByThreeFloor(game)
  assert.deepEqual(new Set(getEligibleOpponents(game, "p1")), new Set(["p2", "p4"]))
  assert.ok(!getEligibleOpponents(game, "p1").includes("p5"))
})

test("rejects a challenge from an inactive actor or to a non-neighbor", () => {
  const { game } = makeGame(8)
  game.activePlayerId = "p1"
  setThreeByThreeFloor(game)
  assert.throws(() => beginDuel(game, "p2", "p1", questions), /active player/)
  assert.throws(() => beginDuel(game, "p1", "p5", questions), /neighboring/)
})

test("answers are normalized, and the correct answer is never sent to clients", () => {
  const { game } = makeGame(8)
  setThreeByThreeFloor(game)
  game.activePlayerId = "p1"
  beginDuel(game, "p1", "p2", questions, 1000, () => 0)
  assert.equal(normalizeAnswer("  TOKYO! "), "tokyo")
  const publicState = getPublicState(game, "p1")
  assert.equal(publicState.duel.question.prompt, "Chemical symbol for water?")
  assert.equal("correctAnswer" in publicState.duel.question, false)
  assert.equal("aliases" in publicState.duel.question, false)
})

test("correct answer alternates responders and wrong answer transfers every territory", () => {
  const { game } = makeGame(8)
  setThreeByThreeFloor(game)
  game.activePlayerId = "p1"
  beginDuel(game, "p1", "p2", questions, 1000, () => 0)
  const answer = game.duel.question.correctAnswer
  const result = submitAnswer(game, "p1", answer, questions, 2000, () => 0.9)
  assert.equal(result.correct, true)
  assert.equal(game.duel.turnPlayerId, "p2")
  const outcome = submitAnswer(game, "p2", "wrong", questions, 3000, () => 0)
  assert.equal(outcome.winnerId, "p1")
  assert.equal(game.players.get("p2").status, "eliminated")
  assert.equal(game.players.get("p2").territories, 0)
  assert.equal(game.players.get("p1").territories, 2)
  assert.equal(game.cells.filter((ownerId) => ownerId === "p1").length, 2)
})

test("timer expiry awards the duel to the other player", () => {
  const { game } = makeGame(8)
  setThreeByThreeFloor(game)
  game.activePlayerId = "p1"
  beginDuel(game, "p1", "p2", questions, 1000, () => 0)
  assert.equal(expireDuel(game, 10999), null)
  const result = expireDuel(game, 11000)
  assert.equal(result.winnerId, "p2")
  assert.equal(game.players.get("p1").status, "eliminated")
})

test("rejects late and out-of-turn answer submissions", () => {
  const { game } = makeGame(8)
  setThreeByThreeFloor(game)
  game.activePlayerId = "p1"
  beginDuel(game, "p1", "p2", questions, 1000, () => 0)
  assert.throws(() => submitAnswer(game, "p2", "Tokyo", questions, 2000), /not your turn/)
  const result = submitAnswer(game, "p1", "Tokyo", questions, 11000)
  assert.equal(result.loserId, "p1")
})

test("normalizes Arabic diacritics and common letter variants", () => {
  assert.equal(normalizeAnswer("  مَدِينَةُ القاهِرةِ! "), normalizeAnswer("مدينة القاهرة"))
  assert.equal(normalizeAnswer("أَنَا"), normalizeAnswer("انا"))
})

test("pauses explicitly instead of repeating or exposing an exhausted question", () => {
  const { game } = makeGame(8)
  setThreeByThreeFloor(game)
  game.activePlayerId = "p1"
  const oneScienceQuestion = questions.filter((question) => question.category === "Science").slice(0, 1)
  beginDuel(game, "p1", "p2", oneScienceQuestion, 1000, () => 0)
  submitAnswer(game, "p1", "H2O", oneScienceQuestion, 2000, () => 0)
  assert.equal(game.phase, "questionBankExhausted")
  assert.equal(game.winnerId, null)
  assert.equal(getPublicState(game).exhaustedCategory, "Science")
  assert.equal(getPublicState(game).duel, null)
})

test("plays a complete eight-player match to one winner", () => {
  const participants = arenaCategories.slice(0, 8).map((category, index) => ({
    id: `match-${index}`,
    name: `Player ${index + 1}`,
    category,
  }))
  const game = createGame({
    participants,
    categories: arenaCategories,
    settings: { language: "ar", timeLimitSeconds: 10 },
  }, () => 0.2)
  let now = 1000
  let duels = 0

  while (game.phase !== "finished" && duels < 12) {
    const challengerId = game.activePlayerId
    const defenderId = getEligibleOpponents(game, challengerId).find((candidateId) =>
      arenaQuestions.some((question) =>
        question.category === game.players.get(candidateId).category &&
        !game.usedQuestionIds.has(question.id),
      ),
    )
    assert.ok(defenderId, "an eligible defender should have an unused question")
    beginDuel(game, challengerId, defenderId, arenaQuestions, now, () => 0.2)
    assert.equal(game.phase, "duel")
    submitAnswer(game, challengerId, "__incorrect__", arenaQuestions, now + 1, () => 0.2)
    now += 20_000
    duels += 1
  }

  assert.equal(game.phase, "finished")
  assert.equal(duels, 7)
  assert.equal([...game.players.values()].filter((player) => player.status === "active").length, 1)
  assert.equal(game.cells.filter((ownerId) => ownerId === game.winnerId).length, 8)
  assert.equal([...game.players.values()].reduce((sum, player) => sum + player.territories, 0), 8)
})
