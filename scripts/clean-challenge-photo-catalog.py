import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "server" / "challenge-photo-catalog.json"
TERMS_PATH = ROOT / "scripts" / "challenge-photo-search-terms.json"
CLEAN_PATH = ROOT / "server" / "challenge-photo-catalog-cleaned.json"
REPORT_PATH = ROOT / "server" / "challenge-photo-clean-report.json"

TITLE_BLOCK = re.compile(
    r"(cartoon|clipart|diagram|drawing|emoji|graphic|icon|illustration|illustrated|"
    r"logo|meme|painting|poster|render|sketch|sticker|vector)",
    re.I,
)
STOP = {
    "a", "an", "and", "animal", "animals", "bird", "birds", "clothes", "clothing",
    "film", "films", "flag", "flags", "food", "foods", "fruit", "fruits", "game",
    "games", "image", "movie", "movies", "of", "photo", "photograph", "picture",
    "profession", "professions", "series", "sport", "sports", "television", "the",
    "tool", "tools", "transport", "tv", "vehicle", "vegetable", "vegetables", "view",
    "with",
}


def tokens(value):
    return [
        word
        for word in re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).split()
        if word and word not in STOP
    ]


def main():
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    terms = json.loads(TERMS_PATH.read_text(encoding="utf-8"))
    cleaned = {**catalog, "categories": {}, "cleanup": "mechanical-clean-v1"}
    seen_images = set()
    seen_sources = set()
    counts = {
        "input": 0,
        "duplicate_image": 0,
        "duplicate_source": 0,
        "suspicious_title_or_url": 0,
        "answer_title_mismatch": 0,
        "kept": 0,
    }
    suspects = []

    for category, photos in catalog.get("categories", {}).items():
        accepted = []
        for photo in photos:
            counts["input"] += 1
            answer = str(photo.get("answer") or "")
            title = str(photo.get("title") or "")
            image = str(photo.get("image") or "")
            original = str(photo.get("originalUrl") or "")
            source = str(photo.get("sourceUrl") or "")
            key = image or original

            if key and key in seen_images:
                counts["duplicate_image"] += 1
                suspects.append({
                    "category": category, "answer": answer, "reason": "duplicate-image",
                    "sourceUrl": source, "title": title,
                })
                continue
            seen_images.add(key)

            if source and source in seen_sources:
                counts["duplicate_source"] += 1
                suspects.append({
                    "category": category, "answer": answer, "reason": "duplicate-source",
                    "sourceUrl": source, "title": title,
                })
                continue
            seen_sources.add(source)

            combined = f"{title} {image} {original}"
            if TITLE_BLOCK.search(combined) or re.search(r"\.(svg|gif)(?:$|[?&#])", combined, re.I):
                counts["suspicious_title_or_url"] += 1
                suspects.append({
                    "category": category, "answer": answer, "reason": "suspicious-or-vector",
                    "sourceUrl": source, "title": title,
                })
                continue

            term = terms.get(category, {}).get(answer, "")
            expected = tokens(term)
            title_tokens = set(tokens(title))
            if expected and category != "أعلام الدول":
                matches = sum(word in title_tokens for word in expected)
                if matches / max(1, len(expected)) < 0.5:
                    counts["answer_title_mismatch"] += 1
                    suspects.append({
                        "category": category, "answer": answer, "reason": "answer-title-mismatch",
                        "term": term, "sourceUrl": source, "title": title,
                    })
                    continue

            if category == "أعلام الدول":
                country = term.lower().replace("flag", "").strip()
                title_lower = title.lower()
                if country and country not in title_lower:
                    counts["answer_title_mismatch"] += 1
                    suspects.append({
                        "category": category, "answer": answer, "reason": "flag-title-mismatch",
                        "term": term, "sourceUrl": source, "title": title,
                    })
                    continue

            accepted.append(photo)
            counts["kept"] += 1
        cleaned["categories"][category] = accepted

    CLEAN_PATH.write_text(json.dumps(cleaned, ensure_ascii=False), encoding="utf-8")
    REPORT_PATH.write_text(json.dumps({
        "counts": counts,
        "suspect": suspects[:10000],
        "suspectCount": len(suspects),
        "cleanCatalog": str(CLEAN_PATH),
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "input": counts["input"],
        "kept": counts["kept"],
        "duplicateImage": counts["duplicate_image"],
        "duplicateSource": counts["duplicate_source"],
        "suspicious": counts["suspicious_title_or_url"],
        "mismatch": counts["answer_title_mismatch"],
        "suspects": len(suspects),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
