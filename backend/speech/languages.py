"""Supported spoken languages and helpers for multilingual (code-mixed) speech."""

import re

# Ordered: most relevant options for the target audience first.
LANGUAGES: dict[str, str] = {
    "auto": "Auto-detect",
    "hi-en": "Hinglish (Hindi + English)",
    "en": "English",
    "hi": "Hindi",
    "kn": "Kannada",
}

DEVANAGARI = re.compile(r"[ऀ-ॿ]")


_HINT_SPLIT = re.compile(r"[,;\n]+")
_HINT_CONTROL = re.compile(r"[\x00-\x1f\x7f\"]")
MAX_HINT_TERMS = 40
MAX_HINT_LENGTH = 40


def clean_hints(raw: str | None) -> list[str]:
    """User-supplied custom vocabulary (names, products, jargon) -> a short, safe list of terms."""
    terms: list[str] = []
    for part in _HINT_SPLIT.split(raw or ""):
        term = " ".join(_HINT_CONTROL.sub("", part).split())[:MAX_HINT_LENGTH]
        if term and term.lower() not in {t.lower() for t in terms}:
            terms.append(term)
        if len(terms) >= MAX_HINT_TERMS:
            break
    return terms


def glossary_instruction(raw: str | None) -> str:
    terms = clean_hints(raw)
    if not terms:
        return ""
    return " Custom vocabulary: whenever these names or terms are spoken, spell them exactly like this: " + ", ".join(terms) + "."


def output_instruction(code: str) -> str:
    """What language/script the final transcript must be written in (the user's selected language)."""
    if code == "auto":
        return "Write the transcript in the language(s) actually spoken, without translating."
    if code == "hi-en":
        return (
            "The speaker mixes Hindi and English. Write Hindi words in Devanagari and English words in Latin script, "
            "exactly as spoken, without translating."
        )
    name = LANGUAGES[code]
    script = {"en": "English (Latin script)", "hi": "Hindi (Devanagari script)", "kn": "Kannada (Kannada script)"}.get(code, name)
    return (
        f"The final transcript MUST be written in {script}. If the speaker uses a different language, "
        f"translate their words faithfully into {name}. Never output any other language or script."
    )


def summary_language(code: str) -> str:
    """Which language the summary / keywords / action items must be written in."""
    if code in ("auto", "hi-en"):
        return "Write everything in the same language as the transcript."
    names = {"en": "English", "hi": "Hindi (Devanagari script)", "kn": "Kannada (Kannada script)"}
    return f"Write the summary, keywords and action items in {names.get(code, LANGUAGES[code])}, translating from the transcript if needed."


def transcription_hint(code: str) -> str:
    """Natural-language guidance for LLM-based transcribers about the expected speech."""
    if code == "auto":
        return (
            "The speaker may use any language and may switch languages mid-sentence. "
            "Write each word in the script of the language it was spoken in."
        )
    if code == "hi-en":
        return (
            "The speaker mixes Hindi and English (Hinglish) within the same sentence. "
            "Write Hindi words in Devanagari script and English words in Latin script, exactly as spoken. "
            "Do not translate."
        )
    return (
        f"The speaker is expected to speak mostly {LANGUAGES[code]}, but may mix in English words. "
        "Transcribe exactly as spoken without translating."
    )
