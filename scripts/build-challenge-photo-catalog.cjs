const fs = require("node:fs/promises")
const path = require("node:path")
const searchTerms = require("./challenge-photo-search-terms.json")
const {
  CHALLENGE_CATEGORIES,
  ITEM_DECK,
} = require("../server/dominion-server.cjs")

const OUTPUT_PATH = path.join(__dirname, "..", "server", "challenge-photo-catalog.json")
const PARTIAL_PATH = `${OUTPUT_PATH}.partial`
const LICENSES = "cc0,by,by-sa"
const PAGE_SIZE = 20
const PER_CATEGORY_REQUEST_BUDGET = 125
const FLAG_REQUEST_BUDGET = 125
const TOTAL_REQUEST_BUDGET = 980
const REQUEST_GAP_MS = 720
const MAX_RETRIES = 6
const STOP_WORDS = new Set([
  "a", "an", "animal", "animals", "and", "bird", "birds", "clothes", "clothing", "film", "films",
  "food", "foods", "fruit", "fruits", "game", "games", "movie", "movies", "of", "picture", "photo",
  "image", "profession", "professions", "series", "sport", "sports", "television", "the", "tool", "tools",
  "transport", "tv", "vehicle", "vegetable", "vegetables", "view", "with", "beautiful", "toy",
])
const FLAG_TITLE_BLOCKLIST = new Set([
  "aboriginal", "association", "club", "communist", "football", "heart", "icon", "indigenous", "logo",
  "memorial", "movement", "nuvola", "organization", "party", "pride", "protest", "soccer", "sticker",
  "team", "transparent", "union",
])
const NON_PHOTO_TITLE_BLOCKLIST = new Set([
  "cartoon", "clipart", "diagram", "drawing", "emoji", "graphic", "icon", "illustration",
  "illustrated", "logo", "painting", "poster", "sketch", "sticker", "svg", "vector",
])
const SUPPLEMENTAL_TERMS = {
  "المهن": {
    "طبيب": "physician",
    "مهندس": "civil engineer",
    "رائد فضاء": "astronaut",
    "رجل إطفاء": "firefighter",
    "شرطي": "police officer",
    "معلم": "school teacher",
    "قاضٍ": "judge in court",
    "مزارع": "farm worker",
    "طيار": "airline pilot",
    "بحار": "sailor at sea",
    "مصور": "professional photographer",
    "صحفي": "news reporter",
    "مذيع": "radio host",
    "كيميائي": "chemistry lab scientist",
    "نحال": "beekeeping beekeeper",
    "نجار": "woodworker carpenter",
    "سائق": "truck driver",
    "طباخ": "professional chef",
    "خباز": "bread baker",
    "رسام": "house painter",
  },
  "الأطعمة": {
    "بيتزا": "pizza slice",
    "كسكس": "Moroccan couscous",
    "شاورما": "shawarma sandwich",
    "كفتة": "kofta kebab",
    "طاجين": "Moroccan tagine",
    "محاجب": "mahjouba Algerian pancake",
    "دولمة": "stuffed dolma",
    "رشتة": "rechta Algerian noodles",
    "مكرونة": "pasta plate",
    "رز": "cooked rice",
    "فلافل": "falafel balls",
    "شخشوخة": "chakhchoukha Algerian dish",
    "سمبوسة": "samosa pastry",
    "مسمن": "msemen flatbread",
    "بغرير": "baghrir pancake",
    "مقروط": "makroud pastry",
    "بقلاوة": "baklava pastry",
  },
  "الحرف والأدوات": {
    "مفك براغي": "screwdriver",
    "مفتاح إنجليزي": "adjustable spanner",
    "منشار": "hand saw",
    "كماشة": "hand pliers",
    "مسطرة": "measuring ruler",
    "فرجار": "calipers measuring",
    "شنيور": "electric drill",
    "مكواة لحام": "soldering iron",
    "طائرة نجارة": "woodworking plane",
    "مجرفة": "garden shovel",
    "مكنسة": "broom sweeping",
    "مصباح يدوي": "handheld flashlight",
  },
  "الملابس": {
    "قميص": "dress shirt",
    "بنطال": "trousers pants",
    "فستان": "woman dress",
    "حذاء رياضي": "running sneakers",
    "جاكيت": "winter jacket",
    "معطف": "winter coat",
    "جورب": "pair of socks",
    "قفاز": "winter gloves",
    "ملابس سباحة": "swimming swimsuit",
    "حجاب": "hijab headscarf",
    "حذاء طويل": "leather boots",
    "شال": "wool shawl",
    "بدلة": "business suit",
    "تنورة": "skirt clothing",
  },
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function tokens(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token && !STOP_WORDS.has(token))
}

function isRelevant(result, category, term, answer) {
  const metadata = [
    result.title,
    result.description,
    ...(result.tags || []).map((tag) => tag.name),
  ].join(" ")
  const searchable = new Set(tokens(metadata))
  const expected = [...new Set(tokens(term))]
  if (!expected.length) return false

  if (category !== "أعلام الدول" && tokens(result.title).some((token) => NON_PHOTO_TITLE_BLOCKLIST.has(token))) {
    return false
  }

  if (category === "أعلام الدول") {
    const titleTokens = new Set(tokens(result.title))
    const countryTokens = expected.filter((token) => token !== "flag")
    if (
      !expected.includes("flag")
      || (!titleTokens.has("flag") && !titleTokens.has("flags"))
      || !countryTokens.every((token) => titleTokens.has(token))
      || [...titleTokens].some((token) => FLAG_TITLE_BLOCKLIST.has(token))
    ) {
      return false
    }

    return !Object.entries(searchTerms["أعلام الدول"]).some(([answerKey, otherTerm]) => {
      if (answerKey === answer) return false
      const otherCountry = tokens(otherTerm).filter((token) => token !== "flag")
      return otherCountry.length > 0 && otherCountry.every((token) => titleTokens.has(token))
    })
  }

  const matched = expected.filter((token) => searchable.has(token))
  return matched.length >= Math.max(1, Math.ceil(expected.length * 0.6))
}

function usableImage(result) {
  const license = String(result.license || "").toLowerCase()
  return typeof result.id === "string"
    && /^[0-9a-f-]{36}$/i.test(result.id)
    && typeof result.thumbnail === "string"
    && result.thumbnail.startsWith(`https://api.openverse.org/v1/images/${result.id}/thumb/`)
    && typeof result.url === "string"
    && result.url.startsWith("https://")
    && ["cc0", "by", "by-sa"].includes(license)
    && (license === "cc0" || (typeof result.creator === "string" && result.creator.trim().length > 0))
    && typeof result.license_url === "string"
    && result.license_url.startsWith("https://")
    && typeof result.foreign_landing_url === "string"
    && result.foreign_landing_url.startsWith("https://")
}

function thumbnailUrl(photo) {
  const original = new URL(photo.originalUrl || photo.url)
  if (original.hostname === "upload.wikimedia.org") {
    const filename = decodeURIComponent(original.pathname.split("/").pop())
    return `https://commons.wikimedia.org/w/thumb.php?${new URLSearchParams({ f: filename, w: "1280" })}`
  }
  if (original.hostname === "ids.si.edu") return original.href
  return photo.image || photo.thumbnail
}

async function directImageAvailable(photo) {
  const hostname = new URL(photo.image).hostname
  if (!["commons.wikimedia.org", "ids.si.edu"].includes(hostname)) return true
  const isSmithsonian = hostname === "ids.si.edu"
  const response = await fetch(photo.image, {
    method: isSmithsonian ? "GET" : "HEAD",
    headers: isSmithsonian ? { Range: "bytes=0-0" } : undefined,
    signal: AbortSignal.timeout(20000),
  }).catch((error) => {
    if (error?.name === "TimeoutError") {
      console.warn(`Skipping image ${photo.id}: source verification timed out.`)
      return null
    }
    throw error
  })
  if (!response) return false
  const contentType = response.headers.get("content-type") || ""
  await response.body?.cancel()
  return response.ok && contentType.startsWith("image/")
}

async function fetchPage(query, page) {
  const params = new URLSearchParams({
    q: query,
    license: LICENSES,
    page_size: String(PAGE_SIZE),
    page: String(page),
  })
  const url = `https://api.openverse.org/v1/images/?${params}`

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    await pause(REQUEST_GAP_MS)
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "OurMomentsChallenge/1.0 (licensed image catalog)",
      },
      signal: AbortSignal.timeout(20000),
    })

    if (response.status === 429 || response.status >= 500) {
      if (attempt === MAX_RETRIES) {
        throw new Error(`Openverse returned ${response.status} for "${query}" page ${page}.`)
      }
      const retryAfter = Number(response.headers.get("retry-after"))
      await pause(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * (attempt + 1))
      continue
    }

    if (page > 1 && [400, 404].includes(response.status)) return { results: [] }
    if (!response.ok) {
      throw new Error(`Openverse returned ${response.status} for "${query}" page ${page}.`)
    }

    return response.json()
  }
}

function makeSearchQueue(category, answerTerms, budget, firstPage = 1, useSupplements = false, previousPages = {}) {
  const queries = Object.entries(answerTerms)
    .filter(([answer, term]) => ITEM_DECK[category].some((item) => item.answer === answer) && term)
    .map(([answer, term]) => {
      const key = JSON.stringify([answer, term])
      return { answer, term, key, page: previousPages[key] || firstPage, maxPage: 12, pageCount: 0, pageLimit: 5 }
    })
  if (useSupplements) {
    for (const [answer, term] of Object.entries(SUPPLEMENTAL_TERMS[category] || {})) {
      if (!ITEM_DECK[category].some((item) => item.answer === answer) || !term || term === answerTerms[answer]) continue
      const key = JSON.stringify([answer, term])
      queries.push({ answer, term, key, page: previousPages[key] || 1, maxPage: 12, pageCount: 0, pageLimit: 2 })
    }
    for (const [answer, term] of Object.entries(answerTerms)) {
      const simpleTerm = tokens(term).join(" ")
      if (
        ITEM_DECK[category].some((item) => item.answer === answer)
        && simpleTerm
        && simpleTerm !== term
      ) {
        const key = JSON.stringify([answer, simpleTerm])
        queries.push({ answer, term: simpleTerm, key, page: previousPages[key] || 1, maxPage: 12, pageCount: 0, pageLimit: 2 })
      }
    }
  }
  const queue = []

  while (queue.length < budget && queries.some((query) => query.page <= query.maxPage && query.pageCount < query.pageLimit)) {
    for (const query of queries) {
      if (queue.length >= budget) break
      if (query.page > query.maxPage || query.pageCount >= query.pageLimit) continue
      queue.push({ ...query })
      query.page += 1
      query.pageCount += 1
    }
  }
  return queue
}

async function main() {
  const resume = process.argv.includes("--resume")
  const previous = resume ? JSON.parse(await fs.readFile(PARTIAL_PATH, "utf8")) : null
  const catalog = previous?.categories || {}
  const searchProgress = previous?.searchProgress || {}
  let totalRequests = previous?.totalRequests || 0
  const requestDate = new Date().toISOString().slice(0, 10)
  const previousRequestDate = previous?.requestDate || previous?.generatedAt?.slice(0, 10)
  let requestsUsedToday = previousRequestDate === requestDate
    ? (previous?.requestsUsedToday ?? totalRequests)
    : 0

  const categories = resume
    ? [...CHALLENGE_CATEGORIES].sort((a, b) => (catalog[a]?.length || 0) - (catalog[b]?.length || 0))
    : CHALLENGE_CATEGORIES

  for (const category of categories) {
    const terms = searchTerms[category] || {}
    let existing = catalog[category] || []
    if (resume) {
      existing = existing.filter((photo) => photo.license === "CC0"
        || (photo.creator && photo.creator !== "Unknown creator" && photo.licenseUrl?.startsWith("https://")))
      if (category !== "أعلام الدول") {
        existing = existing.filter((photo) => !tokens(photo.title).some((token) => NON_PHOTO_TITLE_BLOCKLIST.has(token)))
      }
      if (category === "أعلام الدول") {
        existing = existing.filter((photo) => isRelevant(photo, category, terms[photo.answer], photo.answer))
      }
      existing = existing.map((photo) => ({ ...photo, image: thumbnailUrl(photo) }))
      catalog[category] = existing
    }
    if (existing.length >= 1000) continue
    const requestCap = category === "أعلام الدول" ? FLAG_REQUEST_BUDGET : PER_CATEGORY_REQUEST_BUDGET
    const estimatedRequests = Math.max(1, Math.ceil((1000 - existing.length) / 5))
    const budget = Math.min(requestCap, estimatedRequests)
    const remainingBudget = Math.max(0, Math.min(budget, TOTAL_REQUEST_BUDGET - requestsUsedToday))
    const categoryProgress = { ...(searchProgress[category] || {}) }
    const firstPage = resume
      ? (category === "أعلام الدول" ? 2 : (Object.keys(categoryProgress).length ? 4 : 5))
      : 1
    const queue = makeSearchQueue(category, terms, remainingBudget, firstPage, resume, categoryProgress)
    const byId = new Map(existing.map((photo) => [photo.id, photo]))
    const byUrl = new Set(existing.map((photo) => photo.originalUrl))
    let queriesUsed = 0

    for (const entry of queue) {
      const response = await fetchPage(entry.term, entry.page)
      totalRequests += 1
      requestsUsedToday += 1
      queriesUsed += 1
      categoryProgress[entry.key] = entry.page + 1

      for (const result of response.results || []) {
        if (!usableImage(result) || !isRelevant(result, category, entry.term, entry.answer)) continue
        if (byId.has(result.id) || byUrl.has(result.url)) continue

        const photo = {
          id: result.id,
          answer: entry.answer,
          image: thumbnailUrl(result),
          sourceUrl: result.foreign_landing_url,
          originalUrl: result.url,
          title: result.title || entry.term,
          creator: result.creator || "Unknown creator",
          creatorUrl: result.creator_url || null,
          license: result.license.toUpperCase(),
          licenseVersion: result.license_version || null,
          licenseUrl: result.license_url || null,
          attribution: result.attribution || null,
          source: "Openverse",
        }
        if (!await directImageAvailable(photo)) continue
        byId.set(result.id, photo)
        byUrl.add(result.url)
      }

      if (byId.size >= 1000) break
      if (queriesUsed % 10 === 0) {
        console.log(`${category}: ${byId.size}/1000 unique matches (${queriesUsed}/${queue.length} API requests)`)
      }
    }

    catalog[category] = [...byId.values()].slice(0, 1000)
    searchProgress[category] = categoryProgress
    await fs.writeFile(PARTIAL_PATH, JSON.stringify({
      source: "Openverse",
      allowedLicenses: ["CC0", "CC BY", "CC BY-SA"],
      generatedAt: new Date().toISOString(),
      totalRequests,
      requestDate,
      requestsUsedToday,
      searchProgress,
      categories: catalog,
    }))
    console.log(`${category}: ${catalog[category].length}/1000 curated images from ${queriesUsed} requests`)
  }

  const missing = CHALLENGE_CATEGORIES.filter((category) => catalog[category].length < 1000)
  if (missing.length) {
    throw new Error(`Catalog incomplete for ${missing.map((category) => `${category} (${catalog[category].length})`).join(", ")}. Partial data saved to ${PARTIAL_PATH}.`)
  }

  const document = {
    source: "Openverse",
    allowedLicenses: ["CC0", "CC BY", "CC BY-SA"],
    generatedAt: new Date().toISOString(),
    totalRequests,
    requestDate,
    requestsUsedToday,
    searchProgress,
    categories: catalog,
  }
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(document))
  await fs.unlink(PARTIAL_PATH)
  console.log(`Wrote ${CHALLENGE_CATEGORIES.length * 1000} image records across ${CHALLENGE_CATEGORIES.length} categories.`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
