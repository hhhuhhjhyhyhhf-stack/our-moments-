const { randomInt } = require("node:crypto")

const MAX_ROUNDS = 4
const MAX_PLAYERS = 16
const PROMPT_SUBJECTS = [
  "غالبًا ما يصل بعد الموعد المتفق عليه",
  "يصل قبل الموعد بوقت كافٍ",
  "ينسى المواعيد أحيانًا",
  "يضحك كثيرًا",
  "يضحك أسرع من الجميع",
  "يختار الموسيقى في الرحلة",
  "يلتقط أكثر الصور",
  "يحافظ على أسرار الآخرين",
  "يتحدث أولًا في مجموعة كبيرة",
  "يتحدث بهدوء",
  "يتذكر تفاصيل كل مناسبة",
  "يخطط للرحلة قبل الجميع",
  "يختار المطعم دائمًا",
  "يعرف الطريق أسرع من الآخرين",
  "يفكر قبل أن يتحدث",
  "يتحدث بحماس",
  "يفضل السهر",
  "يفضل الاستيقاظ مبكرًا",
  "يفضل البحر",
  "يفضل الجبال",
  "يفضل الحلوى",
  "يفضل الطعام الحار",
  "يطلب زيادة من الأكل",
  "يصور الأطباق قبل أكلها",
  "يطلب أغنية فورية",
  "يرقص في المواقف غير المتوقعة",
  "يستعيد النكتة القديمة",
  "يتذكر أسماء الأغاني",
  "يتذكر أسماء الناس بسهولة",
  "يساعد الآخرين بصمت",
  "يرتب المكان قبل الجلوس",
  "يتفقد الحقيبة مرتين",
  "ينسى أحيانًا إحضار غرض يحتاج إليه",
  "يفضل المطر",
  "يفضل الشمس",
  "يفضل الجو البارد",
  "يفضل الجو الحار",
  "يختار المقعد قرب النافذة",
  "يختار المقعد في المنتصف",
  "يعرف كيف يهدئ الجو",
  "يصنع لحظة مضحكة",
  "يهتم بأدق التفاصيل",
  "يلاحظ تغير مزاج الآخرين",
  "يفهم الإشارة قبل شرحها",
  "يختار القائد في الرحلة",
  "يتحمل مسؤولية المجموعات",
  "يقرر المكان في آخر لحظة",
  "يفتح الباب للجميع",
  "يتحدث أمام الناس بثقة",
  "يخجل أمام الغرباء",
  "يفكر بطريقة إبداعية",
  "يمتلك أفكارًا غريبة وممتعة",
  "يصنع النكتة المناسبة",
  "يتوقع المفاجآت",
  "يتذكر عنوان المطعم",
  "يرسم الخريطة باليد",
  "يلتقط أفضل الصور",
  "يفضل الصورة الطبيعية",
  "يحتفظ بأجمل ذكريات السفر",
  "يستعد مبكرًا للسفر",
  "يتأكد من تجهيز حقيبته قبل السفر",
  "يختار الهدية المناسبة",
  "يرسم بطاقة تهنئة",
  "يمنح الجميع طاقة إيجابية",
  "يحافظ على الهدوء",
  "يفرح بالأحداث الصغيرة",
  "يفتتح الحديث",
  "ينهي الحديث بطريقة جميلة",
  "يتذكر أيام ميلاد الأصدقاء",
  "يقول كلمات تشجيع",
  "يقترح صورة جماعية",
  "يريد اللعب دائمًا",
  "يلعب الأدوار ببهجة",
  "يمثل شخصًا فقد هاتفه",
  "يمثل شخصًا نسي اسمه",
  "يمثل شخصًا سمع خبرًا مفاجئًا",
  "يمثل شخصًا فاز بجائزة",
  "يمثل شخصًا دخل اختبارًا فجأة",
  "يمثل شخصًا رأى مفاجأة ممتعة",
  "يمثل شخصًا يختبئ من المطر",
  "يمثل شخصًا تذكر موعدًا مهمًا",
  "يمثل شخصًا يتذوق طبقًا حارًا",
  "يمثل شخصًا خرج من غرفة مظلمة",
  "يمثل شخصًا يفوز في مباراة",
  "يمثل شخصًا يخفي ضحكة",
  "يمثل شخصًا تلقى هدية لا يتوقعها",
  "يمثل شخصًا يدافع عن حبيبته",
  "يمثل شخصًا يركض متأخرًا",
  "يمثل شخصًا يبحث عن نظارته",
  "يمثل شخصًا لا يجد مفاتيحه",
  "يمثل شخصًا يسمع أغنيته المفضلة",
  "يمثل شخصًا أخبره صديقه بسر",
  "يمثل شخصًا رأى قطة صغيرة",
  "يمثل شخصًا يطلب التاكسي",
  "يمثل شخصًا يأكل الحلوى الأولى",
  "يمثل شخصًا ينام في الحافلة",
  "يمثل شخصًا يفاجئ أصدقاءه",
  "يمثل شخصًا يعلن خبرًا سعيدًا",
  "يمثل شخصًا يخفي حماسًا كبيرًا",
  "يمثل شخصًا سمع نكتة مضحكة",
  "يمثل شخصًا يشاهد فيلمًا مشوقًا",
]

const PROMPT_PREFIXES = [
  "",
  "دون نقاش، ",
  "بعد التفكير، ",
  "بسرعة، ",
  "بثقة، ",
  "دون كلام، ",
  "مرة واحدة، ",
  "بهدوء، ",
  "من وجهة نظرك، ",
  "من دون حديث، ",
  "الآن، ",
  "أخيرًا، ",
]

const PROMPTS = [...new Set(PROMPT_SUBJECTS.flatMap((subject) =>
  PROMPT_PREFIXES.map((prefix) => `${prefix}أشروا إلى الشخص الذي ${subject}.`)
))]

function shuffle(items) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1)
    ;[result[index], result[swapIndex]] = [result[swapIndex], result[index]]
  }
  return result
}

function createPromptDeck(prompts = PROMPTS) {
  if (!Array.isArray(prompts) || prompts.length === 0 || prompts.some((prompt) => typeof prompt !== "string" || !prompt.trim())) {
    throw new Error("The prompt deck must contain non-empty questions.")
  }
  if (new Set(prompts).size !== prompts.length) {
    throw new Error("The prompt deck must not contain duplicate questions.")
  }

  let remaining = shuffle(prompts)
  return {
    draw(count) {
      if (!Number.isInteger(count) || count < 0 || count > prompts.length) {
        throw new Error("The number of questions to draw must fit the prompt deck.")
      }

      const selected = []
      const deferred = []
      while (selected.length < count) {
        if (remaining.length === 0) remaining = shuffle(prompts)
        const prompt = remaining.shift()
        if (selected.includes(prompt)) deferred.push(prompt)
        else selected.push(prompt)
      }
      remaining.unshift(...deferred)
      return selected
    },
  }
}

function createMatch(players, { actorId, prompts = shuffle(PROMPTS).slice(0, MAX_ROUNDS) } = {}) {
  if (!Array.isArray(players) || players.length < 3 || players.length > MAX_PLAYERS) {
    throw new Error(`The match needs between 3 and ${MAX_PLAYERS} players.`)
  }
  if (!Array.isArray(prompts) || prompts.length < MAX_ROUNDS || new Set(prompts).size !== prompts.length) {
    throw new Error(`Every match needs ${MAX_ROUNDS} unique questions.`)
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
    prompts,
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

module.exports = { MAX_PLAYERS, MAX_ROUNDS, PROMPTS, advanceRound, beginVoting, castVote, createMatch, createPromptDeck, getPrivateState }
