"""Load the heavy libraries once at server start, in the background.

Without this, the first request after a (re)start pays for importing google-genai, edge-tts and friends: several
seconds on a small server. With it, that cost is paid while the server is booting and nobody is waiting.
"""

import logging
import threading
import time

logger = logging.getLogger(__name__)


def _warm() -> None:
    started = time.monotonic()
    try:
        import numpy  # noqa: F401
        from google import genai  # noqa: F401
        from google.genai import types  # noqa: F401

        for optional in ("edge_tts", "gtts"):
            try:
                __import__(optional)
            except ImportError:
                pass

        from speech.services.stt import get_stt_provider

        provider = get_stt_provider()
        if provider.status()[0] and hasattr(provider, "_get_client"):
            provider._get_client()  # builds the Gemini client (and its HTTP connection pool) ahead of the first call
        logger.info("Warm-up finished in %.1fs", time.monotonic() - started)
    except Exception:
        logger.warning("Warm-up failed (the app still works, the first request is just slower)", exc_info=True)


def start() -> None:
    threading.Thread(target=_warm, name="warmup", daemon=True).start()
