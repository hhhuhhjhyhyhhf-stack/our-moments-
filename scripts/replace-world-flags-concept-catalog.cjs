const crypto = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = path.resolve(__dirname, "..")
const CONCEPT_PATH = path.join(ROOT, "server", "challenge-concept-catalog.json")
const SOURCE_PATH = path.join(ROOT, "server", "world-flags-source.json")
const REPORT_PATH = path.join(ROOT, "server", "world-flags-replacement-report.json")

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

function conceptId(answer) {
  const key = `أعلام الدول|${normalizeArabic(answer)}`
  return `concept_${crypto.createHash("sha256").update(key).digest("hex").slice(0, 24)}`
}

async function imageAvailable(url) {
  const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!response) return false
  const contentType = response.headers.get("content-type") || ""
  return response.ok && contentType.startsWith("image/")
}

async function main() {
  const conceptCatalog = JSON.parse(fs.readFileSync(CONCEPT_PATH, "utf8"))
  const sourceCatalog = JSON.parse(fs.readFileSync(SOURCE_PATH, "utf8"))

  const replacements = []
  const seenImageUrls = new Set()
  for (const record of sourceCatalog.records) {
    if (!await imageAvailable(record.imageUrl)) continue
    if (seenImageUrls.has(record.imageUrl)) {
      const existing = replacements.find((concept) =>
        concept.officialImage.imageUrl === record.imageUrl,
      )
      if (existing && !existing.alternativesAr.includes(record.primaryAnswerAr)) {
        existing.alternativesAr.push(record.primaryAnswerAr)
      }
      continue
    }
    seenImageUrls.add(record.imageUrl)
    replacements.push({
      conceptId: conceptId(record.primaryAnswerAr),
      category: "أعلام الدول",
      primaryAnswerAr: record.primaryAnswerAr,
      alternativesAr: [record.primaryAnswerAr],
      alternativeNamesEn: [],
      verificationStatus: "pending",
      approvalStatus: "pending",
      sourceName: "Dewall worldFlags",
      sourceUrl: record.sourceUrl,
      creator: null,
      license: "License not explicitly stated",
      licenseUrl: null,
      attribution: "Dewall worldFlags page",
      officialImage: {
        imageUrl: record.imageUrl,
        originalUrl: record.imageUrl,
        archived: false,
      },
    })
  }

  const previousCount = conceptCatalog.categories?.["أعلام الدول"]?.length || 0
  conceptCatalog.categories["أعلام الدول"] = replacements

  const categoryCounts = {}
  let verifiedApprovedConcepts = 0
  for (const [category, concepts] of Object.entries(conceptCatalog.categories || {})) {
    const approved = concepts.filter((concept) =>
      concept.verificationStatus === "approved"
      && concept.approvalStatus === "approved"
      && typeof concept.officialImage?.imageUrl === "string"
      && concept.officialImage.imageUrl.startsWith("https://"),
    )
    categoryCounts[category] = approved.length
    verifiedApprovedConcepts += approved.length
  }

  conceptCatalog.verifiedApprovedConcepts = verifiedApprovedConcepts
  conceptCatalog.remainingConceptsTo5000 = Math.max(0, 5000 - verifiedApprovedConcepts)
  conceptCatalog.categoryCounts = categoryCounts
  conceptCatalog.duplicateRecordsSkipped = (conceptCatalog.duplicateRecordsSkipped || 0) + previousCount
  conceptCatalog.worldFlagsReplacement = {
    sourceUrl: sourceCatalog.sourceUrl,
    extractedFlags: sourceCatalog.extractedFlags,
    previousFlagConceptsRemoved: previousCount,
    replacementFlagsPending: replacements.length,
    replacementFlagsApproved: 0,
  }

  fs.writeFileSync(CONCEPT_PATH, JSON.stringify(conceptCatalog, null, 2), "utf8")
  fs.writeFileSync(REPORT_PATH, JSON.stringify({
    sourceUrl: sourceCatalog.sourceUrl,
    extractedFlags: sourceCatalog.extractedFlags,
    previousFlagConceptsRemoved: previousCount,
    replacementFlagsPending: replacements.length,
    replacementFlagsApproved: 0,
    verifiedApprovedConcepts,
    remainingConceptsTo5000: conceptCatalog.remainingConceptsTo5000,
  }, null, 2), "utf8")

  console.log(JSON.stringify({
    previousFlagConceptsRemoved: previousCount,
    replacementFlagsApproved: replacements.length,
    verifiedApprovedConcepts,
  }))
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
