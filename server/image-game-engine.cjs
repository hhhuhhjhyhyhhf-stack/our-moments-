const MATCH_TIME_MS = 45_000
const IMAGE_CHANGE_PENALTY_MS = 3_000
const TEAMS = ["A", "B"]

function createMatch({ id, categories, teamNames, createdAt = Date.now() }) {
  if (!id || !Array.isArray(categories) || categories.length === 0) {
    throw new Error("A match needs an ID and at least one selected category.")
  }
  return {
    id,
    status: "ready",
    categories: [...new Set(categories)],
    teamNames: { A: teamNames.A, B: teamNames.B },
    startingTeam: null,
    activeTeam: null,
    timersMs: { A: MATCH_TIME_MS, B: MATCH_TIME_MS },
    correctAnswers: { A: 0, B: 0 },
    winnerTeam: null,
    usedImageIds: [],
    history: [],
    currentImage: null,
    createdAt,
    startedAt: null,
    finishedAt: null,
    lastTickAt: null,
  }
}

function drawStartingTeam(match, randomValue) {
  if (match.status !== "ready" || match.startingTeam) {
    throw new Error("The starting team has already been drawn.")
  }
  if (randomValue !== 0 && randomValue !== 1) {
    throw new Error("The random draw value must be either zero or one.")
  }
  match.startingTeam = TEAMS[randomValue]
  return match.startingTeam
}

function recordImage(match, image, action, now) {
  if (!image || typeof image.id !== "string" || !image.id) {
    throw new Error("A verified image is required to continue.")
  }
  if (match.usedImageIds.includes(image.id)) {
    throw new Error("This image has already appeared in this match.")
  }
  match.usedImageIds.push(image.id)
  match.currentImage = image
  match.history.push({
    imageId: image.id,
    sequence: match.history.length + 1,
    action,
    displayedAt: now,
    answerSnapshot: {
      id: image.id,
      categoryId: image.categoryId,
      mainAnswerAr: image.mainAnswerAr,
      alternativeAnswers: image.alternativeAnswers || [],
      descriptionAr: image.descriptionAr || "",
      scientificName: image.scientificName || null,
      locationDetails: image.locationDetails || null,
      imageUrl: image.imageUrl,
      storagePath: image.storagePath || null,
      sourceName: image.sourceName,
      sourceUrl: image.sourceUrl,
      creator: image.creator || null,
      license: image.license,
      licenseUrl: image.licenseUrl || null,
      attribution: image.attribution || null,
    },
  })
}

function finishMatch(match, losingTeam, now) {
  match.status = "finished"
  match.winnerTeam = losingTeam === "A" ? "B" : "A"
  match.timersMs[losingTeam] = 0
  match.finishedAt = now
  match.lastTickAt = null
}

function settleTimer(match, now) {
  if (match.status !== "playing" || match.lastTickAt === null) return
  const elapsed = Math.max(0, now - match.lastTickAt)
  const team = match.activeTeam
  match.timersMs[team] = Math.max(0, match.timersMs[team] - elapsed)
  match.lastTickAt = now
  if (match.timersMs[team] === 0) finishMatch(match, team, now)
}

function startMatch(match, firstImage, now = Date.now()) {
  if (match.status !== "ready" || !match.startingTeam) {
    throw new Error("Draw the starting team before starting the match.")
  }
  if (!firstImage) throw new Error("No approved unused images exist in the selected categories.")
  match.status = "playing"
  match.activeTeam = match.startingTeam
  match.startedAt = now
  match.lastTickAt = now
  recordImage(match, firstImage, "initial", now)
  return match
}

function registerCorrectAnswer(match, nextImage, now = Date.now()) {
  if (match.status !== "playing") throw new Error("The match is not accepting answers.")
  settleTimer(match, now)
  if (match.status !== "playing") return match
  const previousTeam = match.activeTeam
  match.correctAnswers[previousTeam] += 1
  if (!nextImage) {
    match.status = "pool_exhausted"
    match.lastTickAt = null
    return match
  }
  if (match.usedImageIds.includes(nextImage.id)) {
    throw new Error("This image has already appeared in this match.")
  }
  match.activeTeam = previousTeam === "A" ? "B" : "A"
  match.lastTickAt = now
  recordImage(match, nextImage, "correct", now)
  return match
}

function changeImage(match, nextImage, now = Date.now()) {
  if (match.status !== "playing") throw new Error("The match is not accepting image changes.")
  settleTimer(match, now)
  if (match.status !== "playing") return match
  if (!nextImage) {
    match.status = "pool_exhausted"
    match.lastTickAt = null
    return match
  }
  if (match.usedImageIds.includes(nextImage.id)) {
    throw new Error("This image has already appeared in this match.")
  }
  const activeTeam = match.activeTeam
  match.timersMs[activeTeam] = Math.max(0, match.timersMs[activeTeam] - IMAGE_CHANGE_PENALTY_MS)
  if (match.timersMs[activeTeam] === 0) {
    finishMatch(match, activeTeam, now)
    return match
  }
  match.lastTickAt = now
  recordImage(match, nextImage, "change", now)
  return match
}

function pauseMatch(match, now = Date.now()) {
  if (match.status !== "playing") throw new Error("Only an active match can be paused.")
  settleTimer(match, now)
  if (match.status !== "playing") return match
  match.status = "paused"
  match.lastTickAt = null
  return match
}

function resumeMatch(match, now = Date.now()) {
  if (match.status !== "paused") throw new Error("Only a paused match can be resumed.")
  match.status = "playing"
  match.lastTickAt = now
  return match
}

function snapshotForStorage(match) {
  return {
    ...match,
    categories: [...match.categories],
    usedImageIds: [...match.usedImageIds],
    history: match.history.map((entry) => ({ ...entry, answerSnapshot: { ...entry.answerSnapshot } })),
  }
}

function snapshotForViewer(match, viewerRole) {
  const image = match.currentImage
  const publicImage = image && {
    id: image.id,
    categoryId: image.categoryId,
    imageUrl: image.imageUrl,
    sourceName: image.sourceName,
    sourceUrl: image.sourceUrl,
    creator: image.creator || null,
    license: image.license,
    licenseUrl: image.licenseUrl || null,
    attribution: image.attribution || null,
  }
  return {
    id: match.id,
    status: match.status,
    categories: [...match.categories],
    teamNames: { ...match.teamNames },
    startingTeam: match.startingTeam,
    activeTeam: match.activeTeam,
    timersMs: { ...match.timersMs },
    correctAnswers: { ...match.correctAnswers },
    winnerTeam: match.winnerTeam,
    imageCount: match.history.length,
    currentImage: publicImage && viewerRole === "host"
      ? { ...publicImage, answer: { ...match.history.at(-1).answerSnapshot } }
      : publicImage,
    history: viewerRole === "host"
      ? match.history.map((entry) => ({ ...entry, answerSnapshot: { ...entry.answerSnapshot } }))
      : undefined,
    createdAt: match.createdAt,
    startedAt: match.startedAt,
    finishedAt: match.finishedAt,
  }
}

module.exports = {
  IMAGE_CHANGE_PENALTY_MS,
  MATCH_TIME_MS,
  changeImage,
  createMatch,
  drawStartingTeam,
  pauseMatch,
  registerCorrectAnswer,
  resumeMatch,
  settleTimer,
  snapshotForStorage,
  snapshotForViewer,
  startMatch,
}
