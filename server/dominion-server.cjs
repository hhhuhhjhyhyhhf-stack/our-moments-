const { randomBytes, randomUUID } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")
const { WebSocketServer } = require("ws")

const rooms = new Map()
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const ALL_CHALLENGE_CATEGORIES = [
  "أعلام الدول",
  "الحيوانات",
  "الفواكه",
  "الخضروات",
  "ماركات السيارات",
  "وسائل النقل",
  "الرياضات",
  "شخصيات كرتونية",
  "أشهر المباني",
  "الأطعمة",
  "الحرف والأدوات",
  "الطيور",
  "الكائنات البحرية",
  "الملابس",
  "الألعاب",
  "الأفلام والمسلسلات",
  "المهن",
  "أسماء العطور",
  "ماركات عالمية",
]

const DEFAULT_TEAM_DURATION_SECONDS = 45
const MIN_TEAM_DURATION_SECONDS = 15
const MAX_TEAM_DURATION_SECONDS = 180
const TEAM_DURATION_STEP_SECONDS = 15

function getTeamDurationSeconds(value) {
  if (value === undefined) return DEFAULT_TEAM_DURATION_SECONDS
  if (
    !Number.isInteger(value)
    || value < MIN_TEAM_DURATION_SECONDS
    || value > MAX_TEAM_DURATION_SECONDS
    || value % TEAM_DURATION_STEP_SECONDS !== 0
  ) {
    throw new Error("مدة الفريق يجب أن تكون من 15 إلى 180 ثانية وبزيادات 15 ثانية.")
  }
  return value
}

function svgData(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const REAL_PHOTOS = {
  "🦁": "https://images.unsplash.com/photo-1546182990-dffeafbe841d?auto=format&fit=crop&w=800&q=82",
  "🐘": "https://images.unsplash.com/photo-1557050543-4d5f4e07ef46?auto=format&fit=crop&w=800&q=82",
  "🦒": "https://images.unsplash.com/photo-1557050543-4d5f4e07ef46?auto=format&fit=crop&w=800&q=82",
  "🐵": "https://images.unsplash.com/photo-1540573133985-87b6da6d54a9?auto=format&fit=crop&w=800&q=82",
  "🐻": "https://images.unsplash.com/photo-1568162603664-fcd658421851?auto=format&fit=crop&w=800&q=82",
  "🦜": "https://images.unsplash.com/photo-1552727451-6f5671e14d83?auto=format&fit=crop&w=800&q=82",
  "🐅": "https://images.unsplash.com/photo-1561731216-c3a4d99437d5?auto=format&fit=crop&w=800&q=82",
  "🐼": "https://images.unsplash.com/photo-1566489564594-f2163930c034?auto=format&fit=crop&w=800&q=82",
  "🍎": "https://images.unsplash.com/photo-1568702846914-96b305d2aaeb?auto=format&fit=crop&w=800&q=82",
  "🍌": "https://images.unsplash.com/photo-1603833665858-e61d17a86224?auto=format&fit=crop&w=800&q=82",
  "🍊": "https://images.unsplash.com/photo-1547514701-42782101795e?auto=format&fit=crop&w=800&q=82",
  "🍉": "https://images.unsplash.com/photo-1589984662646-e7b2e4962f18?auto=format&fit=crop&w=800&q=82",
  "🍓": "https://images.unsplash.com/photo-1464965911861-746a04b4bca6?auto=format&fit=crop&w=800&q=82",
  "🥕": "https://images.unsplash.com/photo-1447175008436-054170c2e979?auto=format&fit=crop&w=800&q=82",
  "🍅": "https://images.unsplash.com/photo-1568702846914-96b305d2aaeb?auto=format&fit=crop&w=800&q=82",
  "🍆": "https://images.unsplash.com/photo-1615484477778-ca3b77940c25?auto=format&fit=crop&w=800&q=82",
  "🚗": "https://images.unsplash.com/photo-1494976388531-d1058494cdd8?auto=format&fit=crop&w=800&q=82",
  "🚌": "https://images.unsplash.com/photo-1544620347-c4fd4a3d5957?auto=format&fit=crop&w=800&q=82",
  "🚆": "https://images.unsplash.com/photo-1474487548417-781cb71495f3?auto=format&fit=crop&w=800&q=82",
  "✈️": "https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=800&q=82",
  "🚲": "https://images.unsplash.com/photo-1485965120184-e220f721d03e?auto=format&fit=crop&w=800&q=82",
  "🚢": "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=800&q=82",
  "🏍️": "https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=800&q=82",
  "🚁": "https://images.unsplash.com/photo-1540962351504-03099e0a754b?auto=format&fit=crop&w=800&q=82",
  "⚽": "https://images.unsplash.com/photo-1579952363873-27f3bade9f55?auto=format&fit=crop&w=800&q=82",
  "🏀": "https://images.unsplash.com/photo-1546519638-68e109498ffc?auto=format&fit=crop&w=800&q=82",
  "🎾": "https://images.unsplash.com/photo-1554068865-24cecd4e34b8?auto=format&fit=crop&w=800&q=82",
  "🏊": "https://images.unsplash.com/photo-1530549387789-4c1017266635?auto=format&fit=crop&w=800&q=82",
  "🤾": "https://images.unsplash.com/photo-1574629810360-7efbbe195018?auto=format&fit=crop&w=800&q=82",
  "🥊": "https://images.unsplash.com/photo-1549719386-74dfcbf7dbed?auto=format&fit=crop&w=800&q=82",
  "⛷️": "https://images.unsplash.com/photo-1551698618-1dfe5d97d256?auto=format&fit=crop&w=800&q=82",
  "🥋": "https://images.unsplash.com/photo-1555597673-b21d5c935865?auto=format&fit=crop&w=800&q=82",
  "🧽": "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=800&q=82",
  "🐭": "https://images.unsplash.com/photo-1425082661705-1834bfd09dca?auto=format&fit=crop&w=800&q=82",
  "🦆": "https://images.unsplash.com/photo-1552727451-6f5671e14d83?auto=format&fit=crop&w=800&q=82",
  "🐢": "https://images.unsplash.com/photo-1504450874802-0ba2bcd9b5ae?auto=format&fit=crop&w=800&q=82",
  "🗼": "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=800&q=82",
  "🏙️": "https://images.unsplash.com/photo-1512453979798-5ea266f8880c?auto=format&fit=crop&w=800&q=82",
  "🔺": "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=800&q=82",
  "🕋": "https://images.unsplash.com/photo-1564769625905-50e93615e769?auto=format&fit=crop&w=800&q=82",
  "🍕": "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=800&q=82",
  "🍔": "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=800&q=82",
  "🍲": "https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=82",
  "🌯": "https://images.unsplash.com/photo-1562059390-a761a084768e?auto=format&fit=crop&w=800&q=82",
  "🔨": "https://images.unsplash.com/photo-1504148455328-c376907d081c?auto=format&fit=crop&w=800&q=82",
  "🪛": "https://images.unsplash.com/photo-1586864387967-d02ef85d93e8?auto=format&fit=crop&w=800&q=82",
  "✂️": "https://images.unsplash.com/photo-1504148455328-c376907d081c?auto=format&fit=crop&w=800&q=82",
  "🔧": "https://images.unsplash.com/photo-1530124566582-a618bc2615dc?auto=format&fit=crop&w=800&q=82",
  "🦅": "https://images.unsplash.com/photo-1484406566174-9da000fda645?auto=format&fit=crop&w=800&q=82",
  "🦢": "https://images.unsplash.com/photo-1555169062-013468b47731?auto=format&fit=crop&w=800&q=82",
  "🦈": "https://images.unsplash.com/photo-1560275619-4662e36fa65c?auto=format&fit=crop&w=800&q=82",
  "🐋": "https://images.unsplash.com/photo-1568430462989-44163eb1752f?auto=format&fit=crop&w=800&q=82",
  "🐙": "https://images.unsplash.com/photo-1545671913-b89ac1b4ac10?auto=format&fit=crop&w=800&q=82",
  "🐬": "https://images.unsplash.com/photo-1607153333879-c174d265f1d2?auto=format&fit=crop&w=800&q=82",
  "👕": "https://images.unsplash.com/photo-1521369909029-2afed882baee?auto=format&fit=crop&w=800&q=82",
  "👟": "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=800&q=82",
  "🧢": "https://images.unsplash.com/photo-1521369909029-2afed882baee?auto=format&fit=crop&w=800&q=82",
  "🕶️": "https://images.unsplash.com/photo-1511499767150-a48a237f0083?auto=format&fit=crop&w=800&q=82",
  "♟️": "https://images.unsplash.com/photo-1586165368502-1bad197a6461?auto=format&fit=crop&w=800&q=82",
  "🪁": "https://images.unsplash.com/photo-1473177104440-ffee2f376098?auto=format&fit=crop&w=800&q=82",
  "🧱": "https://images.unsplash.com/photo-1587654780291-39c9404d746b?auto=format&fit=crop&w=800&q=82",
  "🕷️": "https://images.unsplash.com/photo-1509027572446-af8401acfdc3?auto=format&fit=crop&w=800&q=82",
  "🦇": "https://images.unsplash.com/photo-1509027572446-af8401acfdc3?auto=format&fit=crop&w=800&q=82",
  "🎬": "https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=800&q=82",
  "❄️": "https://images.unsplash.com/photo-1483664852095-d6cc6870702d?auto=format&fit=crop&w=800&q=82",
  "🩺": "https://images.unsplash.com/photo-1538108149393-fbbd81895907?auto=format&fit=crop&w=800&q=82",
  "📐": "https://images.unsplash.com/photo-1503387762-592deb58ef4e?auto=format&fit=crop&w=800&q=82",
  "🧑‍🚀": "https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?auto=format&fit=crop&w=800&q=82",
  "🧑‍🚒": "https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?auto=format&fit=crop&w=800&q=82",
  "__fallback__": "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=800&q=82",
}

const PHOTO_BY_ANSWER = {
  "أسد": REAL_PHOTOS["🦁"],
  "فيل": REAL_PHOTOS["🐘"],
  "زرافة": "https://images.unsplash.com/photo-1547721064-da6cfb341d50?auto=format&fit=crop&w=800&q=82",
  "قرد": REAL_PHOTOS["🐵"],
  "دب": REAL_PHOTOS["🐻"],
  "ببغاء": REAL_PHOTOS["🦜"],
  "نمر": REAL_PHOTOS["🐅"],
  "باندا": REAL_PHOTOS["🐼"],
  "حصان": "https://images.unsplash.com/photo-1553284965-83fd3e82fa5a?auto=format&fit=crop&w=800&q=82",
  "كلب": "https://images.unsplash.com/photo-1552053831-71594a27632d?auto=format&fit=crop&w=800&q=82",
  "قطة": "https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=800&q=82",
  "ثعلب": "https://images.unsplash.com/photo-1474511320723-9a56873867b5?auto=format&fit=crop&w=800&q=82",
  "ذئب": "https://images.unsplash.com/photo-1588167056547-c183313da47c?auto=format&fit=crop&w=800&q=82",
  "حمار وحشي": "https://images.unsplash.com/photo-1526319238109-524eecb9b913?auto=format&fit=crop&w=800&q=82",
  "غوريلا": "https://images.unsplash.com/photo-1581281863883-2469417a1668?auto=format&fit=crop&w=800&q=82",
  "كنغر": "https://images.unsplash.com/photo-1575699914911-0027c7b95fb6?auto=format&fit=crop&w=800&q=82",
  "تمساح": "https://images.unsplash.com/photo-1471005197911-88e9d4a7834d?auto=format&fit=crop&w=800&q=82",
  "أرنب": "https://images.unsplash.com/photo-1585110396000-c9ffd4e4b308?auto=format&fit=crop&w=800&q=82",
  "غزال": "https://images.unsplash.com/photo-1484406566174-9da000fda645?auto=format&fit=crop&w=800&q=82",
  "سلحفاة": "https://images.unsplash.com/photo-1498936178812-4b2e558d2937?auto=format&fit=crop&w=800&q=82",
  "تفاح": REAL_PHOTOS["🍎"],
  "موز": REAL_PHOTOS["🍌"],
  "برتقال": REAL_PHOTOS["🍊"],
  "بطيخ": REAL_PHOTOS["🍉"],
  "فراولة": REAL_PHOTOS["🍓"],
  "جزر": REAL_PHOTOS["🥕"],
  "طماطم": "https://images.unsplash.com/photo-1607305387299-a3d9611cd469?auto=format&fit=crop&w=800&q=82",
  "باذنجان": "https://images.unsplash.com/photo-1683543122945-513029986574?auto=format&fit=crop&w=800&q=82",
  "رمان": "https://images.unsplash.com/photo-1574709755254-fcd942d09d5a?auto=format&fit=crop&w=800&q=82",
  "خوخ": "https://images.unsplash.com/photo-1629828874514-c1e5103f2150?auto=format&fit=crop&w=800&q=82",
  "أناناس": "https://images.unsplash.com/photo-1550258987-190a2d41a8ba?auto=format&fit=crop&w=800&q=82",
  "مانجو": "https://images.unsplash.com/photo-1553279768-865429fa0078?auto=format&fit=crop&w=800&q=82",
  "عنب": "https://images.unsplash.com/photo-1537640538966-79f369143f8f?auto=format&fit=crop&w=800&q=82",
  "ليمون": "https://images.unsplash.com/photo-1590502593747-42a996133562?auto=format&fit=crop&w=800&q=82",
  "سيارة": REAL_PHOTOS["🚗"],
  "حافلة": REAL_PHOTOS["🚌"],
  "قطار": REAL_PHOTOS["🚆"],
  "طائرة": REAL_PHOTOS["✈️"],
  "دراجة": REAL_PHOTOS["🚲"],
  "دراجة نارية": REAL_PHOTOS["🏍️"],
  "مروحية": REAL_PHOTOS["🚁"],
  "كرة القدم": REAL_PHOTOS["⚽"],
  "كرة قدم": REAL_PHOTOS["⚽"],
  "كرة السلة": REAL_PHOTOS["🏀"],
  "التنس": REAL_PHOTOS["🎾"],
  "السباحة": REAL_PHOTOS["🏊"],
  "الملاكمة": REAL_PHOTOS["🥊"],
  "التزلج": REAL_PHOTOS["⛷️"],
  "الجودو": REAL_PHOTOS["🥋"],
  "نسر": "https://images.unsplash.com/photo-1557401622-cfc0aa5d146c?auto=format&fit=crop&w=800&q=82",
  "بطة": "https://images.unsplash.com/photo-1465153690352-10c1b29577f8?auto=format&fit=crop&w=800&q=82",
  "برج إيفل": REAL_PHOTOS["🗼"],
  "برج خليفة": REAL_PHOTOS["🏙️"],
  "الكعبة": REAL_PHOTOS["🕋"],
  "بيتزا": REAL_PHOTOS["🍕"],
  "برغر": REAL_PHOTOS["🍔"],
  "كسكس": "https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=800&q=82",
  "شاورما": REAL_PHOTOS["🌯"],
  "مطرقة": REAL_PHOTOS["🔨"],
  "مفك براغي": REAL_PHOTOS["🪛"],
  "مفتاح إنجليزي": REAL_PHOTOS["🔧"],
  "بجع": REAL_PHOTOS["🦢"],
  "قرش": REAL_PHOTOS["🦈"],
  "حوت": REAL_PHOTOS["🐋"],
  "أخطبوط": REAL_PHOTOS["🐙"],
  "دلفين": REAL_PHOTOS["🐬"],
  "حذاء": REAL_PHOTOS["👟"],
  "قبعة": REAL_PHOTOS["🧢"],
  "نظارة شمسية": REAL_PHOTOS["🕶️"],
  "شطرنج": REAL_PHOTOS["♟️"],
  "ليغو": REAL_PHOTOS["🧱"],
  "سبايدرمان": "https://images.unsplash.com/photo-1635805737707-575885ab0820?auto=format&fit=crop&w=800&q=82",
  "باتمان": "https://images.unsplash.com/photo-1534809027769-b00d750a6bac?auto=format&fit=crop&w=800&q=82",
  "طبيب": REAL_PHOTOS["🩺"],
  "مهندس": REAL_PHOTOS["📐"],
  "رائد فضاء": REAL_PHOTOS["🧑‍🚀"],
}

function realPhoto(emoji) {
  return REAL_PHOTOS[emoji] || REAL_PHOTOS.__fallback__
}

const COUNTRY_FLAGS = {
  "الجزائر": "dz",
  "فرنسا": "fr",
  "اليابان": "jp",
  "ألمانيا": "de",
  "السعودية": "sa",
  "المغرب": "ma",
  "البرازيل": "br",
  "الولايات المتحدة": "us",
  "المملكة المتحدة": "gb",
  "كندا": "ca",
  "تركيا": "tr",
  "الإمارات": "ae",
  "مصر": "eg",
  "تونس": "tn",
  "ليبيا": "ly",
  "العراق": "iq",
  "الأردن": "jo",
  "لبنان": "lb",
  "سوريا": "sy",
  "فلسطين": "ps",
  "قطر": "qa",
  "الكويت": "kw",
  "عمان": "om",
  "اليمن": "ye",
  "السودان": "sd",
  "إسبانيا": "es",
  "إيطاليا": "it",
  "الهند": "in",
  "الأرجنتين": "ar",
  "أستراليا": "au",
  "الصين": "cn",
  "المكسيك": "mx",
  "البرتغال": "pt",
  "هولندا": "nl",
  "السويد": "se",
  "النرويج": "no",
  "سويسرا": "ch",
  "اليونان": "gr",
  "جنوب أفريقيا": "za",
  "كوريا الجنوبية": "kr",
  "إندونيسيا": "id",
  "تايلاند": "th",
  "باكستان": "pk",
  "أفغانستان": "af",
  "كولومبيا": "co",
  "نيجيريا": "ng",
  "نيوزيلندا": "nz",
  "بولندا": "pl",
  "أوكرانيا": "ua",
  "فيتنام": "vn",
  "أيرلندا": "ie",
  "بلجيكا": "be",
  "روسيا": "ru",
  "بيرو": "pe",
  "التشيك": "cz",
  "النمسا": "at",
  "صربيا": "rs",
  "تشيلي": "cl",
  "أوروغواي": "uy",
  "إثيوبيا": "et",
}

function countryFlag(answer) {
  const code = COUNTRY_FLAGS[answer]
  return code ? `https://flagcdn.com/w320/${code}.png` : null
}

function resolveChallengeImage(item) {
  if (
    item?.source === "Concept"
    && typeof item.id === "string"
    && item.id.startsWith("concept_")
    && typeof item.image === "string"
    && item.image.startsWith("/dominion/assets/car-brands/")
  ) return item.image
  if (
    item?.source === "Concept"
    && typeof item.id === "string"
    && item.id.startsWith("concept_")
    && typeof item.image === "string"
    && item.image.startsWith("https://")
  ) return item.image
  if (
    item?.source === "Openverse"
    && typeof item.id === "string"
    && /^[0-9a-f-]{36}$/i.test(item.id)
  ) {
    if (item.image === `https://api.openverse.org/v1/images/${item.id}/thumb/`) return item.image
    if (typeof item.originalUrl === "string" && item.originalUrl.startsWith("https://")) {
      const original = new URL(item.originalUrl)
      if (original.hostname === "ids.si.edu" && item.image === item.originalUrl) return item.image
      if (original.hostname === "upload.wikimedia.org") {
        const filename = decodeURIComponent(original.pathname.split("/").pop())
        const thumbnail1280 = `https://commons.wikimedia.org/w/thumb.php?${new URLSearchParams({ f: filename, w: "1280" })}`
        if (item.image === thumbnail1280) return item.image
      }
      if (item.image === item.originalUrl) return item.image
    }
  }
  return countryFlag(item.answer) || PHOTO_BY_ANSWER[item.answer] || null
}

function normalizeConceptAnswer(value) {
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

const FLAG_REVIEW_CANDIDATES_PATH = path.join(__dirname, "challenge-flag-review-candidates.json")
let FLAG_REVIEW_CANDIDATES = { candidates: [] }
if (fs.existsSync(FLAG_REVIEW_CANDIDATES_PATH)) {
  FLAG_REVIEW_CANDIDATES = require(FLAG_REVIEW_CANDIDATES_PATH)
}

function listChallengeCatalogPage({ category = "", search = "", offset = 0, limit = 40 } = {}) {
  const normalizedSearch = String(search).trim().toLowerCase()
  const categories = category
    ? CHALLENGE_CATEGORIES.includes(category) ? [category] : []
    : CHALLENGE_CATEGORIES
  const items = []
  const seenConceptIds = new Set()
  for (const currentCategory of categories) {
    for (const item of ITEM_DECK[currentCategory] || []) {
      const image = resolveChallengeImage(item)
      if (!image || (item.source !== "Concept" && item.source !== "Openverse")) continue
      const conceptId = item.id?.startsWith("concept_")
        ? item.id
        : `legacy_${currentCategory}_${normalizeConceptAnswer(item.answer)}`
      if (seenConceptIds.has(conceptId)) continue
      seenConceptIds.add(conceptId)
      if (normalizedSearch && !String(item.answer || "").toLowerCase().includes(normalizedSearch)) continue
      items.push({
        id: conceptId,
        answer: item.answer,
        category: currentCategory,
        image,
        originalUrl: item.originalUrl,
        sourceUrl: item.sourceUrl,
        creator: item.creator,
        license: item.license,
        licenseUrl: item.licenseUrl,
        attribution: item.attribution,
      })
    }
  }
  if (!category || category === "أعلام الدول") {
    for (const candidate of FLAG_REVIEW_CANDIDATES.candidates || []) {
      if (candidate.approvalStatus !== "pending" || candidate.verificationStatus !== "pending") continue
      if (normalizedSearch && !candidate.primaryAnswerAr.toLowerCase().includes(normalizedSearch)) continue
      if (seenConceptIds.has(candidate.conceptId)) continue
      seenConceptIds.add(candidate.conceptId)
      items.push({
        id: candidate.conceptId,
        answer: candidate.primaryAnswerAr,
        category: "أعلام الدول",
        image: candidate.officialImage.imageUrl,
        originalUrl: candidate.officialImage.originalUrl,
        sourceUrl: candidate.sourceUrl,
        creator: candidate.creator,
        license: candidate.license,
        licenseUrl: candidate.licenseUrl,
        attribution: candidate.attribution,
        verificationStatus: "pending",
        approvalStatus: "pending",
        licenseVerificationStatus: candidate.licenseVerificationStatus,
        pendingFlagCandidate: true,
      })
    }
  }
  const safeOffset = Math.max(0, Number(offset) || 0)
  const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 40))
  const categoryCounts = {}
  for (const currentCategory of CHALLENGE_CATEGORIES) {
    const seen = new Set()
    for (const item of ITEM_DECK[currentCategory] || []) {
      if (item.source !== "Concept" || !resolveChallengeImage(item)) continue
      seen.add(item.id)
    }
    categoryCounts[currentCategory] = seen.size
  }
  const allConceptIds = new Set()
  for (const countCategory of CHALLENGE_CATEGORIES) {
    for (const item of ITEM_DECK[countCategory] || []) {
      if (item.source === "Concept" && item.id) allConceptIds.add(item.id)
    }
  }
  const verifiedApprovedConcepts = allConceptIds.size
  const targetConcepts = CHALLENGE_CONCEPT_CATALOG.targetConcepts || 5000
  const pendingFlagCandidates = (FLAG_REVIEW_CANDIDATES.candidates || []).filter((candidate) =>
    candidate.approvalStatus === "pending" && candidate.verificationStatus === "pending",
  ).length
  return {
    categories: CHALLENGE_CATEGORIES,
    categoryCounts,
    targetConcepts,
    verifiedApprovedConcepts,
    remainingConceptsTo5000: Math.max(0, targetConcepts - verifiedApprovedConcepts),
    uniqueOfficialImages: verifiedApprovedConcepts,
    totalCatalog: verifiedApprovedConcepts,
    pendingFlagCandidates,
    total: items.length,
    offset: safeOffset,
    limit: safeLimit,
    items: items.slice(safeOffset, safeOffset + safeLimit),
  }
}

function emojiImage(emoji) {
  return realPhoto(emoji)
}

const ITEM_DECK = {
  "أعلام الدول": [
    { answer: "الجزائر", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="400" height="500" fill="#2A7F62"/><rect x="400" width="400" height="500" fill="#fff"/><circle cx="390" cy="250" r="110" fill="#d52b1e"/><circle cx="420" cy="250" r="95" fill="#fff"/><path d="M430 250l38-22-38-22 15 22z" fill="#d52b1e"/></svg>`) },
    { answer: "فرنسا", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="267" height="500" fill="#1B3B75"/><rect x="267" width="266" height="500" fill="#fff"/><rect x="533" width="267" height="500" fill="#C8102E"/></svg>`) },
    { answer: "اليابان", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#fff"/><circle cx="400" cy="250" r="135" fill="#BC002D"/></svg>`) },
    { answer: "ألمانيا", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="167" fill="#111"/><rect y="167" width="800" height="166" fill="#D00"/><rect y="333" width="800" height="167" fill="#FFCE00"/></svg>`) },
    { answer: "السعودية", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#166B3A"/><text x="400" y="300" text-anchor="middle" fill="#fff" font-size="92" font-family="Tahoma,Arial">لا إله إلا الله</text><rect x="150" y="360" width="500" height="15" rx="7" fill="#fff"/></svg>`) },
    { answer: "المغرب", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#C1272D"/><polygon points="400,155 430,215 495,220 446,262 462,326 400,290 338,326 354,262 305,220 370,215" fill="none" stroke="#006233" stroke-width="18"/></svg>`) },
    { answer: "البرازيل", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#009C3B"/><polygon points="400,55 730,250 400,445 70,250" fill="#FFDF00"/><circle cx="400" cy="250" r="120" fill="#002776"/></svg>`) },
    { answer: "الولايات المتحدة", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#fff"/><g fill="#B22234">${Array.from({length:7},(_,i)=>`<rect y="${i*77}" width="800" height="38"/>`).join("")}</g><rect width="320" height="269" fill="#3C3B6E"/><circle cx="80" cy="70" r="20" fill="#fff"/></svg>`) },
    { answer: "المملكة المتحدة", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#012169"/><path d="M0 0L800 500M800 0L0 500" stroke="#fff" stroke-width="95"/><path d="M0 0L800 500M800 0L0 500" stroke="#C8102E" stroke-width="42"/><path d="M400 0v500M0 250h800" stroke="#fff" stroke-width="145"/><path d="M400 0v500M0 250h800" stroke="#C8102E" stroke-width="82"/></svg>`) },
    { answer: "كندا", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#fff"/><rect width="200" height="500" fill="#D52B1E"/><rect x="600" width="200" height="500" fill="#D52B1E"/><text x="400" y="330" text-anchor="middle" fill="#D52B1E" font-size="230" font-family="Arial">🍁</text></svg>`) },
    { answer: "تركيا", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#D00027"/><circle cx="300" cy="250" r="145" fill="#fff"/><circle cx="355" cy="250" r="116" fill="#D00027"/><path d="M420 250l90-30-55 76 0-92 55 76z" fill="#fff"/></svg>`) },
    { answer: "الإمارات", image: svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="167" fill="#009E60"/><rect y="167" width="800" height="166" fill="#fff"/><rect y="333" width="800" height="167" fill="#111"/><rect width="220" height="500" fill="#CE1126"/></svg>`) },
  ],
  "الحيوانات": [
    { answer: "أسد", image: emojiImage("🦁", "حيوان") },
    { answer: "فيل", image: emojiImage("🐘", "حيوان") },
    { answer: "زرافة", image: emojiImage("🦒", "حيوان") },
    { answer: "قرد", image: emojiImage("🐵", "حيوان") },
    { answer: "دب", image: emojiImage("🐻", "حيوان") },
    { answer: "ببغاء", image: emojiImage("🦜", "حيوان") },
    { answer: "نمر", image: emojiImage("🐅", "حيوان") },
    { answer: "باندا", image: emojiImage("🐼", "حيوان") },
  ],
  "الفواكه": [
    { answer: "تفاح", image: emojiImage("🍎", "فاكهة", "#A63A00", "#7A1F00") },
    { answer: "موز", image: emojiImage("🍌", "فاكهة", "#D39A00", "#7A5A00") },
    { answer: "برتقال", image: emojiImage("🍊", "فاكهة", "#FF6A00", "#A63A00") },
    { answer: "بطيخ", image: emojiImage("🍉", "فاكهة", "#2A7F62", "#A63A00") },
    { answer: "فراولة", image: emojiImage("🍓", "فاكهة", "#C1272D", "#7A1F00") },
    { answer: "جزر", image: emojiImage("🥕", "خضار", "#FF6A00", "#A63A00") },
    { answer: "طماطم", image: emojiImage("🍅", "خضار", "#C1272D", "#7A1F00") },
    { answer: "باذنجان", image: emojiImage("🍆", "خضار", "#5A1F00", "#2A0E00") },
  ],
  "وسائل النقل": [
    { answer: "سيارة", image: emojiImage("🚗", "وسيلة نقل") },
    { answer: "حافلة", image: emojiImage("🚌", "وسيلة نقل") },
    { answer: "قطار", image: emojiImage("🚆", "وسيلة نقل") },
    { answer: "طائرة", image: emojiImage("✈️", "وسيلة نقل") },
    { answer: "دراجة", image: emojiImage("🚲", "وسيلة نقل") },
    { answer: "سفينة", image: emojiImage("🚢", "وسيلة نقل") },
    { answer: "دراجة نارية", image: emojiImage("🏍️", "وسيلة نقل") },
    { answer: "مروحية", image: emojiImage("🚁", "وسيلة نقل") },
  ],
  "الرياضات": [
    { answer: "كرة القدم", image: emojiImage("⚽", "رياضة") },
    { answer: "كرة السلة", image: emojiImage("🏀", "رياضة") },
    { answer: "التنس", image: emojiImage("🎾", "رياضة") },
    { answer: "السباحة", image: emojiImage("🏊", "رياضة") },
    { answer: "كرة اليد", image: emojiImage("🤾", "رياضة") },
    { answer: "الملاكمة", image: emojiImage("🥊", "رياضة") },
    { answer: "التزلج", image: emojiImage("⛷️", "رياضة") },
    { answer: "الجودو", image: emojiImage("🥋", "رياضة") },
  ],
  "شخصيات كرتونية": [
    { answer: "سبونج بوب", image: emojiImage("🧽", "شخصية كرتونية") },
    { answer: "ميكي ماوس", image: emojiImage("🐭", "شخصية كرتونية") },
    { answer: "طوطو", image: emojiImage("🦆", "شخصية كرتونية") },
    { answer: "نينجا تورتل", image: emojiImage("🐢", "شخصية كرتونية") },
  ],
  "أشهر المباني": [
    { answer: "برج إيفل", image: emojiImage("🗼", "معلم معماري") },
    { answer: "برج خليفة", image: emojiImage("🏙️", "معلم معماري") },
    { answer: "الأهرامات", image: emojiImage("🔺", "معلم معماري") },
    { answer: "الكعبة", image: emojiImage("🕋", "معلم معماري") },
  ],
  "الأطعمة": [
    { answer: "بيتزا", image: emojiImage("🍕", "طعام") },
    { answer: "برغر", image: emojiImage("🍔", "طعام") },
    { answer: "كسكس", image: emojiImage("🍲", "طعام") },
    { answer: "شاورما", image: emojiImage("🌯", "طعام") },
  ],
  "الحرف والأدوات": [
    { answer: "مطرقة", image: emojiImage("🔨", "أداة") },
    { answer: "مفك براغي", image: emojiImage("🪛", "أداة") },
    { answer: "مقص", image: emojiImage("✂️", "أداة") },
    { answer: "مفتاح إنجليزي", image: emojiImage("🔧", "أداة") },
  ],
  "الطيور": [
    { answer: "نسر", image: emojiImage("🦅", "طائر") },
    { answer: "ببغاء", image: emojiImage("🦜", "طائر") },
    { answer: "بطة", image: emojiImage("🦆", "طائر") },
    { answer: "بجع", image: emojiImage("🦢", "طائر") },
  ],
  "الكائنات البحرية": [
    { answer: "قرش", image: emojiImage("🦈", "كائن بحري") },
    { answer: "حوت", image: emojiImage("🐋", "كائن بحري") },
    { answer: "أخطبوط", image: emojiImage("🐙", "كائن بحري") },
    { answer: "دلفين", image: emojiImage("🐬", "كائن بحري") },
  ],
  "الملابس": [
    { answer: "قميص", image: emojiImage("👕", "ملبس") },
    { answer: "حذاء", image: emojiImage("👟", "ملبس") },
    { answer: "قبعة", image: emojiImage("🧢", "ملبس") },
    { answer: "نظارة شمسية", image: emojiImage("🕶️", "ملبس") },
  ],
  "الألعاب": [
    { answer: "شطرنج", image: emojiImage("♟️", "لعبة") },
    { answer: "كرة قدم", image: emojiImage("⚽", "لعبة") },
    { answer: "طائرة ورقية", image: emojiImage("🪁", "لعبة") },
    { answer: "ليغو", image: emojiImage("🧱", "لعبة") },
  ],
  "الأفلام والمسلسلات": [
    { answer: "سبايدرمان", image: emojiImage("🕷️", "بطل أفلام") },
    { answer: "باتمان", image: emojiImage("🦇", "بطل أفلام") },
    { answer: "فرونت فايف", image: emojiImage("🎬", "أفلام") },
    { answer: "فروزن", image: emojiImage("❄️", "فيلم") },
  ],
  "المهن": [
    { answer: "طبيب", image: emojiImage("🩺", "مهنة") },
    { answer: "مهندس", image: emojiImage("📐", "مهنة") },
    { answer: "رائد فضاء", image: emojiImage("🧑‍🚀", "مهنة") },
    { answer: "رجل إطفاء", image: emojiImage("🧑‍🚒", "مهنة") },
  ],
  "ماركات عالمية": [
    { id: "concept_global_brand_apple", answer: "آبل", alternatives: ["Apple"], category: "ماركات عالمية", image: "https://img.logo.dev/apple.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_microsoft", answer: "مايكروسوفت", alternatives: ["Microsoft"], category: "ماركات عالمية", image: "https://img.logo.dev/microsoft.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_google", answer: "جوجل", alternatives: ["Google"], category: "ماركات عالمية", image: "https://img.logo.dev/google.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_amazon", answer: "أمازون", alternatives: ["Amazon"], category: "ماركات عالمية", image: "https://img.logo.dev/amazon.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_nike", answer: "نايكي", alternatives: ["Nike"], category: "ماركات عالمية", image: "https://img.logo.dev/nike.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_adidas", answer: "أديداس", alternatives: ["Adidas"], category: "ماركات عالمية", image: "https://img.logo.dev/adidas.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_coca_cola", answer: "كوكاكولا", alternatives: ["Coca-Cola", "Coke"], category: "ماركات عالمية", image: "https://img.logo.dev/coca-cola.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_pepsi", answer: "بيبسي", alternatives: ["Pepsi"], category: "ماركات عالمية", image: "https://img.logo.dev/pepsi.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_samsung", answer: "سامسونج", alternatives: ["Samsung"], category: "ماركات عالمية", image: "https://img.logo.dev/samsung.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_sony", answer: "سوني", alternatives: ["Sony"], category: "ماركات عالمية", image: "https://img.logo.dev/sony.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_toyota", answer: "تويوتا", alternatives: ["Toyota"], category: "ماركات عالمية", image: "https://img.logo.dev/toyota.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_ford", answer: "فورد", alternatives: ["Ford"], category: "ماركات عالمية", image: "https://img.logo.dev/ford.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_mercedes", answer: "مرسيدس", alternatives: ["Mercedes-Benz", "Mercedes"], category: "ماركات عالمية", image: "https://img.logo.dev/mercedes-benz.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_ferrari", answer: "فيراري", alternatives: ["Ferrari"], category: "ماركات عالمية", image: "https://img.logo.dev/ferrari.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_netflix", answer: "نتفليكس", alternatives: ["Netflix"], category: "ماركات عالمية", image: "https://img.logo.dev/netflix.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_spotify", answer: "سبوتيفاي", alternatives: ["Spotify"], category: "ماركات عالمية", image: "https://img.logo.dev/spotify.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_meta", answer: "ميتا", alternatives: ["Meta"], category: "ماركات عالمية", image: "https://img.logo.dev/meta.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_facebook", answer: "فيسبوك", alternatives: ["Facebook"], category: "ماركات عالمية", image: "https://img.logo.dev/facebook.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_starbucks", answer: "ستاربكس", alternatives: ["Starbucks"], category: "ماركات عالمية", image: "https://img.logo.dev/starbucks.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
    { id: "concept_global_brand_mcdonalds", answer: "ماكدونالدز", alternatives: ["McDonald's", "McDonalds"], category: "ماركات عالمية", image: "https://img.logo.dev/mcdonalds.com?token=pk_JDhCwGeiQhSfmFm3rzWecw&size=512&retina=true&format=png", source: "Concept", extra: true },
  ],
}

const EXTRA_DECK = {
  "أعلام الدول": ["المملكة العربية السعودية", "مصر", "تونس", "ليبيا", "العراق", "الأردن", "لبنان", "سوريا", "فلسطين", "قطر", "الكويت", "عمان", "اليمن", "الجزائر", "المغرب", "تونس", "السودان", "إسبانيا", "إيطاليا", "الهند", "الأرجنتين", "أستراليا", "الصين", "المكسيك", "البرتغال", "هولندا", "السويد", "النرويج", "سويسرا", "اليونان", "جنوب أفريقيا", "كوريا الجنوبية", "إندونيسيا", "تايلاند", "باكستان", "أفغانستان", "كولومبيا", "نيجيريا", "نيوزيلندا", "بولندا", "أوكرانيا", "فيتنام", "أيرلندا", "بلجيكا", "روسيا", "بيرو", "التشيك", "النمسا", "صربيا", "تشيلي", "أوروغواي", "إثيوبيا"],
  "الحيوانات": ["حصان", "كلب", "قطة", "ثعلب", "ذئب", "أرنب", "غزال", "جاموس", "غوريلا", "كنغر", "حمار وحشي", "تمساح", "كنغر", "سلحفاة", "فهد", "ضبع", "وعل", "ثور", "ماعز", "نعامة"],
  "الفواكه": ["كريز", "أناناس", "مانجو", "خوخ", "عنب", "ليمون", "رمان", "برتقال", "فراولة", "تفاح", "موز", "بطيخ", "مشمش", "كرز", "توت", "بلح", "نبق", "جوافة", "بابايا", "رماد"],
  "وسائل النقل": ["تاكسي", "دراجة هوائية", "مترو", "ترام", "قطار سريع", "طائرة شراعية", "جرار", "شاحنة", "كشط", "قارب", "زورق", "دراجة بخارية", "طائرة هليكوبتر", "صاروخ", "إسعاف", "سيارة إطفاء", "سكوتر", "حافلة مدرسية", "مركبة فضائية", "رافعة"],
  "الرياضات": ["الكرة الطائرة", "كرة اليد", "التنس", "السباحة", "الجمباز", "رفع الأثقال", "المصارعة", "الكاياك", "التزحلق", "هوكي الجليد", "الكريكيت", "الغولف", "البيسبول", "الفروسية", "التجديف", "المبارزة", "الكاراتيه", "التايكوندو", "الركض", "القفز العالي"],
  "شخصيات كرتونية": ["توم وجيري", "سبونج بوب", "ميكي ماوس", "لوني تونز", "دورايمون", "ون بيس", "ناروتو", "بولس", "سونيك", "سوبر ماريو", "باك مان", "بوكيمون", "شريك", "فرنكنستان", "السمكة نيمو", "فروزن", "كاوكاو", "الأسد الملك", "ويني الدبدوب", "بينغو"],
  "أشهر المباني": ["برج إيفل", "برج خليفة", "الأهرامات", "الكعبة", "تاج محل", "برج بيزا", "بيت سيدي", "بيت الأوبرا", "الكولوسيوم", "سور الصين", "البيت الأبيض", "الحرملك", "قصر الحمراء", "برج العرب", "مسجد الحسن الثاني", "كاتدرائية القديس بطرس", "تمثال الحرية", "ستاد كرة قدم", "مسجد الشيخ زايد", "جسر البوابة الذهبية"],
  "الأطعمة": ["بيتزا", "برجر", "كسكس", "شاورما", "كفتة", "طاجين", "محاجب", "دولمة", "رشتة", "مكرونة", "رز", "فلافل", "شوربة", "شخشوخة", "سمبوسة", "مسمن", "بغرير", "مقروط", "بقلاوة", "سوشي"],
  "الحرف والأدوات": ["مطرقة", "مفتاح إنجليزي", "مفك براغي", "مقص", "منشار", "مفك كهرباء", "مطرقة ثلج", "كماشة", "شاكوش", "مسطرة", "فرجار", "شنيور", "مكواة لحام", "طائرة نجارة", "فأس", "مجرفة", "مفك جسر", "مكواة", "مكنسة", "مصباح يدوي"],
  "الطيور": ["نسر", "بومة", "ببغاء", "حمامة", "ديك", "دجاجة", "بط", "بجع", "عصفور", "طاووس", "صقر", "حبارى", "نعامة", "طائر الفلامنجو", "بطريق", "بلبل", "سنونو", "غراب", "لقلق", "كناري"],
  "الكائنات البحرية": ["قرش", "حوت", "أخطبوط", "دلفين", "حبار", "نجم البحر", "سلحفاة بحرية", "فرس البحر", "قنديل البحر", "قرفص", "تونة", "سلور", "سرطان", "روبيان", "صدفة", "حوت قاتل", "مانتي راي", "سمكة المهرج", "سمكة رنجة", "سمكة السيف"],
  "الملابس": ["قميص", "بنطال", "فستان", "حذاء", "حذاء رياضي", "قبعة", "نظارة شمسية", "جاكيت", "معطف", "حزام", "جورب", "قفاز", "ملابس سباحة", "حجاب", "طاقية", "حذاء طويل", "شال", "بدلة", "تنورة", "حمالة"],
  "الألعاب": ["شطرنج", "كرة قدم", "دومينو", "طائرة ورقية", "ليغو", "دورانغو", "لعبة الكرة", "بازل", "يويو", "محروقات", "مونوبولي", "صندوق أدوات", "نرد", "بيانو ألعاب", "دراجة ألعاب", "خشب ألعاب", "كروكي", "منزل دمى", "عروسة", "سيارة لعبة"],
  "الأفلام والمسلسلات": ["سبايدرمان", "باتمان", "سوبرمان", "هاري بوتر", "حرب النجوم", "الأسد الملك", "توب غن", "تيتانيك", "أفاتار", "فروزن", "الذرة في التلفزيون", "باب الحارة", "صبايا", "الطبيب", "فريندز", "لعبة الحبار", "لا كاسا دي بابيل", "ريزدنت إيفل", "جيم أوف ثرونز", "أمير الذرة"],
  "المهن": ["طبيب", "مهندس", "رائد فضاء", "رجل إطفاء", "شرطي", "معلم", "قاضٍ", "مزارع", "طيار", "بحار", "مصور", "صحفي", "مذيع", "كيميائي", "نحال", "نجار", "سائق", "طباخ", "خباز", "رسام"],
}

for (const [category, answers] of Object.entries(EXTRA_DECK)) {
  const deck = ITEM_DECK[category] || (ITEM_DECK[category] = [])
  for (const answer of answers) {
    if (!deck.some((item) => item.answer === answer)) {
      deck.push({ answer, image: null, extra: true })
    }
  }
}

const CONCEPT_CATALOG_PATH = path.join(__dirname, "challenge-concept-catalog.json")
let CHALLENGE_CONCEPT_CATALOG = { targetConcepts: 5000, verifiedApprovedConcepts: 0, remainingConceptsTo5000: 5000, categories: {}, categoryCounts: {} }
if (fs.existsSync(CONCEPT_CATALOG_PATH)) {
  CHALLENGE_CONCEPT_CATALOG = require(CONCEPT_CATALOG_PATH)
  for (const category of ALL_CHALLENGE_CATEGORIES) {
    const deck = category === "ماركات عالمية" ? [...(ITEM_DECK[category] || [])] : []
    const concepts = CHALLENGE_CONCEPT_CATALOG.categories?.[category] || []
    for (const concept of concepts) {
      const official = concept.officialImage?.imageUrl
      if (concept.approvalStatus !== "approved" || concept.verificationStatus !== "approved" || !official) continue
      deck.push({
        id: concept.conceptId,
        answer: concept.primaryAnswerAr,
        alternatives: [...new Set([...(concept.alternativesAr || []), ...(concept.alternativeNamesEn || [])])],
        category,
        image: official,
        originalUrl: concept.officialImage.originalUrl,
        sourceUrl: concept.sourceUrl,
        creator: concept.creator,
        license: concept.license,
        licenseUrl: concept.licenseUrl,
        attribution: concept.attribution,
        source: "Concept",
        extra: true,
      })
    }
    ITEM_DECK[category] = deck
  }
}

const CHALLENGE_CATEGORIES = ALL_CHALLENGE_CATEGORIES.filter((category) =>
  ITEM_DECK[category]?.some((item) => resolveChallengeImage(item)),
)

function send(socket, payload) {
  if (socket.readyState === 1) socket.send(JSON.stringify(payload))
}

function sendError(socket, message) {
  send(socket, { type: "error", message })
}

function cleanName(value) {
  return typeof value === "string"
    ? [...value].filter((character) => character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127).join("").trim().slice(0, 40)
    : ""
}

function roomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = randomBytes(5)
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("")
}

function getSupabaseConfig() {
  const rawUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!rawUrl || !anonKey) throw new Error("تتطلب الغرف الخاصة إعداد Supabase.")
  let url
  try { url = new URL(rawUrl) } catch { throw new Error("عنوان Supabase غير صالح.") }
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if ((url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) || url.username || url.password || url.search || url.hash) {
    throw new Error("يجب أن يستخدم عنوان Supabase HTTPS.")
  }
  return { url: url.toString().replace(/\/$/, ""), anonKey }
}

async function supabaseFetch(pathname, accessToken) {
  const { url, anonKey } = getSupabaseConfig()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(new URL(pathname, `${url}/`), {
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error("سجّل الدخول إلى Our Moments مجددًا قبل الانضمام إلى غرفة خاصة.")
    return response.json()
  } catch (error) {
    if (error.name === "AbortError") throw new Error("انتهت مهلة التحقق من حسابك.")
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

async function authenticateMember(accessToken) {
  if (typeof accessToken !== "string" || accessToken.length < 20) throw new Error("سجّل الدخول قبل إنشاء غرفة.")
  const user = await supabaseFetch("auth/v1/user", accessToken)
  if (!user || typeof user.id !== "string" || !USER_ID_PATTERN.test(user.id)) throw new Error("تعذّر التحقق من حسابك.")
  return user
}

async function assertRoomFriends(accessToken, userId, room) {
  const { url } = getSupabaseConfig()
  const friendshipUrl = new URL("rest/v1/friendships", `${url}/`)
  friendshipUrl.searchParams.set("select", "user_id,friend_id")
  friendshipUrl.searchParams.set("or", `(user_id.eq.${userId},friend_id.eq.${userId})`)
  const friendships = await supabaseFetch(friendshipUrl.pathname + friendshipUrl.search, accessToken)
  if (!Array.isArray(friendships)) throw new Error("تعذّر التحقق من الأصدقاء.")
  const outgoing = new Set(friendships.filter((link) => link.user_id === userId).map((link) => link.friend_id))
  const incoming = new Set(friendships.filter((link) => link.friend_id === userId).map((link) => link.user_id))
  for (const memberId of room.members.keys()) {
    if (memberId === userId) throw new Error("أنت بالفعل في هذه الغرفة.")
    if (!outgoing.has(memberId) || !incoming.has(memberId)) throw new Error("يمكن للأصدقاء المقبولين فقط الانضمام.")
  }
}

function clearTimer(room) {
  if (room.timer) clearInterval(room.timer)
  room.timer = null
}

function deleteRoom(room) {
  clearTimer(room)
  for (const socket of room.sockets) {
    socket.connection = null
    if (socket.readyState !== 3) socket.close(1000, "غلق الغرفة")
  }
  rooms.delete(room.code)
}

function lobbyState(room, viewerId) {
  return {
    type: "lobby",
    code: room.code,
    hostId: room.hostId,
    me: viewerId,
    isHost: viewerId === room.hostId,
    categories: CHALLENGE_CATEGORIES,
    selectedCategories: room.selectedCategories,
    teamDurationSeconds: room.teamDurationSeconds,
    teamNames: room.teamNames,
    members: [...room.members.values()].map(({ id, name, team, isHost }) => ({ id, name, team, isHost })),
  }
}

async function nextItem(room) {
  const pool = room.selectedCategories.flatMap((category) => ITEM_DECK[category].map((item) => {
    let image = resolveChallengeImage(item)
    const conceptId = item.id?.startsWith("concept_")
      ? item.id
      : `legacy_${category}_${String(item.answer || "").trim()}`
    const editedImage = room.editedImageOverrides?.get(conceptId)
    if (typeof editedImage === "string" && (editedImage.startsWith("data:image/") || editedImage.startsWith("/dominion/"))) {
      image = editedImage
    }
    return image ? { ...item, id: conceptId, image, category } : null
  }).filter(Boolean))
  if (pool.length === 0) {
    throw new Error("لا توجد صور صالحة في التصنيفات المختارة.")
  }
  const available = pool.filter((item) => {
    if (room.game.usedConceptIds?.has(item.id)) return false
    if (room.game.usedIds?.has(item.image)) return false
    if (room.approvedImageIds !== null) {
      return room.approvedImageIds.has(String(item.id || `${item.category}:${item.answer}`))
    }
    return true
  })
  if (!available.length) {
    throw new Error("نفدت الصور الفريدة في التصنيفات المختارة. اختر تصنيفات إضافية.")
  }
  const item = available[Math.floor(Math.random() * available.length)]
  const itemId = item.id
  room.game.usedConceptIds.add(itemId)
  room.game.usedIds.add(item.image)
  room.game.item = {
    id: itemId,
    category: item.category,
    answer: item.answer,
    image: item.image,
    fallbackImage: item.source === "Openverse" && item.image.startsWith("https://commons.wikimedia.org/w/thumb.php?")
      ? item.originalUrl
      : null,
    credit: item.source === "Openverse" ? {
      title: item.title,
      creator: item.creator,
      license: item.license,
      licenseUrl: item.licenseUrl,
      sourceUrl: item.sourceUrl,
      attribution: item.attribution,
    } : null,
  }
}

function publicState(room, viewerId) {
  const game = room.game
  if (!game) return null
  const isHost = viewerId === room.hostId
  const item = game.item || { category: "", image: null, answer: "" }
  return {
    type: "state",
    code: room.code,
    phase: game.phase,
    paused: game.paused,
    hostId: room.hostId,
    isHost,
    round: game.round,
    roundWins: game.roundWins,
    activeTeam: game.activeTeam,
    teamNames: room.teamNames,
    teamMembers: {
      A: [...room.members.values()].filter((member) => member.team === "A").map((member) => member.name),
      B: [...room.members.values()].filter((member) => member.team === "B").map((member) => member.name),
    },
    timers: game.timers,
    roundWinner: game.roundWinner,
    matchWinner: game.matchWinner,
    item: {
      category: item.category,
      image: item.image,
      fallbackImage: item.fallbackImage,
      answer: isHost ? item.answer : null,
      credit: item.credit,
    },
  }
}

function broadcast(room) {
  for (const socket of room.sockets) {
    if (!socket.connection) continue
    if (room.game) send(socket, publicState(room, socket.connection.playerId))
    else send(socket, lobbyState(room, socket.connection.playerId))
  }
}

function endRound(room, roundWinner) {
  const game = room.game
  game.phase = "roundEnd"
  game.paused = false
  game.roundWinner = roundWinner
  game.roundWins[roundWinner] += 1
  if (game.roundWins[roundWinner] >= 3) {
    game.phase = "matchEnd"
    game.matchWinner = roundWinner
  }
  broadcast(room)
}

async function startRound(room) {
  const game = room.game
  game.phase = "playing"
  game.paused = false
  game.roundWinner = null
  game.timers = { A: room.teamDurationSeconds, B: room.teamDurationSeconds }
  game.activeTeam = game.round % 2 === 1 ? "A" : "B"
  nextItem(room)
  broadcast(room)
  startGameTimer(room)
}

function startGameTimer(room) {
  clearTimer(room)
  room.timer = setInterval(() => {
    const game = room.game
    if (!game || game.phase !== "playing" || game.paused) return
    game.timers[game.activeTeam] -= 1
    if (game.timers[game.activeTeam] <= 0) {
      game.timers[game.activeTeam] = 0
      endRound(room, game.activeTeam === "A" ? "B" : "A")
      clearTimer(room)
      return
    }
    broadcast(room)
  }, 1000)
  room.timer.unref?.()
}

function startGame(room) {
  if (room.game) throw new Error("المباراة بدأت بالفعل.")
  room.game = {
    phase: "playing",
    paused: false,
    round: 1,
    roundWins: { A: 0, B: 0 },
    timers: { A: room.teamDurationSeconds, B: room.teamDurationSeconds },
    activeTeam: "A",
    roundWinner: null,
    matchWinner: null,
    usedConceptIds: new Set(),
    usedIds: new Set(),
    item: null,
  }
  startRound(room)
}

function requireRoom(socket) {
  const room = socket.connection?.roomCode ? rooms.get(socket.connection.roomCode) : null
  if (!room) throw new Error("انضم إلى غرفة أو أنشئ واحدة أولًا.")
  return room
}

async function handleCreate(socket, message) {
  if (socket.connection) throw new Error("أنت في غرفة بالفعل.")
  const name = cleanName(message.name)
  if (!name) throw new Error("أدخل اسمك.")
  const selectedCategories = Array.isArray(message.categories)
    ? [...new Set(message.categories.filter((category) => CHALLENGE_CATEGORIES.includes(category)))]
    : []
  if (!selectedCategories.length) throw new Error("اختر تصنيفًا واحدًا على الأقل.")
  const teamDurationSeconds = getTeamDurationSeconds(message.teamDurationSeconds)
  const editedImageOverrides = new Map(
    (Array.isArray(message.editedImageOverrides) ? message.editedImageOverrides : [])
      .filter((entry) => entry && typeof entry.id === "string" && typeof entry.image === "string")
      .filter((entry) => entry.image.startsWith("data:image/") || entry.image.startsWith("/dominion/"))
      .filter((entry) => entry.image.length <= 7 * 1024 * 1024)
      .map((entry) => [entry.id, entry.image])
  )
  const teamNames = { A: "الفريق الأول", B: "الفريق الثاني" }
  const authenticatedMember = await authenticateMember(message.accessToken)
  const code = roomCode()
  const hostId = authenticatedMember.id
  const host = { id: hostId, name, team: null, isHost: true }
  const room = {
    code,
    hostId,
    teamNames,
    selectedCategories,
    teamDurationSeconds,
    editedImageOverrides,
    approvedImageIds: message.reviewMode === "selected" && Array.isArray(message.approvedImageIds)
      ? new Set(message.approvedImageIds.map((id) => String(id)).filter(Boolean))
      : null,
    members: new Map([[hostId, host]]),
    sockets: new Set([socket]),
    game: null,
    timer: null,
  }
  rooms.set(code, room)
  socket.connection = { roomCode: code, playerId: hostId, role: "host" }
  broadcast(room)
}

async function handlePreview(socket, message) {
  if (socket.connection) throw new Error("أنت في غرفة بالفعل.")
  const name = cleanName(message.name)
  if (!name) throw new Error("أدخل اسمك.")
  const selectedCategories = Array.isArray(message.categories)
    ? [...new Set(message.categories.filter((category) => CHALLENGE_CATEGORIES.includes(category)))]
    : []
  if (!selectedCategories.length) throw new Error("اختر تصنيفًا واحدًا على الأقل.")
  const teamDurationSeconds = getTeamDurationSeconds(message.teamDurationSeconds)
  const editedImageOverrides = new Map(
    (Array.isArray(message.editedImageOverrides) ? message.editedImageOverrides : [])
      .filter((entry) => entry && typeof entry.id === "string" && typeof entry.image === "string")
      .filter((entry) => entry.image.startsWith("data:image/") || entry.image.startsWith("/dominion/"))
      .filter((entry) => entry.image.length <= 7 * 1024 * 1024)
      .map((entry) => [entry.id, entry.image])
  )
  const code = "TEST" + roomCode().slice(0, 1)
  const hostId = `preview-${randomUUID()}`
  const approvedImageIds = message.reviewMode === "selected" && Array.isArray(message.approvedImageIds)
    ? new Set(message.approvedImageIds.map((id) => String(id)).filter(Boolean))
    : null
  const room = {
    code,
    hostId,
    teamNames: { A: "الفريق الأول", B: "الفريق الثاني" },
    selectedCategories,
    teamDurationSeconds,
    editedImageOverrides,
    approvedImageIds,
    members: new Map([[hostId, { id: hostId, name, team: null, isHost: true }]]),
    sockets: new Set([socket]),
    game: null,
    timer: null,
  }
  rooms.set(code, room)
  socket.connection = { roomCode: code, playerId: hostId, role: "host" }
  broadcast(room)
}

async function handleJoin(socket, message) {
  if (socket.connection) throw new Error("أنت في غرفة بالفعل.")
  const code = typeof message.code === "string" ? message.code.trim().toUpperCase() : ""
  const name = cleanName(message.name)
  if (!/^[A-HJKLMNPQRSTUVWXYZ23456789]{5}$/.test(code)) throw new Error("رمز الغرفة يجب أن يتكون من 5 أحرف وأرقام.")
  if (!name) throw new Error("أدخل اسمك.")
  const authenticatedMember = await authenticateMember(message.accessToken)
  const room = rooms.get(code)
  if (!room || room.game) throw new Error("هذه الغرفة غير متاحة للانضمام.")
  await assertRoomFriends(message.accessToken, authenticatedMember.id, room)
  room.members.set(authenticatedMember.id, { id: authenticatedMember.id, name, team: null, isHost: false })
  room.sockets.add(socket)
  socket.connection = { roomCode: code, playerId: authenticatedMember.id, role: "player" }
  broadcast(room)
}

function handleMessage(socket, raw) {
  let message
  try { message = JSON.parse(raw.toString()) } catch { sendError(socket, "صيغة الرسالة غير صالحة."); return }
  Promise.resolve().then(async () => {
    try {
      if (message.type === "preview") { await handlePreview(socket, message); return }
      if (message.type === "create") { await handleCreate(socket, message); return }
      if (message.type === "join") { await handleJoin(socket, message); return }
      const room = requireRoom(socket)
      if (message.type === "leave") { socket.close(1000, "غادر اللاعب"); return }
      if (message.type === "team") {
        if (room.game) throw new Error("لا يمكن تغيير الفرق بعد بدء المباراة.")
        if (socket.connection.role === "host") throw new Error("المضيف حكم ولا ينضم إلى فريق.")
        const team = message.team === "A" || message.team === "B" ? message.team : null
        if (!team) throw new Error("اختر فريقًا صحيحًا.")
        const member = room.members.get(socket.connection.playerId)
        if (!member) throw new Error("أنت غير مسجل في الغرفة.")
        member.team = team
        broadcast(room)
        return
      }
      if (message.type === "teamName") {
        const team = message.team
        if (team !== "A" && team !== "B") throw new Error("الفريق غير صالح.")
        const member = room.members.get(socket.connection.playerId)
        if (!member || member.team !== team) throw new Error("الفريق فقط يغير اسمه.")
        room.teamNames[team] = cleanName(message.name) || (team === "A" ? "الفريق الأول" : "الفريق الثاني")
        broadcast(room)
        return
      }
      if (message.type === "start") {
        if (socket.connection.role !== "host") throw new Error("المضيف فقط يبدأ المباراة.")
        startGame(room)
        return
      }
      if (!room.game) throw new Error("المباراة لم تبدأ بعد.")
      if (socket.connection.role !== "host") throw new Error("المضيف والحكم فقط يتحكمان في المباراة.")
      if (message.type === "correct") {
        if (room.game.phase !== "playing" || room.game.paused) throw new Error("لا يمكن تسجيل إجابة الآن.")
        room.game.activeTeam = room.game.activeTeam === "A" ? "B" : "A"
        nextItem(room)
        broadcast(room)
        return
      }
      if (message.type === "skip") {
        if (room.game.phase !== "playing" || room.game.paused) throw new Error("لا يمكن التخطي الآن.")
        const active = room.game.activeTeam
        room.game.timers[active] = Math.max(0, room.game.timers[active] - 3)
        if (room.game.timers[active] === 0) endRound(room, active === "A" ? "B" : "A")
        else { nextItem(room); broadcast(room) }
        return
      }
      if (message.type === "pause") {
        if (room.game.phase !== "playing") throw new Error("لا يمكن الإيقاف الآن.")
        room.game.paused = !room.game.paused
        broadcast(room)
        return
      }
      if (message.type === "nextRound") {
        if (room.game.phase !== "roundEnd") throw new Error("الجولة لم تنته بعد.")
        room.game.round += 1
        startRound(room)
        return
      }
      if (message.type === "rematch") {
        if (room.game.phase !== "matchEnd") throw new Error("المباراة لم تنته بعد.")
        room.game = {
          phase: "playing", paused: false, round: 1, roundWins: { A: 0, B: 0 },
          timers: { A: room.teamDurationSeconds, B: room.teamDurationSeconds },
          activeTeam: "A", roundWinner: null, matchWinner: null,
          usedConceptIds: new Set(),
          usedIds: new Set(), item: null,
        }
        startRound(room)
        return
      }
      throw new Error("إجراء غير معروف.")
    } catch (error) {
      sendError(socket, error.message || "تعذر تنفيذ الإجراء.")
    }
  }).catch((error) => sendError(socket, error.message || "تعذر تنفيذ الإجراء."))
}

function handleClose(socket) {
  const connection = socket.connection
  if (!connection) return
  const room = rooms.get(connection.roomCode)
  socket.connection = null
  if (!room) return
  room.sockets.delete(socket)
  if (room.hostId === connection.playerId) {
    room.members.delete(connection.playerId)
  } else {
    room.members.delete(connection.playerId)
  }
  if (!room.members.size) deleteRoom(room)
  else {
    if (room.hostId === connection.playerId) {
      const nextHost = room.members.values().next().value
      room.hostId = nextHost.id
      nextHost.isHost = true
      for (const client of room.sockets) if (client.connection) client.connection.role = client.connection.playerId === nextHost.id ? "host" : "player"
    }
    broadcast(room)
  }
}

function attachDominionServer() {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 8192 })
  webSocketServer.on("connection", (socket) => {
    socket.on("message", (raw) => handleMessage(socket, raw))
    socket.on("close", () => handleClose(socket))
  })
  return webSocketServer
}

module.exports = { attachDominionServer, authenticateMember, assertRoomFriends, CHALLENGE_CATEGORIES, ITEM_DECK, PHOTO_BY_ANSWER, COUNTRY_FLAGS, resolveChallengeImage, listChallengeCatalogPage, CHALLENGE_CONCEPT_CATALOG }
