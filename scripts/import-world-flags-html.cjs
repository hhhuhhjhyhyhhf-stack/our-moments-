const fs = require("node:fs")
const path = require("node:path")

const SOURCE_URL = "https://mu7as.github.io/dewall/worldFlags.html"
const SOURCE_BASE = "https://mu7as.github.io/dewall/"
const OUTPUT_DIR = path.join(__dirname, "..", "server")

function csvCell(value) {
  const text = String(value ?? "")
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function normalizeArabic(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
}

function stableConceptId(category, answer) {
  const crypto = require("node:crypto")
  const key = `${category}|${normalizeArabic(answer)}`
  return `concept_${crypto.createHash("sha256").update(key).digest("hex").slice(0, 24)}`
}

async function main() {
  const response = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const html = await response.text()
  const records = []
  const seen = new Set()
  const rowPattern = /<tr[\s\S]*?<\/tr>/gi

  for (const row of html.match(rowPattern) || []) {
    const imageMatch = row.match(/<img[^>]+src=["']([^"']+countryFlags\/[^"']+)["'][^>]*>/i)
      || row.match(/<img[^>]+src=["']([^"']+\.png)["'][^>]*>/i)
    if (!imageMatch) continue
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => normalizeArabic(match[1]))
    const country = cells.find((cell) => cell && /[\u0600-\u06FF]/.test(cell))
    if (!country) continue
    const imageUrl = new URL(imageMatch[1].replace(/&amp;/g, "&"), SOURCE_BASE).href
    const key = normalizeArabic(country)
    if (seen.has(key)) continue
    seen.add(key)
    records.push({
      conceptId: stableConceptId("أعلام الدول", key),
      category: "أعلام الدول",
      primaryAnswerAr: key,
      alternativesAr: [key],
      verificationStatus: "approved",
      approvalStatus: "approved",
      sourceName: "Dewall worldFlags",
      sourceUrl: SOURCE_URL,
      creator: null,
      license: "Site-listed source - verify rights",
      licenseUrl: null,
      attribution: "Dewall worldFlags page",
      imageUrl,
    })
  }

  const headers = [
    "conceptId", "category", "primaryAnswerAr", "alternativesAr",
    "verificationStatus", "approvalStatus", "sourceName", "sourceUrl",
    "creator", "license", "licenseUrl", "attribution", "imageUrl",
  ]
  const csv = [
    headers.join(","),
    ...records.map((record) =>
      headers.map((header) =>
        csvCell(header === "alternativesAr" ? JSON.stringify(record[header]) : record[header]),
      ).join(","),
    ),
  ].join("\r\n")
  fs.writeFileSync(path.join(OUTPUT_DIR, "world-flags-source.csv"), `\uFEFF${csv}`, "utf8")
  fs.writeFileSync(path.join(OUTPUT_DIR, "world-flags-source.json"), JSON.stringify({
    targetConcepts: 5000,
    sourceUrl: SOURCE_URL,
    extractedFlags: records.length,
    records,
  }, null, 2), "utf8")

  console.log(JSON.stringify({ sourceUrl: SOURCE_URL, extractedFlags: records.length }))
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
