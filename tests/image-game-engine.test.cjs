const assert = require("node:assert/strict")
const { test } = require("node:test")
const {
  IMAGE_CHANGE_PENALTY_MS,
  MATCH_TIME_MS,
  changeImage,
  createMatch,
  drawStartingTeam,
  pauseMatch,
  registerCorrectAnswer,
  resumeMatch,
  settleTimer,
  snapshotForViewer,
  startMatch,
} = require("../server/image-game-engine.cjs")

function image(id, answer) {
  return {
    id,
    categoryId: "animals",
    mainAnswerAr: answer,
    alternativeAnswers: [],
    imageUrl: `https://images.example/${id}.jpg`,
    sourceName: "Test source",
    sourceUrl: "https://source.example/image",
    license: "CC BY 4.0",
  }
}

function readyMatch() {
  const match = createMatch({
    id: "match-1",
    categories: ["animals"],
    teamNames: { A: "الصقور", B: "النسور" },
    createdAt: 0,
  })
  drawStartingTeam(match, 0)
  return match
}

test("teams receive cumulative 45-second timers and correct answers switch teams", () => {
  const match = readyMatch()
  startMatch(match, image("one", "أسد"), 1000)
  settleTimer(match, 11_000)
  assert.equal(match.timersMs.A, MATCH_TIME_MS - 10_000)
  assert.equal(match.timersMs.B, MATCH_TIME_MS)

  registerCorrectAnswer(match, image("two", "فيل"), 11_000)
  settleTimer(match, 16_000)
  assert.equal(match.correctAnswers.A, 1)
  assert.equal(match.activeTeam, "B")
  assert.equal(match.timersMs.A, MATCH_TIME_MS - 10_000)
  assert.equal(match.timersMs.B, MATCH_TIME_MS - 5_000)
})

test("changing an image costs exactly three seconds without switching teams or scoring", () => {
  const match = readyMatch()
  startMatch(match, image("one", "أسد"), 1000)
  changeImage(match, image("two", "فيل"), 21_000)
  assert.equal(match.activeTeam, "A")
  assert.equal(match.correctAnswers.A, 0)
  assert.equal(match.timersMs.A, MATCH_TIME_MS - 20_000 - IMAGE_CHANGE_PENALTY_MS)
  assert.equal(match.history.length, 2)
})

test("a change that consumes the remaining time ends the match without a negative timer", () => {
  const match = readyMatch()
  startMatch(match, image("one", "أسد"), 1000)
  match.timersMs.A = 2_000
  changeImage(match, image("two", "فيل"), 1000)
  assert.equal(match.status, "finished")
  assert.equal(match.timersMs.A, 0)
  assert.equal(match.winnerTeam, "B")
  assert.equal(match.history.length, 1)
})

test("pausing freezes both timers and resuming continues the same active team", () => {
  const match = readyMatch()
  startMatch(match, image("one", "أسد"), 1000)
  pauseMatch(match, 11_000)
  assert.equal(match.status, "paused")
  assert.equal(match.timersMs.A, MATCH_TIME_MS - 10_000)

  resumeMatch(match, 91_000)
  settleTimer(match, 96_000)
  assert.equal(match.activeTeam, "A")
  assert.equal(match.timersMs.A, MATCH_TIME_MS - 15_000)
  assert.equal(match.timersMs.B, MATCH_TIME_MS)
})

test("a team reaching zero automatically finishes the match", () => {
  const match = readyMatch()
  startMatch(match, image("one", "أسد"), 1000)
  settleTimer(match, 46_000)
  assert.equal(match.status, "finished")
  assert.equal(match.winnerTeam, "B")
  assert.equal(match.timersMs.A, 0)
})

test("images never repeat and answers remain private to the host snapshot", () => {
  const match = readyMatch()
  startMatch(match, image("one", "أسد"), 1000)
  assert.throws(() => registerCorrectAnswer(match, image("one", "أسد"), 2000), /already appeared/)
  const publicState = snapshotForViewer(match, "player")
  const hostState = snapshotForViewer(match, "host")
  assert.equal(publicState.currentImage.answer, undefined)
  assert.equal(publicState.history, undefined)
  assert.equal(hostState.currentImage.answer.mainAnswerAr, "أسد")
  assert.equal(hostState.history.length, 1)
})

test("a correct answer on the final unused image is scored before the pool stops", () => {
  const match = readyMatch()
  startMatch(match, image("last", "أسد"), 1000)
  registerCorrectAnswer(match, null, 2_000)
  assert.equal(match.status, "pool_exhausted")
  assert.equal(match.correctAnswers[match.startingTeam], 1)
  assert.equal(match.history.length, 1)
})

test("the starting draw accepts both outcomes and cannot be repeated", () => {
  const first = createMatch({ id: "one", categories: ["animals"], teamNames: { A: "A", B: "B" } })
  const second = createMatch({ id: "two", categories: ["animals"], teamNames: { A: "A", B: "B" } })
  assert.equal(drawStartingTeam(first, 0), "A")
  assert.equal(drawStartingTeam(second, 1), "B")
  assert.throws(() => drawStartingTeam(first, 1), /already been drawn/)
})
