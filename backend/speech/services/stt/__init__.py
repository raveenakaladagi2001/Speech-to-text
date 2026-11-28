from functools import lru_cache

from speech.conf import get_settings
from speech.services.stt.base import STTProvider, STTSession, TranscriptEvent

__all__ = ["STTProvider", "STTSession", "TranscriptEvent", "get_stt_provider"]


@lru_cache
def get_stt_provider() -> STTProvider:
    settings = get_settings()
    if settings.stt_provider == "whisper":
        from speech.services.stt.whisper_local import WhisperProvider

        return WhisperProvider(settings.whisper_model_size, settings.whisper_device, settings.whisper_compute_type)

    from speech.services.stt.gemini_live import GeminiLiveProvider

    return GeminiLiveProvider(
        settings.gemini_api_key,
        settings.gemini_live_model,
        refine_model=settings.gemini_refine_model if settings.refine_enabled else None,
    )
