const assert = require("node:assert/strict")
const { test } = require("node:test")
const { advanceRound, beginVoting, castVote, createMatch, createPromptDeck, getPrivateState, MAX_ROUNDS, PROMPTS } = require("../server/actor-engine.cjs")

test("actor prompt bank contains more than one thousand unique tasks", () => {
  assert.equal(PROMPTS.length > 1000, true)
  assert.equal(new Set(PROMPTS).size, PROMPTS.length)
  assert.equal(PROMPTS.every((prompt) => /^(دون نقاش، |بعد التفكير، |بسرعة، |بثقة، |دون كلام، |مرة واحدة، |بهدوء، |من وجهة نظرك، |من دون حديث، |الآن، |أخيرًا، )?أشروا إلى الشخص الذي /.test(prompt)), true)
})

test("the prompt deck exhausts every question before starting a new cycle", () => {
  const prompts = ["سؤال 1", "سؤال 2", "سؤال 3", "سؤال 4", "سؤال 5"]
  const deck = createPromptDeck(prompts)
  const firstDraw = deck.draw(2)
  const secondDraw = deck.draw(2)
  const thirdDraw = deck.draw(2)

  assert.equal(new Set([...firstDraw, ...secondDraw, ...thirdDraw.slice(0, 1)]).size, prompts.length)
  assert.equal(new Set(thirdDraw).size, thirdDraw.length)
})

test("each match receives enough distinct questions for all its rounds", () => {
  const game = createMatch(players(), { prompts: ["سؤال 1", "سؤال 2", "سؤال 3", "سؤال 4"] })

  assert.equal(game.prompts.length, MAX_ROUNDS)
  assert.equal(new Set(game.prompts).size, MAX_ROUNDS)
  assert.throws(() => createMatch(players(), { prompts: ["سؤال واحد"] }), /unique questions/)
})

function players(count = 3) {
  return Array.from({ length: count }, (_, index) => ({ id: `player-${index + 1}`, name: `Player ${index + 1}` }))
}

function voteEveryPlayer(game, choices) {
  beginVoting(game)
  let result = null
  for (const [voterId, targetId] of choices) result = castVote(game, voterId, targetId)
  return result
}

test("private state shows the task only to non-actors and never exposes the actor ID", () => {
  const participants = players()
  const game = createMatch(participants, { actorId: participants[0].id })
  const actor = getPrivateState(game, participants[0].id, "AB12CD34", participants[0].id)
  const player = getPrivateState(game, participants[1].id, "AB12CD34", participants[0].id)

  assert.equal(actor.role, "actor")
  assert.equal(actor.task, null)
  assert.equal(player.role, "player")
  assert.equal(typeof player.task, "string")
  assert.equal("actorId" in actor, false)
  assert.equal("actorId" in player, false)
})

test("a majority vote for the actor wins for the other players", () => {
  const participants = players()
  const game = createMatch(participants, { actorId: participants[0].id })
  const result = voteEveryPlayer(game, [
    [participants[0].id, participants[1].id],
    [participants[1].id, participants[0].id],
    [participants[2].id, participants[0].id],
  ])

  assert.equal(result.kind, "actor-caught")
  assert.equal(game.phase, "finished")
  assert.equal(game.winner, "players")
  assert.equal(result.targetName, participants[0].name)
})

test("a majority vote for an innocent lets the actor win", () => {
  const participants = players()
  const game = createMatch(participants, { actorId: participants[0].id })
  const result = voteEveryPlayer(game, [
    [participants[0].id, participants[1].id],
    [participants[1].id, participants[2].id],
    [participants[2].id, participants[1].id],
  ])

  assert.equal(result.kind, "innocent-accused")
  assert.equal(game.winner, "actor")
  assert.equal(result.targetName, participants[1].name)
})

test("a vote without a majority continues up to four rounds before the actor wins", () => {
  const participants = players(4)
  const game = createMatch(participants, { actorId: participants[0].id })

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const result = voteEveryPlayer(game, participants.map((player, index) => [
      player.id,
      participants[(index + 1) % participants.length].id,
    ]))
    if (round < MAX_ROUNDS) {
      assert.equal(result.kind, "no-majority")
      assert.equal(game.phase, "roundResult")
      advanceRound(game)
      assert.equal(game.round, round + 1)
      assert.equal(game.phase, "task")
    } else {
      assert.equal(result.kind, "actor-survived")
      assert.equal(game.phase, "finished")
      assert.equal(game.winner, "actor")
    }
  }
})

test("players cannot vote twice or vote for someone outside the match", () => {
  const participants = players()
  const game = createMatch(participants, { actorId: participants[0].id })
  beginVoting(game)
  castVote(game, participants[0].id, participants[1].id)

  assert.throws(() => castVote(game, participants[0].id, participants[2].id), /already voted/)
  assert.throws(() => castVote(game, participants[1].id, "stranger"), /Choose a player/)
})

test("a match requires at least three distinct players and a valid actor", () => {
  const participants = players()
  assert.throws(() => createMatch(participants.slice(0, 2)), /between 3 and/)
  assert.throws(() => createMatch([...participants, ...players(14)]), /between 3 and/)
  assert.throws(() => createMatch(participants, { actorId: "unknown" }), /actor must be a player/)
  assert.throws(() => createMatch([participants[0], participants[0], participants[2]]), /unique ID/)
})
