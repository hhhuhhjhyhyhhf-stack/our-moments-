const fs = require("node:fs")
const path = require("node:path")

const CATALOG_PATH = path.join(__dirname, "..", "server", "challenge-photo-catalog.json")
const OUTPUT_PATH = path.join(__dirname, "..", "server", "challenge-photo-catalog-hd.json")

function highResolutionUrl(photo) {
  if (typeof photo.originalUrl !== "string" || !photo.originalUrl.startsWith("https://")) {
    return photo.image
  }
  const original = new URL(photo.originalUrl)
  if (original.hostname === "upload.wikimedia.org") {
    const filename = decodeURIComponent(original.pathname.split("/").pop())
    return `https://commons.wikimedia.org/w/thumb.php?${new URLSearchParams({ f: filename, w: "1280" })}`
  }
  if (original.hostname === "ids.si.edu") return photo.originalUrl
  return photo.originalUrl
}

async function verifyImage(url) {
  const response = await fetch(url, {
    method: "GET",
    headers: { Range: "bytes=0-65535" },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null)
  if (!response) return false
  const contentType = response.headers.get("content-type") || ""
  await response.body?.cancel()
  return response.ok && contentType.startsWith("image/")
}

async function main() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"))
  const upgraded = { ...catalog, generatedAt: new Date().toISOString(), resolution: "1280px-or-original", categories: {} }
  let converted = 0

  for (const [category, photos] of Object.entries(catalog.categories || {})) {
    const accepted = []
    for (const photo of photos) {
      const image = highResolutionUrl(photo)
      accepted.push({ ...photo, image })
      converted += 1
    }
    upgraded.categories[category] = accepted
  }

  fs.writeFileSync(CATALOG_PATH, JSON.stringify(upgraded), "utf8")
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(upgraded, null, 2), "utf8")
  console.log(JSON.stringify({ converted, output: CATALOG_PATH, backupCopy: OUTPUT_PATH }))
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
