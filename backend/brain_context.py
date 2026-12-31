"""Read the official MEXO brain rules without modifying that source repository."""
from __future__ import annotations

import os
import re
from pathlib import Path

DEFAULT_DIR = Path("/opt/mexo-brain-context")
STOP = {
    "اللي", "على", "من", "في", "عن", "إلى", "الى", "ده", "دي", "دا", "هو", "هي",
    "مع", "لو", "ما", "مش", "كل", "بعد", "قبل", "عند", "أنا", "انت", "أنت",
    "عايز", "عاوز", "محتاج", "ممكن", "ازاي", "إزاي", "ايه", "إيه", "the", "and",
    "for", "with", "that", "this", "from", "what", "how", "can", "you", "are",
}


def _tokens(value: str) -> list[str]:
    return [
        token for token in re.findall(r"[a-z0-9_]+|[\u0600-\u06ff]+", value.casefold())
        if len(token) > 1 and token not in STOP
    ]


def _sections(markdown: str) -> list[tuple[str, str]]:
    matches = list(re.finditer(r"(?m)^#{1,4}\s+(.+?)\s*$", markdown))
    if not matches:
        return [("المستند", markdown)]
    result = []
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(markdown)
        result.append((match.group(1).strip(), markdown[match.end():end].strip()))
    return result


def brain_context_available() -> bool:
    root = Path(os.getenv("MEXO_BRAIN_CONTEXT_DIR", str(DEFAULT_DIR)))
    return (root / "README.md").is_file() and (root / "مهندس عالم مفتوح.md").is_file()


def build_brain_context(user_message: str, max_chars: int = 17500) -> str:
    """Return core owner rules plus the most relevant open-world engineering sections."""
    root = Path(os.getenv("MEXO_BRAIN_CONTEXT_DIR", str(DEFAULT_DIR)))
    readme_path = root / "README.md"
    engineer_path = root / "مهندس عالم مفتوح.md"
    if not readme_path.is_file() or not engineer_path.is_file():
        raise RuntimeError(
            "ملفات العقل الرسمي MEXO-web/brain غير موجودة على الخادم؛ لن أجيب من غير قواعد العقل."
        )

    core = readme_path.read_text(encoding="utf-8").strip()
    engineer = engineer_path.read_text(encoding="utf-8")
    query_terms = set(_tokens(user_message))
    ranked = []
    for heading, body in _sections(engineer):
        searchable = (heading + "\n" + body).casefold()
        heading_tokens = set(_tokens(heading))
        score = sum(min(searchable.count(term), 4) for term in query_terms)
        score += 3 * len(query_terms.intersection(heading_tokens))
        if score:
            ranked.append((score, heading, body))
    ranked.sort(key=lambda item: item[0], reverse=True)

    chosen = []
    remaining = max(0, max_chars - len(core) - 1200)
    for score, heading, body in ranked:
        section = f"## {heading}\n{body}".strip()
        section = section[:min(2400, remaining)]
        if not section:
            break
        chosen.append(section)
        remaining -= len(section)
        if len(chosen) >= 5 or remaining <= 0:
            break

    commit = os.getenv("MEXO_BRAIN_CONTEXT_COMMIT", "pinned official MEXO-web/brain checkout")
    parts = [
        "## مصدر القواعد الرسمي: MEXO-web/brain",
        f"نسخة المصدر: {commit}",
        "### القواعد الأساسية لصاحب المشروع",
        core[:max_chars],
    ]
    if chosen:
        parts.append("### المقاطع الهندسية الأكثر صلة بالطلب")
        parts.extend(chosen)
    else:
        parts.append("لم يُعثر على مقطع هندسي متخصص مطابق؛ التزم بالقواعد الأساسية ولا تخترع قاعدة هندسية.")
    return "\n\n".join(parts)
