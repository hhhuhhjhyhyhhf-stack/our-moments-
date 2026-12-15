const crypto = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = path.resolve(__dirname, "..")
const CATALOG_PATH = path.join(ROOT, "server", "challenge-photo-catalog.json")
const OUTPUT_PATH = path.join(ROOT, "server", "challenge-concept-catalog.json")
const TERMS_PATH = path.join(ROOT, "scripts", "challenge-photo-search-terms.json")
const TARGET = 5000

function normalizeArabic(value) {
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

function conceptKey(category, answer) {
  return `${category}|${normalizeArabic(answer)}`
}

function conceptId(category, answer) {
  return `concept_${crypto.createHash("sha256").update(conceptKey(category, answer)).digest("hex").slice(0, 24)}`
}

function isOfficialCandidate(item) {
  return typeof item?.image === "string"
    && item.image.startsWith("https://")
    && typeof item?.sourceUrl === "string"
    && item.sourceUrl.startsWith("https://")
    && typeof item?.license === "string"
    && item.license.trim().length > 0
}

function main() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"))
  let terms = {}
  if (fs.existsSync(TERMS_PATH)) {
    terms = JSON.parse(fs.readFileSync(TERMS_PATH, "utf8"))
  }

  const concepts = new Map()
  const duplicateRecords = []

  for (const [category, photos] of Object.entries(catalog.categories || {})) {
    for (const photo of photos) {
      const answer = String(photo.answer || "").trim()
      if (!answer || !isOfficialCandidate(photo)) continue
      const key = conceptKey(category, answer)
      if (concepts.has(key)) {
        duplicateRecords.push({ category, answer, skippedImage: photo.image })
        continue
      }
      const englishName = terms[category]?.[answer] || ""
      concepts.set(key, {
        conceptId: conceptId(category, answer),
        category,
        primaryAnswerAr: answer,
        alternativesAr: [answer],
        alternativeNamesEn: englishName ? [englishName] : [],
        verificationStatus: "approved",
        approvalStatus: "approved",
        sourceName: "Openverse",
        sourceUrl: photo.sourceUrl,
        creator: photo.creator || null,
        license: photo.license,
        licenseUrl: photo.licenseUrl || null,
        attribution: photo.attribution || null,
        officialImage: {
          imageUrl: photo.image,
          originalUrl: photo.originalUrl || null,
          archived: false,
        },
      })
    }
  }

  const categoryCounts = {}
  for (const concept of concepts.values()) {
    categoryCounts[concept.category] = (categoryCounts[concept.category] || 0) + 1
  }

  const output = {
    targetConcepts: TARGET,
    verifiedApprovedConcepts: concepts.size,
    remainingConceptsTo5000: Math.max(0, TARGET - concepts.size),
    duplicateRecordsSkipped: duplicateRecords.length,
    categories: Object.fromEntries(
      [...concepts.entries()].reduce((result, [key, concept]) => {
        if (!result.some(([category]) => category === concept.category)) result.push([concept.category, []])
        result.find(([category]) => category === concept.category)[1].push(concept)
        return result
      }, []),
    ),
    categoryCounts,
  }

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2), "utf8")
  fs.writeFileSync(
    path.join(ROOT, "server", "challenge-concept-build-report.json"),
    JSON.stringify({
      targetConcepts: TARGET,
      verifiedApprovedConcepts: concepts.size,
      remainingConceptsTo5000: Math.max(0, TARGET - concepts.size),
      duplicateRecordsSkipped: duplicateRecords.length,
      categoryCounts,
      duplicateExamples: duplicateRecords.slice(0, 100),
    }, null, 2),
    "utf8",
  )

  console.log(JSON.stringify({
    targetConcepts: TARGET,
    verifiedApprovedConcepts: concepts.size,
    remainingConceptsTo5000: Math.max(0, TARGET - concepts.size),
    duplicateRecordsSkipped: duplicateRecords.length,
  }))
}

main()
