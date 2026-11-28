"""Text-to-speech for the "Listen" button.

Engines, in order (TTS_PROVIDER=auto): Microsoft neural voices via edge-tts (MP3, used when the package is installed),
then Gemini speech voices (WAV, natural and expressive, uses the existing Gemini key), then gTTS (Google Translate TTS, MP3).
Each engine that fails or is unavailable falls through to the next, so Listen keeps working.

The service is isolated behind `synthesize()` so it can be swapped for another engine without touching the API layer.
"""

import asyncio
import logging
import re
import wave
from collections import OrderedDict
from functools import lru_cache
from io import BytesIO

from speech.conf import get_settings
from speech.languages import DEVANAGARI

logger = logging.getLogger(__name__)
GEMINI_TTS_TIMEOUT_MS = 30_000
# Gemini speech models follow a short natural-language style instruction placed before the text to read.
GEMINI_STYLE = (
    "Read the following aloud like a polished professional narrator: confident, composed and authoritative yet warm, "
    "with crisp diction, a steady measured pace, natural pauses at punctuation and well-judged emphasis: "
)
_CACHE_SIZE = 40  # recent premium-voice pieces (long texts are read in several pieces): replaying the same text costs no quota and answers instantly
_cache: "OrderedDict[tuple, bytes]" = OrderedDict()


class TTSUnavailableError(RuntimeError):
    pass


_GTTS_LANG = {
    "en": "en", "hi": "hi", "mr": "mr", "bn": "bn", "gu": "gu", "pa": "pa", "ta": "ta", "te": "te",
    "kn": "kn", "ml": "ml", "ur": "ur", "ar": "ar", "es": "es", "fr": "fr", "de": "de", "ja": "ja",
    "zh": "zh-CN",
}


# Professional female neural voices (Microsoft Edge online voices). Languages without one fall back to gTTS.
_EDGE_VOICE = {
    "en": "en-IN-NeerjaNeural", "hi": "hi-IN-SwaraNeural", "kn": "kn-IN-SapnaNeural", "mr": "mr-IN-AarohiNeural",
    "bn": "bn-IN-TanishaaNeural", "gu": "gu-IN-DhwaniNeural", "ta": "ta-IN-PallaviNeural", "te": "te-IN-ShrutiNeural",
    "ml": "ml-IN-SobhanaNeural", "ur": "ur-IN-GulNeural", "ar": "ar-SA-ZariyahNeural", "es": "es-ES-ElviraNeural",
    "fr": "fr-FR-DeniseNeural", "de": "de-DE-KatjaNeural", "ja": "ja-JP-NanamiNeural", "zh": "zh-CN-XiaoxiaoNeural",
}
EDGE_TTS_TIMEOUT_SECONDS = 30


def resolve_edge_voice(text: str, language: str) -> str | None:
    """Pick a neural voice. Mixed/auto text uses the Hindi voice if any Devanagari is present, otherwise Indian English."""
    if language in ("auto", "hi-en", "hi"):
        return _EDGE_VOICE["hi"] if DEVANAGARI.search(text) else _EDGE_VOICE["en"]
    return _EDGE_VOICE.get(language)


def _synthesize_edge(text: str, language: str) -> bytes | None:
    """MP3 bytes from a Microsoft neural voice, or None when that engine is off, missing or has no voice for the language."""
    settings = get_settings()
    if settings.tts_provider not in ("auto", "edge"):
        return None
    voice = resolve_edge_voice(text, language)
    if not voice:
        return None
    try:
        import edge_tts
    except ImportError:
        logger.info("edge-tts is not installed (pip install edge-tts for neural voices); trying the next voice engine")
        return None

    async def run() -> bytes:
        audio = bytearray()
        async for chunk in edge_tts.Communicate(text, voice, rate=settings.edge_tts_rate).stream():
            if chunk["type"] == "audio":
                audio += chunk["data"]
        return bytes(audio)

    return asyncio.run(asyncio.wait_for(run(), EDGE_TTS_TIMEOUT_SECONDS)) or None  # runs in a worker thread: its own loop


def resolve_voice(text: str, language: str) -> tuple[str, str]:
    """Pick a gTTS (lang, tld) pair. Mixed/auto text uses Hindi if any Devanagari is present."""
    if language in ("auto", "hi-en", "hi"):
        if DEVANAGARI.search(text):
            return "hi", "co.in"
        return "en", "co.in"
    return _GTTS_LANG.get(language, "en"), "com"


@lru_cache(maxsize=2)
def _gemini_client(api_key: str):
    from google import genai
    from google.genai import types

    return genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version="v1beta", timeout=GEMINI_TTS_TIMEOUT_MS))


def _pcm_to_wav(pcm: bytes, rate: int) -> bytes:
    buffer = BytesIO()
    with wave.open(buffer, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buffer.getvalue()


def _synthesize_gemini(text: str) -> bytes | None:
    """WAV bytes from a Gemini speech voice, or None when Gemini TTS is not enabled/configured."""
    settings = get_settings()
    key = (settings.gemini_api_key or "").strip()
    if settings.tts_provider not in ("auto", "gemini") or not key:
        return None
    from google.genai import types

    config = types.GenerateContentConfig(
        response_modalities=["AUDIO"],
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=settings.gemini_tts_voice))
        ),
    )
    client = _gemini_client(key)
    inline = None
    # The styled prompt gives the most natural delivery; for some languages the model answers with no audio for it,
    # so retry once with the plain text before giving up.
    for contents in (GEMINI_STYLE + text, text):
        response = client.models.generate_content(model=settings.gemini_tts_model, contents=contents, config=config)
        parts = ((response.candidates or [None])[0] and response.candidates[0].content and response.candidates[0].content.parts) or []
        inline = next((p.inline_data for p in parts if getattr(p, "inline_data", None) and p.inline_data.data), None)
        if inline:
            break
    if not inline:
        raise TTSUnavailableError("Gemini returned no audio")
    match = re.search(r"rate=(\d+)", inline.mime_type or "")
    return _pcm_to_wav(inline.data, int(match.group(1)) if match else 24_000)


def synthesize(text: str, language: str) -> bytes:
    settings = get_settings()
    key = (text, language, settings.tts_provider, settings.gemini_tts_voice, settings.gemini_tts_model, settings.edge_tts_rate)
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]
    for name, engine in (("Neural", lambda: _synthesize_edge(text, language)), ("Gemini", lambda: _synthesize_gemini(text))):
        try:
            audio = engine()
            if audio:
                _cache[key] = audio  # only premium voices are cached, so a fallback never sticks
                while len(_cache) > _CACHE_SIZE:
                    _cache.popitem(last=False)
                return audio
        except Exception:
            logger.warning("%s voice failed; falling back", name, exc_info=True)

    try:
        from gtts import gTTS
    except ImportError as exc:  # pragma: no cover
        raise TTSUnavailableError("gTTS is not installed.") from exc

    lang, tld = resolve_voice(text, language)
    buffer = BytesIO()
    try:
        gTTS(text=text, lang=lang, tld=tld).write_to_fp(buffer)
    except Exception as exc:
        raise TTSUnavailableError("The text-to-speech service is unavailable. Please try again later.") from exc
    return buffer.getvalue()
