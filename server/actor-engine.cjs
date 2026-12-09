const { randomInt } = require("node:crypto")

const MAX_ROUNDS = 4
const MAX_PLAYERS = 16
const PROMPTS = [
  "أشيروا إلى الشخص الذي غالبًا ما يتأخر عن مواعيده.",
  "ارفعوا أيديكم إذا كنتم قد نسيتُم موعدًا مهمًا من قبل.",
  "قولوا رقمًا من 1 إلى 5 يعبّر عن طاقتكم اليوم.",
  "أشيروا إلى الشخص الذي يضحك أسرع من الجميع.",
  "ارسموا بوجوهكم تعبير شخص سمع خبرًا مفاجئًا.",
  "ارفعوا أيديكم إذا كنتم تفضّلون السهر على الاستيقاظ باكرًا.",
  "أشيروا إلى الشخص الذي تختارونه قائدًا لرحلة عفوية.",
  "قولوا رقمًا من 1 إلى 10 يعبّر عن حبكم للمغامرة.",
  "مثّلوا بوجوهكم طعم أكلة تحبونها.",
  "أشيروا إلى الشخص الذي يلتقط أكثر الصور.",
  "ارفعوا أيديكم إذا كان هاتفكم قريبًا منكم الآن.",
  "قولوا رقمًا من 1 إلى 5 يعبّر عن مدى حبكم للمطر.",
  "أشيروا إلى الشخص الذي يمكنه إبقاء سرّ أطول مدة.",
  "مثّلوا بوجوهكم ردّة فعلكم عند رؤية هدية.",
  "ارفعوا أيديكم إذا كنتم قد ضحكتم اليوم.",
  "أشيروا إلى الشخص الذي يختار الموسيقى في السيارة.",
  "قولوا رقمًا من 1 إلى 10 يعبّر عن طاقتكم للحفلات.",
  "مثّلوا بوجوهكم شخصًا يحاول تذكّر اسم نسيه.",
  "أشيروا إلى الشخص الذي قد يطلب حلوى بعد العشاء.",
  "ارفعوا أيديكم إذا كنتم تفضّلون الشاطئ على الجبل.",
]

function shuffle(items) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1)
    ;[result[index], result[swapIndex]] = [result[swapIndex], result[index]]
  }
  return result
}

function createMatch(players, { actorId } = {}) {
  if (!Array.isArray(players) || players.length < 3 || players.length > MAX_PLAYERS) {
    throw new Error(`The match needs between 3 and ${MAX_PLAYERS} players.`)
  }
  const participants = players.map((player) => {
    if (!player || typeof player.id !== "string" || !player.id || typeof player.name !== "string" || !player.name.trim()) {
      throw new Error("Every player needs a valid ID and display name.")
    }
    return { id: player.id, name: player.name.trim().slice(0, 40) }
  })
  if (new Set(participants.map((player) => player.id)).size !== participants.length) {
    throw new Error("Every player must have a unique ID.")
  }
  const selectedActorId = actorId || participants[randomInt(participants.length)].id
  if (!participants.some((player) => player.id === selectedActorId)) {
    throw new Error("The actor must be a player in this match.")
  }
  return {
    phase: "task",
    round: 1,
    maxRounds: MAX_ROUNDS,
    players: participants,
    actorId: selectedActorId,
    prompts: shuffle(PROMPTS),
    votes: new Map(),
    result: null,
    winner: null,
  }
}

function beginVoting(game) {
  if (game.phase !== "task") throw new Error("Voting is not open yet.")
  game.phase = "voting"
}

function castVote(game, voterId, targetId) {
  if (game.phase !== "voting") throw new Error("Voting is not open.")
  if (!game.players.some((player) => player.id === voterId)) throw new Error("This player is not in the match.")
  if (!game.players.some((player) => player.id === targetId)) throw new Error("Choose a player in this match.")
  if (game.votes.has(voterId)) throw new Error("You have already voted this round.")
  game.votes.set(voterId, targetId)
  if (game.votes.size !== game.players.length) return null

  const totals = new Map()
  for (const target of game.votes.values()) totals.set(target, (totals.get(target) || 0) + 1)
  const majority = Math.floor(game.players.length / 2) + 1
  const accused = [...totals].find(([, count]) => count >= majority)
  if (accused) {
    const [targetIdWithMajority] = accused
    game.winner = targetIdWithMajority === game.actorId ? "players" : "actor"
    game.phase = "finished"
    game.result = {
      kind: game.winner === "players" ? "actor-caught" : "innocent-accused",
      targetName: game.players.find((player) => player.id === targetIdWithMajority).name,
    }
    return game.result
  }

  if (game.round === game.maxRounds) {
    game.winner = "actor"
    game.phase = "finished"
    game.result = { kind: "actor-survived" }
    return game.result
  }

  game.phase = "roundResult"
  game.result = { kind: "no-majority" }
  return game.result
}

function advanceRound(game) {
  if (game.phase !== "roundResult") throw new Error("There is no round to continue.")
  game.round += 1
  game.phase = "task"
  game.votes.clear()
  game.result = null
}

function getPrivateState(game, viewerId, roomCode, hostId, rematch = null) {
  const viewer = game.players.find((player) => player.id === viewerId)
  if (!viewer) throw new Error("This player is not in the match.")
  return {
    type: "state",
    code: roomCode,
    hostId,
    myId: viewerId,
    phase: game.phase,
    round: game.round,
    maxRounds: game.maxRounds,
    majorityNeeded: Math.floor(game.players.length / 2) + 1,
    players: game.players.map(({ id, name }) => ({ id, name })),
    role: viewerId === game.actorId ? "actor" : "player",
    task: viewerId === game.actorId ? null : game.prompts[game.round - 1],
    votesReceived: game.votes.size,
    hasVoted: game.votes.has(viewerId),
    result: game.result,
    winner: game.winner,
    rematchRequested: rematch?.requestedPlayerIds?.has(viewerId) ?? false,
    rematchAccepted: rematch?.requestedPlayerIds?.size ?? 0,
    rematchNeeded: rematch?.neededPlayerIds?.length ?? game.players.length,
    actorName: game.phase === "finished"
      ? game.players.find((player) => player.id === game.actorId).name
      : null,
  }
}

module.exports = { MAX_PLAYERS, MAX_ROUNDS, PROMPTS, advanceRound, beginVoting, castVote, createMatch, getPrivateState }
