const crypto = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = path.resolve(__dirname, "..")
const CONCEPT_PATH = path.join(ROOT, "server", "challenge-concept-catalog.json")
const FLAGS_PATH = path.join(ROOT, "server", "world-flags-source.json")
const OUTPUT_PATH = path.join(ROOT, "server", "challenge-flag-review-candidates.json")

function normalize(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[ـًٌٍَُِّْ]/g, "")
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
}

function conceptId(category, answer) {
  const key = `${category}|${normalize(answer)}`
  return `concept_${crypto.createHash("sha256").update(key).digest("hex").slice(0, 24)}`
}

function main() {
  const conceptCatalog = JSON.parse(fs.readFileSync(CONCEPT_PATH, "utf8"))
  const sourceCatalog = JSON.parse(fs.readFileSync(FLAGS_PATH, "utf8"))
  const existing = new Map()
  for (const concept of conceptCatalog.categories?.["أعلام الدول"] || []) {
    existing.set(normalize(concept.primaryAnswerAr), concept)
  }

  const candidates = []
  let duplicates = 0
  let newConcepts = 0
  for (const record of sourceCatalog.records) {
    const normalizedAnswer = normalize(record.primaryAnswerAr)
    if (existing.has(normalizedAnswer)) {
      duplicates += 1
      continue
    }
    newConcepts += 1
    candidates.push({
      conceptId: conceptId("أعلام الدول", record.primaryAnswerAr),
      category: "أعلام الدول",
      primaryAnswerAr: record.primaryAnswerAr,
      alternativesAr: [record.primaryAnswerAr],
      verificationStatus: "pending",
      approvalStatus: "pending",
      licenseVerificationStatus: "needs_verification",
      sourceName: record.sourceName,
      sourceUrl: record.sourceUrl,
      creator: null,
      license: null,
      licenseUrl: null,
      attribution: record.attribution,
      officialImage: {
        imageUrl: record.imageUrl,
        originalUrl: record.imageUrl,
        archived: false,
      },
    })
  }

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify({
    sourceUrl: sourceCatalog.sourceUrl,
    extractedFlags: sourceCatalog.extractedFlags,
    existingDuplicatesSkipped: duplicates,
    newFlagCandidatesPending: newConcepts,
    candidates,
  }, null, 2), "utf8")

  console.log(JSON.stringify({
    extractedFlags: sourceCatalog.extractedFlags,
    existingDuplicatesSkipped: duplicates,
    newFlagCandidatesPending: newConcepts,
  }))
}

main()
