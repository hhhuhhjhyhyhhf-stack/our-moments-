const { randomInt } = require("node:crypto")

const MAX_ROUNDS = 4
const MAX_PLAYERS = 16
const PROMPT_SUBJECTS = [
  "يتأخر غالبًا عن المواعيد",
  "ينسى الأشياء الصغيرة",
  "يضحك أسرع من الجميع",
  "يفتقد صوته في الفيديوهات",
  "يختار الموسيقى في الرحلة",
  "يلتقط أكثر الصور",
  "يحافظ على سرّ الآخرين",
  "يتحدث بعفوية",
  "يخفي حماسًا كبيرًا للأفلام",
  "يتذكر تفاصيل المواقف",
  "يخطط للأشياء قبل الجميع",
  "يختار دائمًا المكان المناسب",
  "يرسم خرائط الاتجاهات في ذهنه",
  "يملك أقرب إجابة على كل سؤال",
  "يفكر قبل أن يتحدث",
  "يتحدث وهو يتحمس",
  "يحب المفاجآت",
  "يفضل السهر على الصباح",
  "يفضل البحر على الجبل",
  "يفضل الحلوى على الحارة",
  "يريد دائمًا حلوى بعد العشاء",
  "يطلب زيادة من الأكل",
  "يصور الأطباق قبل أكلها",
  "يستعيد نكتة قديمة",
  "يضحك من المفاجآت",
  "يعيد تشغيل الأغنية المفضلة",
  "يرقص في مكان غير متوقع",
  "يملك ذاكرة قوية للأغاني",
  "يتذكر أسماء كل الناس",
  "يساعد الآخرين بصمت",
  "يصل مبكرًا دائمًا",
  "يصل متأخرًا قليلًا",
  "يطلب الماء قبل كل شيء",
  "يرتب الطاولة قبل الجلوس",
  "ينظم الصور قبل أي أحد",
  "يفضل الجو الغائم",
  "يفضل المطر",
  "يفضل الشمس",
  "يحب الجو البارد",
  "يحب الجو الحار",
  "يختار المقعد بالقرب من النافذة",
  "يختار المقعد في وسط المكان",
  "يتحدث مع الجميع",
  "يشعر بالملل بسرعة",
  "يهتم بأدق التفاصيل",
  "يلاحظ تغير النبرة",
  "يفهم الإشارات قبل كلماتها",
  "يحاول تهدئة الأجواء",
  "يضيف مرحًا لأي موقف",
  "يحمل مزاج الجميع",
  "يختار القائد في الرحلة",
  "يختار الخطة البديلة",
  "يتحمل مسؤولية المجموعات",
  "يقرر المكان في آخر لحظة",
  "يتذكر كلمة السر دائمًا",
  "يفتح الباب للجميع",
  "يتبرع بصوته في المسابقات",
  "يتغلب على الخجل سريعًا",
  "يتحدث أمام الأصدقاء بثقة",
  "يخجل أمام الغرباء",
  "يفكر بطريقة إبداعية",
  "يبدأ مشروعًا يوميًا",
  "يمتلك أفكارًا عشوائية",
  "يصنع النكتة المناسبة",
  "يفكر في نهاية القصة",
  "يتوقع المفاجآت",
  "يعرف أسرع طريق",
  "يتذكر عنوان المطعم",
  "يرسم تخطيط المكان",
  "يلتقط لقطة زوايا جميلة",
  "يفضل الصورة الطبيعية",
  "يضحك على اللقطة المكررة",
  "يحفظ أسرار السفر",
  "يستعد مبكرًا للسفر",
  "ينسى حزام السفر",
  "يتفقد حقيبته مرتين",
  "يختار الهدية المناسبة",
  "يبحث عن التذكار",
  "يرسم بطاقة تهنئة",
  "يعطي دفعة للطاقة",
  "ينادي الجميع بلا سبب",
  "يحافظ على الهدوء",
  "يفرح للأحداث البسيطة",
  "يفتتح الحديث",
  "يغلق الحديث بذكاء",
  "يتذكر يوم ميلاد الجميع",
  "يقول عبارات تشجيع",
  "يطلب صورة جماعية",
  "يرفع الجميع للمقابلة",
  "يصنع لحظة مضحكة",
  "يتقمص شخصية شريرة",
  "يتقمص شخصية بطلة",
  "يمثل شخصية رئيسية",
  "يمثل شخصًا نسي اسمه",
  "يمثل شخصًا سمع خبرًا مفاجئًا",
  "يمثل شخصًا فاز بالجائزة",
  "يمثل شخصًا دخل اختبارًا فجأة",
  "يمثل شخصًا رأى حبيبته",
  "يمثل شخصًا يختبئ من المطر",
  "يمثل شخصًا فقد هاتفه",
  "يمثل شخصًا تذكّر موعدًا مهمًا",
]

const PROMPT_TEMPLATES = [
  (subject) => `أشيروا إلى الشخص الذي ${subject}.`,
  (subject) => `ارفعوا يد الشخص الذي ${subject}.`,
  (subject) => `قولوا بصوت واحد اسم الشخص الذي ${subject}.`,
  (subject) => `مثّلوا بوجوهكم شخصًا ${subject}.`,
  (subject) => `من يعتقدون أنه ${subject}؟ اطلبوا منه التقاط ضحكة من الجميع.`,
  (subject) => `ابتسموا للشخص الذي ${subject}.`,
  (subject) => `اغمزوا مرة واحدة للشخص الذي تظنون أنه ${subject}.`,
  (subject) => `صفقوا للشخص الذي ${subject}.`,
  (subject) => `ارسموا بيدكم إشارة تعني الشخص الذي ${subject}.`,
  (subject) => `اختروا واحدًا دون كلام؛ الشخص الذي تظنون أنه ${subject}.`,
  (subject) => `حركوا رؤوسكم نحو الشخص الذي ${subject}.`,
  (subject) => `تخيلوا أن الشخص الذي ${subject} هو بطل الموقف؛ مثّلوا ذلك.`,
]

const PROMPTS = [...new Set(PROMPT_TEMPLATES.flatMap((template) => PROMPT_SUBJECTS.map(template)))]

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
