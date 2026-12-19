const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomInt, randomUUID } = require("node:crypto");
const WebSocket = require("ws");
const QRCode = require("qrcode");
const localEnvFile = path.join(__dirname, ".env.local");
if (fs.existsSync(localEnvFile)) {
  if (typeof process.loadEnvFile !== "function") {
    throw new Error("Loading .env.local requires Node.js 20.12 or newer.");
  }
  process.loadEnvFile(localEnvFile);
}
const { attachDominionServer, CHALLENGE_CATEGORIES, listChallengeCatalogPage, findChallengeCatalogItem } = require("./server/dominion-server.cjs");
const { attachActorServer } = require("./server/actor-server.cjs");
const { MAX_PLAYERS: ACTOR_MAX_PLAYERS, MAX_ROUNDS: ACTOR_MAX_ROUNDS } = require("./server/actor-engine.cjs");
const { createPushDelivery } = require("./server/push-delivery.cjs");
const pushDelivery = createPushDelivery({ webPush: require("web-push") });
const { createImageGameServer } = require("./server/image-game-server.cjs");
const { AccessToken } = require("livekit-server-sdk");
const { createLiveKitCallTokenService } = require("./server/livekit-call-token.cjs");

const PORT = Number(process.env.PORT) || 3000;
const GAME_PUBLIC_DIR = path.join(__dirname, "public", "game");
const DOMINION_PUBLIC_DIR = path.join(__dirname, "public", "dominion");
const ACTOR_PUBLIC_DIR = path.join(__dirname, "public", "actor");
const IMAGE_GAME_PUBLIC_DIR = path.join(__dirname, "public", "image-game");
const APP_DIST_DIR = path.join(__dirname, "dist");
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
};
const IMAGE_UPLOAD_LIMIT = 20 * 1024 * 1024;
const liveKitCallTokens = createLiveKitCallTokenService({ AccessToken });

function readJsonBody(request, limit = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let exceeded = false;
    request.on("data", (chunk) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > limit) {
        exceeded = true;
        reject(new Error("Request body is too large."));
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (exceeded) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks, size).toString("utf8")));
      } catch {
        reject(new Error("Request body is not valid JSON."));
      }
    });
    request.on("error", (error) => {
      if (!exceeded) reject(error);
    });
  });
}

function readImageUpload(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let exceeded = false;
    request.on("data", (chunk) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > IMAGE_UPLOAD_LIMIT) {
        exceeded = true;
        reject(new Error("حجم الصورة يتجاوز الحد الأقصى البالغ 20 ميغابايت."));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (!exceeded) resolve(Buffer.concat(chunks, size));
    });
    request.on("error", (error) => {
      if (!exceeded) reject(error);
    });
  });
}

const QUESTIONS = [
  {
    category: "الطعام والشراب",
    question: "ما المشروب الذي يوضع غالباً على مائدة فطور عائلة جزائرية؟",
    answers: [
      { text: "القهوة", points: 28, aliases: ["قهوه", "قهوة جزائرية"] },
      { text: "القهوة بالحليب", points: 21, aliases: ["قهوة حليب", "كافي بالحليب"] },
      { text: "الحليب", points: 14 },
      { text: "الشاي بالنعناع", points: 10, aliases: ["أتاي", "الشاي"] },
      { text: "اللبن", points: 8, aliases: ["لبن"] },
      { text: "عصير البرتقال", points: 6, aliases: ["عصير"] },
      { text: "الرايب", points: 5, aliases: ["رايب"] },
      { text: "الشاي الصحراوي", points: 3, aliases: ["أتاي صحراوي"] },
      { text: "حليب بالشوكولاتة", points: 3, aliases: ["كاكاو بالحليب"] },
      { text: "الماء", points: 2 },
    ],
  },
  {
    category: "المطبخ الجزائري",
    question: "أي طبق جزائري تقليدي يجتمع حوله أفراد العائلة في مناسبة؟",
    answers: [
      { text: "الكسكس", points: 26, aliases: ["كسكس", "كسكسي"] },
      { text: "الشخشوخة", points: 18, aliases: ["شخشوخة", "شخشوخه"] },
      { text: "الرشتة", points: 13, aliases: ["رشتة", "رشته"] },
      { text: "المحاجب", points: 10, aliases: ["محاجب"] },
      { text: "الشوربة", points: 8, aliases: ["شوربة", "شربة"] },
      { text: "الطاجين", points: 7, aliases: ["طاجين"] },
      { text: "الدولمة", points: 6, aliases: ["دولمة"] },
      { text: "البوراك", points: 5, aliases: ["بوراك", "بريك"] },
      { text: "المثوم", points: 4, aliases: ["مثوم"] },
      { text: "البركوكس", points: 3, aliases: ["بركوكس"] },
    ],
  },
  {
    category: "الوجبات السريعة",
    question: "ما الوجبة السريعة التي يطلبها الشباب عادةً من محل جزائري؟",
    answers: [
      { text: "التاكوس", points: 24, aliases: ["تاكوس", "طاكوس", "تاكوس جزائري"] },
      { text: "البيتزا", points: 19, aliases: ["بيتزا"] },
      { text: "ساندويتش الشاورما", points: 14, aliases: ["شاورما", "سندويتش شاورما"] },
      { text: "فريت أوملات", points: 10, aliases: ["سندويتش فريت أوملات", "بطاطا وبيض"] },
      { text: "المحاجب", points: 8, aliases: ["محاجب"] },
      { text: "ساندويتش الكاشير", points: 7, aliases: ["كاشير", "سندويتش كاشير"] },
      { text: "البانيني", points: 6, aliases: ["بانيني"] },
      { text: "الكريب المالح", points: 5, aliases: ["كريب"] },
      { text: "مطلوع محشو", points: 4, aliases: ["خبز المطلوع"] },
      { text: "سندويتش الدجاج", points: 3, aliases: ["دجاج"] },
    ],
  },
  {
    category: "الحياة اليومية",
    question: "ما وسيلة النقل التي يستعملها الجزائريون غالباً داخل المدينة؟",
    answers: [
      { text: "السيارة", points: 25, aliases: ["سيارة"] },
      { text: "الحافلة", points: 20, aliases: ["الباص", "باص"] },
      { text: "سيارة الأجرة", points: 15, aliases: ["تاكسي", "طاكسي"] },
      { text: "المشي", points: 10 },
      { text: "الترام", points: 8, aliases: ["الترامواي"] },
      { text: "مترو الجزائر", points: 7, aliases: ["المترو"] },
      { text: "القطار", points: 5 },
      { text: "حافلة صغيرة", points: 4, aliases: ["ميني باص", "ميني بوس"] },
      { text: "الدراجة النارية", points: 3, aliases: ["موتوسيكل"] },
      { text: "النقل الجماعي غير الرسمي", points: 3, aliases: ["كلوندستان", "كلونديستان"] },
    ],
  },
  {
    category: "التكنولوجيا",
    question: "ما التطبيق الذي يستعمله الجزائريون كثيراً على الهاتف؟",
    answers: [
      { text: "فيسبوك", points: 26, aliases: ["Facebook"] },
      { text: "تيك توك", points: 20, aliases: ["TikTok"] },
      { text: "واتساب", points: 15, aliases: ["WhatsApp"] },
      { text: "يوتيوب", points: 10, aliases: ["YouTube"] },
      { text: "ماسنجر", points: 7, aliases: ["Messenger"] },
      { text: "إنستغرام", points: 6, aliases: ["Instagram"] },
      { text: "تلغرام", points: 5, aliases: ["Telegram"] },
      { text: "بريدي موب", points: 4, aliases: ["BaridiMob"] },
      { text: "متصفح الإنترنت", points: 4, aliases: ["غوغل", "كروم"] },
      { text: "تطبيقات القنوات الجزائرية", points: 3 },
    ],
  },
  {
    category: "الترفيه",
    question: "ما المحتوى الجزائري الذي يتابعه الناس مساءً على التلفاز؟",
    answers: [
      { text: "مسلسلات جزائرية", points: 24, aliases: ["مسلسل جزائري", "الدراما الجزائرية"] },
      { text: "مباريات المنتخب أو الأندية الجزائرية", points: 20, aliases: ["مباريات كرة القدم", "الخضر"] },
      { text: "السكاتشات الكوميدية الجزائرية", points: 17, aliases: ["كوميديا جزائرية", "سكاتش"] },
      { text: "نشرات الأخبار الجزائرية", points: 12, aliases: ["الأخبار"] },
      { text: "الكاميرا الخفية الجزائرية", points: 8, aliases: ["كاميرا خفية"] },
      { text: "برامج الطبخ الجزائري", points: 5, aliases: ["الطبخ"] },
      { text: "أفلام جزائرية", points: 4, aliases: ["فيلم جزائري"] },
      { text: "حفلات الراي والأغنية الجزائرية", points: 4, aliases: ["الراي", "الأغاني الجزائرية"] },
      { text: "برامج دينية جزائرية", points: 3 },
      { text: "وثائقيات عن الجزائر", points: 3, aliases: ["وثائقي جزائري"] },
    ],
  },
  {
    category: "الترفيه",
    question: "أين تفضّل العائلة الجزائرية التنزه في عطلة نهاية الأسبوع؟",
    answers: [
      { text: "زيارة الأهل", points: 23, aliases: ["الأهل", "زيارة العائلة", "العائلة"] },
      { text: "شاطئ على البحر المتوسط", points: 19, aliases: ["الشاطئ", "البحر"] },
      { text: "واجهة بحرية أو كورنيش", points: 15, aliases: ["الكورنيش", "الواجهة البحرية"] },
      { text: "حديقة عمومية", points: 11, aliases: ["حديقة"] },
      { text: "غابة أو منتزه مثل الشريعة", points: 9, aliases: ["الغابة", "الشريعة"] },
      { text: "مقهى شعبي", points: 7, aliases: ["المقهى"] },
      { text: "المدينة القديمة أو القصبة", points: 5, aliases: ["القصبة", "المدينة القديمة"] },
      { text: "مركز تجاري جزائري", points: 4, aliases: ["مول", "مركز التسوق"] },
      { text: "جبال جرجرة", points: 4, aliases: ["جرجرة"] },
      { text: "واحة صحراوية", points: 3, aliases: ["واحة"] },
    ],
  },
  {
    category: "الضيافة",
    question: "ماذا يقدم المضيف الجزائري غالباً لضيفه؟",
    answers: [
      { text: "القهوة", points: 26, aliases: ["قهوه"] },
      { text: "الشاي بالنعناع", points: 21, aliases: ["أتاي", "الشاي"] },
      { text: "التمر", points: 15 },
      { text: "قلب اللوز", points: 10, aliases: ["قلب اللوز"] },
      { text: "المقروط", points: 8, aliases: ["مقروط"] },
      { text: "البقلاوة الجزائرية", points: 6, aliases: ["بقلاوة"] },
      { text: "الغريبية", points: 5, aliases: ["قريوش"] },
      { text: "فاكهة الموسم", points: 3, aliases: ["الفاكهة"] },
      { text: "الرايب أو اللبن", points: 3, aliases: ["رايب", "لبن"] },
      { text: "المكسرات", points: 3 },
    ],
  },
  {
    category: "المناسبات",
    question: "ما الهدية التي يحملها الجزائري غالباً عند زيارة عائلية أو مناسبة؟",
    answers: [
      { text: "علبة حلويات جزائرية", points: 24, aliases: ["حلويات", "مقروط", "بقلاوة"] },
      { text: "سلة فواكه", points: 20, aliases: ["فاكهة"] },
      { text: "التمر", points: 14 },
      { text: "صينية معجنات منزلية", points: 11, aliases: ["معجنات"] },
      { text: "باقة ورد", points: 10, aliases: ["زهور", "ورد"] },
      { text: "ملابس للأطفال", points: 7, aliases: ["ملابس"] },
      { text: "العطر", points: 5, aliases: ["عطور"] },
      { text: "مبلغ نقدي في العيد", points: 4, aliases: ["نقود", "مال"] },
      { text: "حلي تقليدي", points: 3, aliases: ["مجوهرات"] },
      { text: "مصحف شريف", points: 2, aliases: ["قرآن"] },
    ],
  },
  {
    category: "الذوق الشخصي",
    question: "أي لون يختاره الناس غالباً في اللباس التقليدي الجزائري للأعياد والأعراس؟",
    answers: [
      { text: "الأبيض", points: 27, aliases: ["ابيض"] },
      { text: "الذهبي", points: 20, aliases: ["ذهبي"] },
      { text: "الأخضر", points: 14, aliases: ["اخضر"] },
      { text: "الأحمر", points: 10, aliases: ["احمر"] },
      { text: "الأزرق", points: 7, aliases: ["ازرق"] },
      { text: "العنابي", points: 6, aliases: ["خمري"] },
      { text: "الوردي", points: 5, aliases: ["زهري"] },
      { text: "الأسود", points: 4, aliases: ["اسود"] },
      { text: "الفضي", points: 4, aliases: ["فضي"] },
      { text: "البنفسجي", points: 3, aliases: ["موف"] },
    ],
  },
  {
    category: "معلومات عامة",
    question: "أي رمز أو مكان يذكّر الجزائري ببلاده فوراً؟",
    answers: [
      { text: "الصحراء الكبرى", points: 20, aliases: ["الصحراء"] },
      { text: "قصبة الجزائر", points: 18, aliases: ["القصبة"] },
      { text: "مقام الشهيد", points: 13 },
      { text: "العلم الجزائري", points: 11, aliases: ["العلم"] },
      { text: "طاسيلي ناجر", points: 10, aliases: ["الطاسيلي"] },
      { text: "جبال الهقار", points: 9, aliases: ["الهقار", "الأهقار"] },
      { text: "آثار تيمقاد", points: 7, aliases: ["تيمقاد"] },
      { text: "وادي مزاب", points: 5, aliases: ["غرداية"] },
      { text: "جبال جرجرة", points: 4, aliases: ["جرجرة"] },
      { text: "أغنية الراي الجزائرية", points: 3, aliases: ["الراي"] },
    ],
  },
  {
    category: "إسلاميات",
    question: "بماذا يحرص كثير من الجزائريين على التقرب إلى الله في رمضان؟",
    answers: [
      { text: "الصيام", points: 23 },
      { text: "قراءة القرآن", points: 20 },
      { text: "صلاة التراويح في المسجد", points: 17, aliases: ["التراويح"] },
      { text: "الإفطار مع العائلة", points: 12, aliases: ["لمة العائلة", "الإفطار الجماعي"] },
      { text: "الصدقة ومساعدة المحتاجين", points: 9, aliases: ["الصدقة"] },
      { text: "الدعاء", points: 7 },
      { text: "قيام ليلة القدر", points: 5, aliases: ["ليلة القدر"] },
      { text: "إخراج زكاة الفطر", points: 3, aliases: ["زكاة الفطر"] },
      { text: "صلة الرحم", points: 2 },
      { text: "إطعام الصائم", points: 2 },
    ],
  },
  {
    category: "الحيوانات",
    question: "أي حيوان معروف في البرية الجزائرية والصحراء أو الجبال؟",
    answers: [
      { text: "الفنك", points: 27, aliases: ["ثعلب الصحراء"] },
      { text: "الجمل", points: 20, aliases: ["الناقة"] },
      { text: "غزال دوركاس", points: 14, aliases: ["الغزال"] },
      { text: "قرد الماغو", points: 10, aliases: ["الماغو", "قرد بربري"] },
      { text: "كبش بربري", points: 8, aliases: ["الأروي"] },
      { text: "الخنزير البري", points: 5 },
      { text: "الأيل البربري", points: 5, aliases: ["أيل الأطلس"] },
      { text: "ابن آوى", points: 4 },
      { text: "الثعلب الأحمر", points: 4 },
      { text: "النحام الوردي", points: 3, aliases: ["الفلامنغو"] },
    ],
  },
  {
    category: "الطبيعة",
    question: "أي منظر طبيعي جزائري يحب الناس زيارته أو مشاهدته؟",
    answers: [
      { text: "شواطئ البحر المتوسط", points: 24, aliases: ["البحر"] },
      { text: "جبال جرجرة", points: 20, aliases: ["جرجرة"] },
      { text: "صحراء الهقار", points: 15, aliases: ["الهقار", "الصحراء"] },
      { text: "طاسيلي ناجر", points: 11, aliases: ["الطاسيلي"] },
      { text: "غابات الشريعة", points: 9, aliases: ["الشريعة", "الغابات"] },
      { text: "واحات الجنوب", points: 7, aliases: ["الواحات"] },
      { text: "بحيرات الشطوط", points: 5, aliases: ["الشط"] },
      { text: "شلالات تلمسان", points: 4, aliases: ["الشلالات"] },
      { text: "ثلوج جبال الأوراس", points: 3, aliases: ["الأوراس", "الثلوج"] },
      { text: "وادي مزاب", points: 2, aliases: ["غرداية"] },
    ],
  },
  {
    category: "العلوم",
    question: "أي موضوع علمي مرتبط بالجزائر يثير فضول الناس أكثر؟",
    answers: [
      { text: "الطاقة الشمسية في الصحراء", points: 22, aliases: ["الطاقة الشمسية"] },
      { text: "النفط والغاز في حاسي مسعود", points: 18, aliases: ["النفط", "الغاز", "حاسي مسعود"] },
      { text: "تحلية مياه البحر", points: 14, aliases: ["تحلية المياه"] },
      { text: "التصحر في المناطق الصحراوية", points: 12, aliases: ["التصحر"] },
      { text: "زراعة النخيل وإنتاج التمور", points: 9, aliases: ["النخيل", "التمور"] },
      { text: "الزلازل في شمال الجزائر", points: 7, aliases: ["الزلازل"] },
      { text: "المياه الجوفية في الصحراء", points: 6, aliases: ["المياه الجوفية"] },
      { text: "التنوع الحيوي في الطاسيلي", points: 5, aliases: ["التنوع الحيوي"] },
      { text: "الحياة البحرية في المتوسط", points: 4, aliases: ["البحر المتوسط"] },
      { text: "الرياح واستغلالها للطاقة", points: 3, aliases: ["طاقة الرياح"] },
    ],
  },
  {
    category: "الجغرافيا",
    question: "أي معلم جغرافي جزائري يتبادر إلى الأذهان أولاً؟",
    answers: [
      { text: "الصحراء الكبرى", points: 20, aliases: ["الصحراء"] },
      { text: "جبال الهقار", points: 16, aliases: ["الهقار", "الأهقار"] },
      { text: "طاسيلي ناجر", points: 14, aliases: ["الطاسيلي"] },
      { text: "جبال جرجرة", points: 12, aliases: ["جرجرة"] },
      { text: "الساحل الجزائري على المتوسط", points: 10, aliases: ["البحر المتوسط"] },
      { text: "وادي مزاب", points: 8, aliases: ["غرداية"] },
      { text: "شط ملغيغ", points: 7, aliases: ["الشطوط"] },
      { text: "جبال الأوراس", points: 5, aliases: ["الأوراس"] },
      { text: "جبال تلمسان", points: 4, aliases: ["تلمسان"] },
      { text: "الهضاب العليا", points: 4 },
    ],
  },
  {
    category: "التاريخ والحضارات",
    question: "أي محطة من تاريخ الجزائر يتذكرها الناس أولاً؟",
    answers: [
      { text: "الثورة التحريرية سنة 1954", points: 28, aliases: ["ثورة نوفمبر", "أول نوفمبر"] },
      { text: "استقلال الجزائر سنة 1962", points: 18, aliases: ["الاستقلال"] },
      { text: "الأمير عبد القادر ومقاومته", points: 16, aliases: ["الأمير عبد القادر"] },
      { text: "الاحتلال الفرنسي سنة 1830", points: 12, aliases: ["الاحتلال الفرنسي"] },
      { text: "مملكة نوميديا", points: 8, aliases: ["نوميديا"] },
      { text: "الملك ماسينيسا", points: 7, aliases: ["ماسينيسا"] },
      { text: "مؤتمر الصومام", points: 5, aliases: ["الصومام"] },
      { text: "مقاومة لالة فاطمة نسومر", points: 3, aliases: ["فاطمة نسومر"] },
      { text: "ثورة المقراني", points: 2, aliases: ["المقراني"] },
      { text: "آثار تيمقاد الرومانية", points: 1, aliases: ["تيمقاد"] },
    ],
  },
  {
    category: "الرياضة",
    question: "ما الرياضة الأكثر متابعة بين الجزائريين؟",
    answers: [
      { text: "كرة القدم والمنتخب الجزائري", points: 40, aliases: ["كرة القدم", "الخضر"] },
      { text: "كرة اليد", points: 15 },
      { text: "الملاكمة الجزائرية", points: 10, aliases: ["الملاكمة"] },
      { text: "ألعاب القوى", points: 8 },
      { text: "الجودو", points: 7 },
      { text: "كرة السلة", points: 7 },
      { text: "الكرة الطائرة", points: 5 },
      { text: "سباقات الدراجات", points: 3, aliases: ["الدراجات"] },
      { text: "الكاراتيه", points: 3 },
      { text: "الكرة الحديدية", points: 2, aliases: ["البول"] },
    ],
  },
  {
    category: "التكنولوجيا والاختراعات",
    question: "أي خدمة رقمية جزائرية يستعملها المواطن في معاملاته اليومية؟",
    answers: [
      { text: "تطبيق بريدي موب", points: 23, aliases: ["بريدي موب", "BaridiMob"] },
      { text: "البطاقة الذهبية", points: 20, aliases: ["الذهبية"] },
      { text: "الدفع الإلكتروني للفواتير", points: 18, aliases: ["الدفع الإلكتروني"] },
      { text: "خدمات بريد الجزائر عبر الإنترنت", points: 12, aliases: ["بريد الجزائر"] },
      { text: "فضاء الأولياء", points: 8, aliases: ["منصة الأولياء"] },
      { text: "تطبيقات البنوك الجزائرية", points: 6, aliases: ["تطبيق البنك"] },
      { text: "خدمات اتصالات الجزائر الرقمية", points: 5, aliases: ["اتصالات الجزائر"] },
      { text: "التسجيل الجامعي الإلكتروني", points: 4, aliases: ["التسجيلات الجامعية"] },
      { text: "الدفع عبر رمز الاستجابة السريعة", points: 2, aliases: ["QR", "كيو آر"] },
      { text: "منصات الخدمات الإدارية", points: 2, aliases: ["الإدارة الإلكترونية"] },
    ],
  },
  {
    category: "اللغة والأدب",
    question: "أي أديب جزائري يعرف القراء اسمه أو أحد كتبه؟",
    answers: [
      { text: "أحلام مستغانمي", points: 24, aliases: ["أحلام"] },
      { text: "آسيا جبار", points: 20, aliases: ["آسيا جبار"] },
      { text: "كاتب ياسين", points: 15, aliases: ["كاتب ياسين"] },
      { text: "محمد ديب", points: 10 },
      { text: "مولود معمري", points: 8 },
      { text: "مولود فرعون", points: 7 },
      { text: "ياسمينة خضرا", points: 6, aliases: ["ياسمينة خضرة"] },
      { text: "مالك حداد", points: 4 },
      { text: "عبد الحميد بن هدوقة", points: 3, aliases: ["بن هدوقة"] },
      { text: "رشيد بوجدرة", points: 3 },
    ],
  },
  {
    category: "الألعاب والهوايات",
    question: "ما النشاط الذي يستمتع به الشباب الجزائري في وقت الفراغ؟",
    answers: [
      { text: "لعب كرة القدم مع الأصدقاء", points: 20, aliases: ["كرة القدم"] },
      { text: "لعب الدومينو في المقهى", points: 18, aliases: ["الدومينو"] },
      { text: "ألعاب الفيديو", points: 15, aliases: ["البلايستيشن"] },
      { text: "التمشية على الكورنيش", points: 12, aliases: ["التمشية"] },
      { text: "الاستماع إلى الراي", points: 9, aliases: ["الراي"] },
      { text: "الذهاب إلى الشاطئ", points: 7, aliases: ["البحر"] },
      { text: "التخييم في الجبال أو الصحراء", points: 6, aliases: ["التخييم"] },
      { text: "لعب الورق", points: 5, aliases: ["الكارطة"] },
      { text: "ركوب الخيل", points: 4 },
      { text: "الشطرنج", points: 4 },
    ],
  },
  {
    category: "المهن والأعمال",
    question: "أي مهنة يحلم طفل جزائري غالباً بممارستها عندما يكبر؟",
    answers: [
      { text: "الطبيب", points: 22 },
      { text: "أستاذ في مدرسة جزائرية", points: 14, aliases: ["معلم", "أستاذ"] },
      { text: "لاعب في المنتخب الجزائري", points: 13, aliases: ["لاعب كرة قدم", "الخضر"] },
      { text: "مهندس في سوناطراك", points: 12, aliases: ["مهندس", "سوناطراك"] },
      { text: "شرطي أو دركي", points: 10, aliases: ["شرطي", "دركي"] },
      { text: "طيار في الخطوط الجوية الجزائرية", points: 9, aliases: ["طيار"] },
      { text: "محامٍ", points: 7, aliases: ["محامي"] },
      { text: "صحفي في قناة جزائرية", points: 5, aliases: ["صحفي"] },
      { text: "جندي في الجيش الوطني", points: 4, aliases: ["جندي", "عسكري"] },
      { text: "رائد أعمال جزائري", points: 4, aliases: ["صاحب مشروع"] },
    ],
  },
];

const FINALE = {
  category: "الفرصة الأخيرة",
  question: "أي حلوى جزائرية تقدم غالباً مع القهوة في زيارة عائلية؟",
  answers: [
    { text: "المقروط", points: 24, aliases: ["مقروط", "مقروض"] },
    { text: "البقلاوة الجزائرية", points: 20, aliases: ["بقلاوة"] },
    { text: "قلب اللوز", points: 16, aliases: ["قلب اللوز"] },
    { text: "الغريبية", points: 12, aliases: ["غريبية"] },
    { text: "قريوش", points: 8, aliases: ["غريوش"] },
    { text: "الزلابية", points: 6, aliases: ["زلبية"] },
    { text: "التشاراك", points: 4, aliases: ["تشاراك"] },
    { text: "طمينة", points: 4, aliases: ["طمينة"] },
    { text: "مقروط اللوز", points: 3, aliases: ["مقروط باللوز"] },
    { text: "خبز التونس", points: 3, aliases: ["خبز تونس"] },
  ],
};

const rooms = new Map();
const PLAYER_LIMITS = [2, 4, 12, 24];
const ANSWER_TIMES = [10, 15, 20, 30, 45];
const ROUND_MULTIPLIERS = [1, 2, 3];
const AVATARS = ["😀", "😎", "🥳", "🦊", "🐯", "🐼", "🦁", "🚀", "⭐", "⚽"];
const DEFAULT_TEAMS = {
  red: { name: "الفريق الأول", color: "#ff6b73" },
  blue: { name: "الفريق الثاني", color: "#70a5ff" },
};
const CATEGORIES = Array.from(new Set(QUESTIONS.map((question) => question.category)));

function oppositeTeam(team) {
  return team === "red" ? "blue" : "red";
}

function send(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function sendError(socket, message) {
  send(socket, { type: "error", message });
}

function publicState(room, isHost) {
  const state = room.state;
  const question = state.question
    ? {
        ...(isHost
          ? {
              category: state.question.category,
              question: state.question.question,
            }
          : {}),
        answers: Array.isArray(state.question.answers)
          ? state.question.answers.map((answer, index) => {
              if (isHost) {
                return {
                  text: answer.text,
                  points: answer.points,
                  aliases: answer.aliases || [],
                };
              }
              return state.revealed[index]
                ? { text: answer.text, points: answer.points }
                : { text: null, points: null };
            })
          : [],
      }
    : null;

  return {
    ...state,
    pendingAnswer: isHost ? state.pendingAnswer : null,
    judgmentPending: Boolean(state.pendingAnswer),
    question,
    roomName: room.settings.roomName,
    teams: room.settings.teams,
    settings: room.settings,
    players: Array.from(room.players.values()).map((player) => ({
      id: player.id,
      name: player.name,
      team: player.team,
      avatar: player.avatar,
      buzzes: player.buzzes,
    })),
    code: room.code,
  };
}

function broadcast(room) {
  for (const socket of room.sockets) {
    send(socket, {
      type: "state",
      state: publicState(room, socket.connection.role === "host"),
      me: socket.connection.playerId || null,
      role: socket.connection.role,
    });
  }
}

function makeRoomCode() {
  let code;
  do {
    code = String(randomInt(100000, 1000000));
  } while (rooms.has(code));
  return code;
}

function shuffledIndexes(length) {
  const indexes = Array.from({ length }, (_, index) => index);
  for (let index = indexes.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [indexes[index], indexes[swapIndex]] = [indexes[swapIndex], indexes[index]];
  }
  return indexes;
}

function validateRoomSettings(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  const roomName = typeof input.roomName === "string"
    ? input.roomName.trim().slice(0, 32)
    : "مباراة الأصدقاء";
  const roundCount = input.roundCount === undefined ? 6 : Number(input.roundCount);
  const answerSeconds = input.answerSeconds === undefined ? 20 : Number(input.answerSeconds);
  const maxPlayers = input.maxPlayers === undefined ? 24 : Number(input.maxPlayers);
  const initialMultiplier = input.multiplier === undefined ? 1 : Number(input.multiplier);
  if (input.categories !== undefined && !Array.isArray(input.categories)) {
    return { error: "قائمة الفئات غير صالحة." };
  }
  const requestedCategories = input.categories === undefined ? CATEGORIES : input.categories;
  if (requestedCategories.some((category) => !CATEGORIES.includes(category))) {
    return { error: "تتضمن الفئات المختارة خياراً غير صالح." };
  }
  const categories = Array.from(new Set(requestedCategories));
  const teams = {};

  if (!roomName) return { error: "اكتب اسم المباراة." };
  if (!Number.isInteger(roundCount) || roundCount < 6 || roundCount > 10) {
    return { error: "اختر عدداً من 6 إلى 10 جولات." };
  }
  if (!ANSWER_TIMES.includes(answerSeconds)) {
    return { error: "اختر وقت إجابة متاحاً." };
  }
  if (!PLAYER_LIMITS.includes(maxPlayers)) {
    return { error: "اختر حداً متاحاً لعدد اللاعبين." };
  }
  if (!ROUND_MULTIPLIERS.includes(initialMultiplier)) {
    return { error: "اختر مضاعف نقاط متاحاً." };
  }
  if (categories.length === 0) {
    return { error: "اختر فئة واحدة على الأقل." };
  }
  const questions = QUESTIONS.filter((question) => categories.includes(question.category));
  if (questions.length < roundCount) {
    return { error: `الفئات المختارة توفر ${questions.length} أسئلة فقط؛ اختر فئات تكفي ${roundCount} جولات.` };
  }

  for (const team of ["red", "blue"]) {
    const rawTeam = input.teams ? input.teams[team] : DEFAULT_TEAMS[team];
    const name = typeof rawTeam?.name === "string" ? rawTeam.name.trim().slice(0, 20) : "";
    const color = typeof rawTeam?.color === "string" ? rawTeam.color : "";
    if (!name) return { error: "اكتب اسماً لكل فريق." };
    if (!/^#[0-9a-f]{6}$/i.test(color)) return { error: "اختر لوناً صالحاً لكل فريق." };
    teams[team] = { name, color };
  }

  return {
    settings: {
      roomName,
      teams,
      roundCount,
      categories,
      answerSeconds,
      maxPlayers,
    },
    questions,
    initialMultiplier,
  };
}

function createRoom(socket, config) {
  const code = makeRoomCode();
  const hostId = randomUUID();
  const room = {
    code,
    hostId,
    settings: config.settings,
    questions: config.questions,
    players: new Map(),
    sockets: new Set([socket]),
    questionOrder: shuffledIndexes(config.questions.length),
    usedQuestions: new Set(),
    currentQuestionIndex: null,
    answerTimer: null,
    state: {
      phase: "lobby",
      round: 0,
      roundCount: config.settings.roundCount,
      scores: { red: 0, blue: 0 },
      roundPoints: 0,
      roundAward: 0,
      strikes: 0,
      mistakeSequence: 0,
      mistakeTeam: null,
      pendingAnswer: null,
      question: null,
      revealed: [],
      activeTeam: null,
      stealTeam: null,
      firstBuzzTeam: null,
      replyTeam: null,
      choiceTeam: null,
      firstFaceoffScore: null,
      replyFaceoffScore: null,
      nextMultiplier: config.initialMultiplier,
      roundMultiplier: 1,
      turnDeadline: null,
      winner: null,
      finalTeam: null,
      mvpName: null,
    },
  };
  rooms.set(code, room);
  socket.connection = { roomCode: code, role: "host", playerId: hostId };
  broadcast(room);
}

function joinRoom(socket, code, name, team, avatar) {
  const room = rooms.get(code);
  if (!room) {
    sendError(socket, "لم نجد هذه الغرفة. تأكد من الرمز وحاول مجدداً.");
    return;
  }
  if (!["red", "blue"].includes(team)) {
    sendError(socket, "اختر فريقاً للانضمام.");
    return;
  }
  if (room.state.phase !== "lobby") {
    sendError(socket, "بدأت اللعبة بالفعل، لا يمكن الانضمام الآن.");
    return;
  }
  if (room.players.size >= room.settings.maxPlayers) {
    sendError(socket, "اكتمل الحد الأقصى للاعبين في هذه الغرفة.");
    return;
  }
  const playerId = randomUUID();
  room.players.set(playerId, {
    id: playerId,
    name,
    team,
    avatar: AVATARS.includes(avatar) ? avatar : "⭐",
    buzzes: 0,
  });
  room.sockets.add(socket);
  socket.connection = { roomCode: code, role: "player", playerId };
  broadcast(room);
}

function endRound(room, winningTeam) {
  const state = room.state;
  clearAnswerTimer(room);
  state.pendingAnswer = null;
  state.winner = winningTeam;
  state.roundAward = state.roundPoints * state.roundMultiplier;
  state.scores[winningTeam] += state.roundAward;
  state.phase = "result";
  state.finalTeam = null;
}

function finishGame(room, winningTeam) {
  clearAnswerTimer(room);
  room.state.pendingAnswer = null;
  const winner = Array.from(room.players.values())
    .filter((player) => player.team === winningTeam)
    .sort((left, right) => right.buzzes - left.buzzes)[0];
  room.state.winner = winningTeam;
  room.state.mvpName = winner ? winner.name : null;
  room.state.phase = "finished";
}

function clearAnswerTimer(room) {
  if (room.answerTimer) {
    clearTimeout(room.answerTimer);
    room.answerTimer = null;
  }
  room.state.turnDeadline = null;
}

function recordMistake(state, team) {
  state.mistakeSequence += 1;
  state.mistakeTeam = team;
}

function startAnswerTimer(room) {
  clearAnswerTimer(room);
  const state = room.state;
  if (!["faceoffAnswer", "faceoffReply", "playing", "steal", "finale"].includes(state.phase)) return;

  const deadline = Date.now() + room.settings.answerSeconds * 1000;
  state.turnDeadline = deadline;
  room.answerTimer = setTimeout(() => {
    if (room.state.turnDeadline !== deadline) return;
    room.answerTimer = null;
    room.state.turnDeadline = null;

    if (room.state.phase === "finale") {
      recordMistake(room.state, room.state.finalTeam);
      room.state.revealed.fill(true);
      finishGame(room, oppositeTeam(room.state.finalTeam));
    } else if (room.state.phase === "faceoffAnswer") {
      room.state.firstFaceoffScore = 0;
      room.state.replyTeam = oppositeTeam(room.state.firstBuzzTeam);
      room.state.phase = "faceoffReply";
      startAnswerTimer(room);
    } else if (room.state.phase === "faceoffReply") {
      resolveFaceoff(room, 0);
    } else if (room.state.phase === "steal") {
      recordMistake(room.state, room.state.stealTeam);
      endRound(room, room.state.activeTeam);
    } else if (room.state.phase === "playing") {
      recordMistake(room.state, room.state.activeTeam);
      room.state.strikes += 1;
      if (room.state.strikes >= 3) {
        room.state.stealTeam = oppositeTeam(room.state.activeTeam);
        room.state.phase = "steal";
      }
      startAnswerTimer(room);
    }

    broadcast(room);
  }, room.settings.answerSeconds * 1000);
}

function nextQuestionIndex(room, excludedIndex = null) {
  return room.questionOrder.find(
    (index) => !room.usedQuestions.has(index) && index !== excludedIndex,
  );
}

function startRound(room) {
  const state = room.state;
  if (!["lobby", "result"].includes(state.phase) || state.round >= state.roundCount) {
    return false;
  }
  const questionIndex = nextQuestionIndex(room);
  if (questionIndex === undefined) return false;
  room.usedQuestions.add(questionIndex);
  room.currentQuestionIndex = questionIndex;
  state.round += 1;
  state.question = room.questions[questionIndex];
  state.revealed = state.question.answers.map(() => false);
  state.roundPoints = 0;
  state.roundAward = 0;
  state.strikes = 0;
  state.pendingAnswer = null;
  state.activeTeam = null;
  state.stealTeam = null;
  state.firstBuzzTeam = null;
  state.replyTeam = null;
  state.choiceTeam = null;
  state.firstFaceoffScore = null;
  state.replyFaceoffScore = null;
  state.roundMultiplier = state.nextMultiplier;
  state.winner = null;
  state.phase = "faceoff";
  return true;
}

function startFinale(room) {
  const state = room.state;
  if (state.phase !== "result" || state.round !== state.roundCount) {
    return;
  }
  state.phase = "finale";
  state.question = FINALE;
  state.revealed = FINALE.answers.map(() => false);
  state.finalTeam = state.scores.red <= state.scores.blue ? "red" : "blue";
  state.activeTeam = state.finalTeam;
  state.roundPoints = 0;
  state.roundAward = 0;
  state.strikes = 0;
  state.pendingAnswer = null;
  state.winner = null;
  startAnswerTimer(room);
}

function judgePlayerAnswer(room, action, socket) {
  const state = room.state;
  const pending = state.pendingAnswer;
  if (!pending || pending.phase !== state.phase) {
    sendError(socket, "لا توجد إجابة لاعب بانتظار التقييم.");
    return;
  }
  if (typeof action.matched !== "boolean") {
    sendError(socket, "حدد ما إذا كانت الإجابة تطابق اللوحة.");
    return;
  }

  let answerIndex = null;
  if (action.matched) {
    answerIndex = Number(action.answerIndex);
    if (
      !Number.isInteger(answerIndex) ||
      answerIndex < 0 ||
      answerIndex >= state.question.answers.length ||
      state.revealed[answerIndex] ||
      (pending.phase === "finale" && answerIndex !== 0)
    ) {
      sendError(socket, "اختر إجابة غير مكشوفة وصالحة من اللوحة.");
      return;
    }
  }

  clearAnswerTimer(room);
  state.pendingAnswer = null;
  if (pending.phase === "finale") {
    if (!action.matched) recordMistake(state, state.finalTeam);
    state.revealed.fill(true);
    if (action.matched) {
      const gap = Math.abs(state.scores.red - state.scores.blue);
      state.scores[state.finalTeam] += gap + 1;
      finishGame(room, state.finalTeam);
    } else {
      finishGame(room, oppositeTeam(state.finalTeam));
    }
    return;
  }

  if (action.matched) {
    state.revealed[answerIndex] = true;
    state.roundPoints += state.question.answers[answerIndex].points;
    if (pending.phase === "steal") {
      endRound(room, state.stealTeam);
    } else if (state.revealed.every(Boolean)) {
      endRound(room, state.activeTeam);
    } else {
      startAnswerTimer(room);
    }
    return;
  }

  if (pending.phase === "steal") {
    recordMistake(state, state.stealTeam);
    endRound(room, state.activeTeam);
    return;
  }
  recordMistake(state, state.activeTeam);
  state.strikes += 1;
  if (state.strikes >= 3) {
    state.stealTeam = oppositeTeam(state.activeTeam);
    state.phase = "steal";
  }
  startAnswerTimer(room);
}

function judgeFaceoffAnswer(room, action, socket) {
  const state = room.state;
  if (!["faceoffAnswer", "faceoffReply"].includes(state.phase)) {
    sendError(socket, "لا توجد إجابة مواجهة بانتظار التقييم.");
    return;
  }
  if (typeof action.matched !== "boolean") {
    sendError(socket, "حدد ما إذا كانت الإجابة تطابق اللوحة.");
    return;
  }

  let score = 0;
  if (action.matched) {
    const answerIndex = Number(action.answerIndex);
    if (
      !Number.isInteger(answerIndex) ||
      answerIndex < 0 ||
      answerIndex >= state.question.answers.length ||
      state.revealed[answerIndex]
    ) {
      sendError(socket, "اختر إجابة غير مكشوفة من اللوحة.");
      return;
    }
    state.revealed[answerIndex] = true;
    score = state.question.answers[answerIndex].points;
    state.roundPoints += score;
  }
  clearAnswerTimer(room);

  if (state.phase === "faceoffAnswer") {
    state.firstFaceoffScore = score;
    state.replyTeam = oppositeTeam(state.firstBuzzTeam);
    state.phase = "faceoffReply";
    startAnswerTimer(room);
    return;
  }

  resolveFaceoff(room, score);
}

function resolveFaceoff(room, replyScore) {
  const state = room.state;
  state.replyFaceoffScore = replyScore;
  state.choiceTeam =
    replyScore > (state.firstFaceoffScore || 0)
      ? state.replyTeam
      : state.firstBuzzTeam;
  state.phase = "choice";
}

function revealRoundAnswer(room, action, socket) {
  const state = room.state;
  if (state.phase !== "result") {
    sendError(socket, "يمكن كشف الإجابات المتبقية بعد انتهاء الجولة فقط.");
    return;
  }

  const answerIndex = Number(action.answerIndex);
  if (
    !Number.isInteger(answerIndex) ||
    answerIndex < 0 ||
    answerIndex >= state.question.answers.length
  ) {
    sendError(socket, "اختر إجابة صالحة لكشفها.");
    return;
  }

  state.revealed[answerIndex] = true;
}

function choosePlayOrPass(room, choice) {
  const state = room.state;
  if (state.phase !== "choice" || !["play", "pass"].includes(choice)) return;

  state.activeTeam = choice === "play" ? state.choiceTeam : oppositeTeam(state.choiceTeam);
  state.phase = "playing";
  startAnswerTimer(room);
}

function handleHostAction(room, action, socket) {
  const state = room.state;
  switch (action.type) {
    case "start":
      if (
        state.phase === "lobby" &&
        (!Array.from(room.players.values()).some((player) => player.team === "red") ||
          !Array.from(room.players.values()).some((player) => player.team === "blue"))
      ) {
        sendError(socket, "انضم لاعب واحد على الأقل إلى كل فريق قبل بدء الجولة.");
        break;
      }
      if (!startRound(room)) {
        sendError(socket, "لا توجد أسئلة متاحة لبدء جولة أخرى.");
      }
      break;
    case "changeQuestion":
      if (!["faceoff", "faceoffAnswer", "faceoffReply", "choice", "playing", "steal"].includes(state.phase)) {
        sendError(socket, "لا يمكن تغيير السؤال في هذه المرحلة.");
        break;
      }
      {
        const previousIndex = room.currentQuestionIndex;
        const questionIndex = nextQuestionIndex(room, previousIndex);
        if (questionIndex === undefined) {
          sendError(socket, "لا توجد أسئلة أخرى متاحة للتبديل.");
          break;
        }
        clearAnswerTimer(room);
        if (previousIndex !== null) room.usedQuestions.delete(previousIndex);
        room.usedQuestions.add(questionIndex);
        room.currentQuestionIndex = questionIndex;
        state.question = room.questions[questionIndex];
        state.revealed = state.question.answers.map(() => false);
        state.roundPoints = 0;
        state.roundAward = 0;
        state.strikes = 0;
        state.pendingAnswer = null;
        state.activeTeam = null;
        state.stealTeam = null;
        state.firstBuzzTeam = null;
        state.replyTeam = null;
        state.choiceTeam = null;
        state.firstFaceoffScore = null;
        state.replyFaceoffScore = null;
        state.winner = null;
        state.phase = "faceoff";
      }
      break;
    case "setMultiplier":
      if (["lobby", "result"].includes(state.phase)) {
        const multiplier = Number(action.multiplier);
        if (!ROUND_MULTIPLIERS.includes(multiplier)) {
          sendError(socket, "اختر مضاعف نقاط متاحاً.");
          break;
        }
        state.nextMultiplier = multiplier;
      }
      break;
    case "assignTeam":
      if (state.phase !== "lobby") {
        sendError(socket, "لا يمكن تغيير الفرق بعد بدء المباراة.");
        break;
      }
      if (!["red", "blue"].includes(action.team)) {
        sendError(socket, "اختر فريقاً صالحاً.");
        break;
      }
      {
        const player = room.players.get(action.playerId);
        if (!player) {
          sendError(socket, "لم يتم العثور على هذا اللاعب.");
          break;
        }
        player.team = action.team;
      }
      break;
    case "judgeFaceoff":
      judgeFaceoffAnswer(room, action, socket);
      break;
    case "judgeAnswer":
      judgePlayerAnswer(room, action, socket);
      break;
    case "revealAnswer":
      revealRoundAnswer(room, action, socket);
      break;
    case "finale":
      startFinale(room);
      break;
    default:
      break;
  }
}

function handlePlayerAction(room, playerId, action) {
  const player = room.players.get(playerId);
  if (!player) return;

  const state = room.state;
  if (action.type === "faceoffChoice") {
    if (state.phase === "choice" && player.team === state.choiceTeam) {
      choosePlayOrPass(room, action.choice);
    }
    return;
  }
  if (action.type === "buzz") {
    if (state.phase !== "faceoff") return;
    player.buzzes += 1;
    state.firstBuzzTeam = player.team;
    state.replyTeam = oppositeTeam(player.team);
    state.phase = "faceoffAnswer";
    startAnswerTimer(room);
    return;
  }

  if (action.type !== "requestJudgment" || state.pendingAnswer) return;

  if (!["playing", "steal", "finale"].includes(state.phase)) return;
  const answeringTeam =
    state.phase === "steal"
      ? state.stealTeam
      : state.phase === "finale"
        ? state.finalTeam
        : state.activeTeam;
  if (player.team === answeringTeam) {
    clearAnswerTimer(room);
    state.pendingAnswer = {
      playerName: player.name,
      team: player.team,
      phase: state.phase,
    };
  }
}

function handleMessage(socket, raw) {
  let message;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    sendError(socket, "تعذّر قراءة الطلب.");
    return;
  }
  if (!message || typeof message.type !== "string") {
    sendError(socket, "طلب غير صالح.");
    return;
  }

  if (message.type === "preview") {
    const code = typeof message.code === "string" ? message.code.replace(/\D/g, "").slice(0, 6) : "";
    const room = rooms.get(code);
    if (!room) {
      sendError(socket, "لم نجد هذه الغرفة. تأكد من الرمز وحاول مجدداً.");
      return;
    }
    send(socket, {
      type: "roomPreview",
      roomName: room.settings.roomName,
      teams: room.settings.teams,
      players: room.players.size,
      maxPlayers: room.settings.maxPlayers,
    });
    return;
  }

  if (message.type === "create" || message.type === "join") {
    if (socket.connection) {
      sendError(socket, "أنت متصل بغرفة بالفعل.");
      return;
    }
    const name =
      typeof message.name === "string" && message.name.trim()
        ? message.name.trim().slice(0, 20)
        : "لاعب";
    const avatar = typeof message.avatar === "string" ? message.avatar : "";
    if (message.type === "create") {
      const config = validateRoomSettings(message.settings);
      if (config.error) {
        sendError(socket, config.error);
        return;
      }
      createRoom(socket, config);
    } else {
      const code =
        typeof message.code === "string" ? message.code.replace(/\D/g, "").slice(0, 6) : "";
      joinRoom(socket, code, name, message.team, avatar);
    }
    return;
  }

  const connection = socket.connection;
  const room = connection && rooms.get(connection.roomCode);
  if (!room) {
    sendError(socket, "اتصل بغرفة أولاً.");
    return;
  }
  if (connection.role === "host") {
    handleHostAction(room, message, socket);
  } else {
    handlePlayerAction(room, connection.playerId, message);
  }
  broadcast(room);
}

function localIPv4Address() {
  const interfaces = Object.entries(os.networkInterfaces()).flatMap(([name, networks]) =>
    (networks || [])
      .filter((network) =>
        (network.family === "IPv4" || network.family === 4) &&
        !network.internal &&
        !network.address.startsWith("169.254."),
      )
      .map((network) => ({ name, address: network.address })),
  );
  const physicalInterfaces = interfaces.filter(
    ({ name }) => !/(virtual|vmware|virtualbox|hyper-v|wsl|vpn|tunnel)/i.test(name),
  );
  const wifiAddress = physicalInterfaces.find(({ name }) => /wi-?fi|wireless/i.test(name));
  const ethernetAddress = physicalInterfaces.find(({ name }) => /ethernet/i.test(name));
  const privateAddress = physicalInterfaces.find(({ address }) =>
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address),
  );
  return (
    (wifiAddress && wifiAddress.address) ||
    (ethernetAddress && ethernetAddress.address) ||
    (privateAddress && privateAddress.address) ||
    (interfaces[0] && interfaces[0].address) ||
    null
  );
}

function inviteUrlForRequest(request, code) {
  const forwardedHost = request.headers["x-forwarded-host"];
  const host = (typeof forwardedHost === "string" ? forwardedHost : request.headers.host || "")
    .split(",")[0]
    .trim();
  const forwardedProtocol = request.headers["x-forwarded-proto"];
  const protocol = (typeof forwardedProtocol === "string" ? forwardedProtocol : "http")
    .split(",")[0]
    .trim()
    .replace(/:$/, "");
  if (!host || !["http", "https"].includes(protocol)) return null;

  try {
    const url = new URL(`${protocol}://${host}/game/`);
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      const address = localIPv4Address();
      if (!address) return null;
      url.hostname = address;
    }
    url.searchParams.set("room", code);
    return url;
  } catch {
    return null;
  }
}

const server = http.createServer((request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  const pathname = requestUrl.pathname;
  const isGamePath = pathname === "/game" || pathname.startsWith("/game/");
  const isDominionPath = pathname === "/dominion" || pathname.startsWith("/dominion/");
  const isActorPath = pathname === "/actor" || pathname.startsWith("/actor/");
  const isImageGamePath = pathname === "/image-game" || pathname.startsWith("/image-game/");
  const isEmbeddedGamePath = isGamePath || isDominionPath || isActorPath || isImageGamePath;
  const frameAncestors = isEmbeddedGamePath ? "'self'" : "'none'";
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", isEmbeddedGamePath ? "SAMEORIGIN" : "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
  response.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors ${frameAncestors}; form-action 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' blob: https://*.supabase.co; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.giphy.com https://*.giphy.com https://*.livekit.cloud wss://*.livekit.cloud; worker-src 'self' blob:; manifest-src 'self'${request.headers["x-forwarded-proto"] === "https" ? "; upgrade-insecure-requests" : ""}`,
  );
  if (request.headers["x-forwarded-proto"] === "https") {
    response.setHeader("Strict-Transport-Security", "max-age=31536000");
  }

  if (request.method === "GET" && pathname === "/healthz") {
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("ok");
    return;
  }

  if (request.method === "GET" && pathname === "/api/push/config") {
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({
      enabled: pushDelivery.enabled,
      publicKey: pushDelivery.enabled ? pushDelivery.publicKey : null,
    }));
    return;
  }

  if (request.method === "GET" && pathname === "/api/chat/calls/config") {
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({ enabled: liveKitCallTokens.enabled }));
    return;
  }

  if (pathname === "/api/chat/calls/token") {
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ message: "Method not allowed." }));
      return;
    }
    const origin = request.headers.origin;
    if (origin) {
      let parsedOrigin;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        response.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ message: "This request is not allowed." }));
        return;
      }
      if (parsedOrigin.host !== request.headers.host) {
        response.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ message: "This request is not allowed." }));
        return;
      }
    }
    void readJsonBody(request)
      .then((body) => liveKitCallTokens.issueToken({
        authorization: request.headers.authorization,
        callId: body && typeof body === "object" ? body.callId : null,
      }))
      .then(({ status, body }) => {
        response.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(JSON.stringify(body));
      })
      .catch((error) => {
        console.error("Could not read a LiveKit token request:", error instanceof Error ? error.message : "Invalid call-token request.");
        if (!response.headersSent) {
          response.writeHead(400, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          });
          response.end(JSON.stringify({ message: "Could not connect to the call service. Please try again." }));
        }
      });
    return;
  }

  if (request.method === "GET" && pathname === "/dominion/api/config") {
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({
      categories: CHALLENGE_CATEGORIES,
      playerCounts: [2, 4, 6, 8, 10, 12],
      onlineEnabled: Boolean(supabaseUrl && supabaseAnonKey),
    }));
    return;
  }

  if (request.method === "GET" && pathname === "/dominion/api/catalog") {
    const page = listChallengeCatalogPage({
      category: requestUrl.searchParams.get("category") || "",
      search: requestUrl.searchParams.get("search") || "",
      offset: Number(requestUrl.searchParams.get("offset") || 0),
      limit: Number(requestUrl.searchParams.get("limit") || 40),
    })
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    })
    response.end(JSON.stringify(page))
    return
  }

  if (request.method === "GET" && pathname === "/dominion/api/edit-image") {
    const item = findChallengeCatalogItem(requestUrl.searchParams.get("id") || "")
    if (!item?.image) {
      response.writeHead(404).end("Image not found.")
      return
    }
    if (typeof item.image !== "string" || !item.image.startsWith("https://")) {
      response.writeHead(400).end("This image cannot be loaded for editing.")
      return
    }
    const brandfetchDomain = item.image.match(/cdn\.brandfetch\.io\/domain\/([^/?#]+)/)?.[1]
    const sourceUrl = brandfetchDomain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(brandfetchDomain)}&sz=256`
      : item.image
    void fetch(sourceUrl, { redirect: "follow", signal: AbortSignal.timeout(15000) })
      .then(async (imageResponse) => {
        if (!imageResponse.ok) throw new Error(`Image request failed (${imageResponse.status}).`)
        const contentType = imageResponse.headers.get("content-type") || ""
        if (!/^image\/(?:jpeg|png|webp|gif|avif)/i.test(contentType)) throw new Error("The source is not an image.")
        const bytes = Buffer.from(await imageResponse.arrayBuffer())
        if (bytes.length > 20 * 1024 * 1024) throw new Error("The source image is too large.")
        response.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": "no-store",
        })
        response.end(bytes)
      })
      .catch((error) => {
        if (response.headersSent) { response.destroy(); return }
        response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" })
        response.end(error instanceof Error ? error.message : "Could not load image.")
      })
    return
  }

  if (request.method === "GET" && pathname === "/actor/api/config") {
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({
      minPlayers: 3,
      maxPlayers: ACTOR_MAX_PLAYERS,
      maxRounds: ACTOR_MAX_ROUNDS,
      onlineEnabled: Boolean(supabaseUrl && supabaseAnonKey),
    }));
    return;
  }

  if (pathname === "/image-game/api/upload") {
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST", "Cache-Control": "no-store" });
      response.end("Method not allowed");
      return;
    }
    const origin = request.headers.origin;
    if (origin) {
      let parsedOrigin;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        response.writeHead(403, { "Cache-Control": "no-store" });
        response.end(JSON.stringify({ message: "مصدر طلب الرفع غير صالح." }));
        return;
      }
      if (parsedOrigin.host !== request.headers.host) {
        response.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ message: "ارفع الصور من الموقع نفسه فقط." }));
        return;
      }
    }
    const authorization = request.headers.authorization || "";
    const accessToken = authorization.match(/^Bearer\s+([^\s]+)$/i)?.[1];
    if (!accessToken || accessToken.length > 4096) {
      response.writeHead(401, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ message: "سجّل الدخول قبل رفع الصور." }));
      return;
    }
    const contentType = String(request.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(contentType)) {
      response.writeHead(415, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ message: "نوع الصورة غير مدعوم." }));
      return;
    }
    const declaredLength = Number(request.headers["content-length"] || 0);
    if (declaredLength > IMAGE_UPLOAD_LIMIT) {
      request.resume();
      response.writeHead(413, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ message: "حجم الصورة يتجاوز الحد الأقصى البالغ 20 ميغابايت." }));
      return;
    }
    void readImageUpload(request)
      .then((buffer) => imageGameServer.uploadImage(accessToken, buffer, contentType))
      .then((result) => {
        response.writeHead(201, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(JSON.stringify(result));
      })
      .catch((error) => {
        console.error("Image-game upload failed:", error.message);
        const statusCode = /20 ميغابايت/.test(error.message) ? 413 : 400;
        if (!response.headersSent) {
          response.writeHead(statusCode, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          });
          response.end(JSON.stringify({ message: error.message }));
        }
      });
    return;
  }

  if (request.method === "GET" && pathname === "/image-game/api/config") {
    void imageGameServer.listCategories()
      .then((categories) => {
        response.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(JSON.stringify({ ...imageGameServer.getStatus(), categories }));
      })
      .catch(() => {
        const status = imageGameServer.getStatus();
        response.writeHead(status.configured ? 503 : 200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(JSON.stringify({
          ...status,
          categories: [],
          message: "لعبة الصور تحتاج إلى تطبيق ترحيل قاعدة البيانات وإعداد مفاتيح Supabase على الخادم.",
        }));
      });
    return;
  }

  if (request.method === "GET" && pathname === "/game/api/rooms") {
    const availableRooms = Array.from(rooms.values())
      .filter((room) => room.state.phase === "lobby" && room.players.size < room.settings.maxPlayers)
      .map((room) => ({
        code: room.code,
        name: room.settings.roomName,
        teams: room.settings.teams,
        players: room.players.size,
        maxPlayers: room.settings.maxPlayers,
      }));
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify(availableRooms));
    return;
  }

  const inviteMatch = request.method === "GET" && pathname.match(/^\/game\/api\/rooms\/(\d{6})\/invite$/);
  if (inviteMatch) {
    const room = rooms.get(inviteMatch[1]);
    if (!room || room.state.phase !== "lobby") {
      response.writeHead(404);
      response.end("Room invite not available.");
      return;
    }
    const inviteUrl = inviteUrlForRequest(request, room.code);
    if (!inviteUrl) {
      response.writeHead(400);
      response.end("Invalid invite address.");
      return;
    }
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({ url: inviteUrl.toString() }));
    return;
  }

  const qrMatch = request.method === "GET" && pathname.match(/^\/game\/api\/rooms\/(\d{6})\/qr\.svg$/);
  if (qrMatch) {
    const room = rooms.get(qrMatch[1]);
    if (!room || room.state.phase !== "lobby") {
      response.writeHead(404);
      response.end("Room not available.");
      return;
    }

    const inviteUrl = inviteUrlForRequest(request, room.code);
    if (!inviteUrl) {
      response.writeHead(400);
      response.end("Invalid invite address.");
      return;
    }
    QRCode.toString(inviteUrl.toString(), { type: "svg", errorCorrectionLevel: "M", margin: 1 })
      .then((svg) => {
        response.writeHead(200, {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(svg);
      })
      .catch((error) => {
        console.error("QR code generation failed:", error.message);
        response.writeHead(500);
        response.end("Unable to generate QR code.");
      });
    return;
  }

  if (isGamePath || isDominionPath || isActorPath || isImageGamePath) {
    const publicDirectory = isImageGamePath
      ? IMAGE_GAME_PUBLIC_DIR
      : isActorPath ? ACTOR_PUBLIC_DIR : isDominionPath ? DOMINION_PUBLIC_DIR : GAME_PUBLIC_DIR;
    const basePath = isImageGamePath ? "/image-game/" : isActorPath ? "/actor/" : isDominionPath ? "/dominion/" : "/game/";
    const carBrandAssetPrefix = "/dominion/assets/car-brands/";
    if (isDominionPath && pathname.startsWith(carBrandAssetPrefix)) {
      const assetName = path.basename(pathname.slice(carBrandAssetPrefix.length));
      if (!assetName || assetName !== pathname.slice(carBrandAssetPrefix.length)) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const assetPath = path.join(DOMINION_PUBLIC_DIR, "assets", "car-brands", assetName);
      fs.readFile(assetPath, (error, content) => {
        if (error) {
          response.writeHead(404);
          response.end("Not found");
          return;
        }
        response.writeHead(200, {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=86400",
        });
        response.end(content);
      });
      return;
    }
    const requestedFile = pathname === "/game" || pathname === "/game/" ||
      pathname === "/dominion" || pathname === "/dominion/" ||
      pathname === "/actor" || pathname === "/actor/" ||
      pathname === "/image-game" || pathname === "/image-game/"
      ? "index.html"
      : pathname.slice(basePath.length);
    if (!["index.html", "app.js", "style.css", "admin.js"].includes(requestedFile)) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    const filePath = path.join(publicDirectory, requestedFile);
    fs.readFile(filePath, (error, content) => {
      if (error) {
        response.writeHead(500);
        response.end("Unable to load game.");
        return;
      }
      response.writeHead(200, {
        "Content-Type": MIME_TYPES[path.extname(filePath)],
        "Cache-Control": "no-store",
      });
      response.end(content);
    });
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end("Method not allowed");
    return;
  }
  if (pathname.startsWith("/api/") || pathname.startsWith("/game/api/") || pathname.startsWith("/image-game/api/")) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  let requestedPath;
  try {
    requestedPath = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
  } catch {
    response.writeHead(400);
    response.end("Invalid path");
    return;
  }
  const filePath = path.resolve(APP_DIST_DIR, requestedPath);
  if (filePath !== APP_DIST_DIR && !filePath.startsWith(`${APP_DIST_DIR}${path.sep}`)) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  fs.readFile(filePath, (error, content) => {
    if (error) {
      if (error.code !== "ENOENT") {
        response.writeHead(500);
        response.end("Unable to load application.");
        return;
      }
      fs.readFile(path.join(APP_DIST_DIR, "index.html"), (indexError, indexContent) => {
        if (indexError) {
          response.writeHead(500);
          response.end("Application build not found.");
          return;
        }
        response.writeHead(200, {
          "Content-Type": MIME_TYPES[".html"],
          "Cache-Control": "no-cache",
        });
        response.end(indexContent);
      });
      return;
    }
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": requestedPath === "index.html" ? "no-cache" : "public, max-age=3600",
    });
    response.end(content);
  });
});

const webSocketServer = new WebSocket.Server({ noServer: true, maxPayload: 8192 });
webSocketServer.on("connection", (socket) => {
  socket.on("message", (raw) => handleMessage(socket, raw));
  socket.on("close", () => {
    const connection = socket.connection;
    if (!connection) return;
    const room = rooms.get(connection.roomCode);
    if (!room) return;
    room.sockets.delete(socket);
    if (connection.role === "host") {
      clearAnswerTimer(room);
      for (const client of room.sockets) {
        sendError(client, "انقطع اتصال المضيف وانتهت الغرفة.");
        client.close();
      }
      rooms.delete(room.code);
      return;
    }
    room.players.delete(connection.playerId);
    broadcast(room);
  });
  socket.on("error", (error) => {
    console.error("WebSocket error:", error.message);
  });
});

const dominionWebSocketServer = attachDominionServer();
const { webSocketServer: actorWebSocketServer } = attachActorServer();
const imageGameServer = createImageGameServer();
server.on("upgrade", (request, socket, head) => {
  let pathname;
  try {
    pathname = new URL(request.url, `http://${request.headers.host || "localhost"}`).pathname;
  } catch {
    socket.destroy();
    return;
  }
  const target = pathname === "/game/ws"
    ? webSocketServer
    : pathname === "/dominion/ws"
      ? dominionWebSocketServer
      : pathname === "/actor/ws"
        ? actorWebSocketServer
      : pathname === "/image-game/ws"
        ? imageGameServer.webSocketServer
      : null;
  if (!target) {
    socket.destroy();
    return;
  }
  target.handleUpgrade(request, socket, head, (client) => {
    target.emit("connection", client, request);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`لعبتي تعمل على http://localhost:${PORT}`);
  if (!pushDelivery.start()) {
    console.warn("Phone push delivery is disabled until Supabase service-role and VAPID settings are configured.");
  }
});
