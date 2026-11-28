"""Self-hosted, open-source provider based on faster-whisper (CTranslate2 Whisper).

Whisper is not a streaming model, so we approximate real time: the current segment is
re-decoded every ~1.5 s of new audio and emitted as `interim` text; once a segment reaches
~20 s (or recording stops) it is committed as a `delta` and a new segment begins.

Install with: pip install faster-whisper numpy
"""

import asyncio
import logging
import threading
from typing import Any

from speech.services.stt.base import BYTES_PER_SECOND, STTProvider, STTSession, TranscriptEvent

logger = logging.getLogger(__name__)

_MODELS: dict[tuple[str, str, str], Any] = {}
_MODELS_LOCK = threading.Lock()

# Whisper language codes; None = auto-detect (needed for code-mixed speech).
_WHISPER_LANG = {"auto": None, "hi-en": None}
_PROMPTS = {"hi-en": "यह Hindi और English mixed बातचीत है। Okay, let's start."}


def _load_model(size: str, device: str, compute_type: str) -> Any:
    key = (size, device, compute_type)
    with _MODELS_LOCK:
        if key not in _MODELS:
            from faster_whisper import WhisperModel

            logger.info("Loading faster-whisper model %s on %s (%s)...", size, device, compute_type)
            _MODELS[key] = WhisperModel(size, device=device, compute_type=compute_type)
        return _MODELS[key]


class WhisperProvider(STTProvider):
    name = "whisper"
    label = "Whisper (self-hosted)"

    def __init__(self, model_size: str, device: str, compute_type: str) -> None:
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type

    def status(self) -> tuple[bool, str]:
        try:
            import faster_whisper  # noqa: F401
            import numpy  # noqa: F401
        except ImportError:
            return False, "faster-whisper is not installed. Run: pip install -r requirements-whisper.txt"
        return True, f"faster-whisper ({self.model_size}, {self.device})"

    def create_session(self, language: str, hints: str = "") -> STTSession:
        return WhisperSession(self, language)


class WhisperSession(STTSession):
    DECODE_EVERY_BYTES = int(1.5 * BYTES_PER_SECOND)
    COMMIT_AFTER_BYTES = 20 * BYTES_PER_SECOND

    def __init__(self, provider: WhisperProvider, language: str) -> None:
        super().__init__()
        self._provider = provider
        self._language = _WHISPER_LANG.get(language, language)
        self._prompt = _PROMPTS.get(language)
        self._buffer = bytearray()
        self._since_decode = 0
        self._decode_lock = asyncio.Lock()
        self._decode_task: asyncio.Task | None = None
        self._model: Any = None

    async def start(self) -> None:
        p = self._provider
        self._model = await asyncio.to_thread(_load_model, p.model_size, p.device, p.compute_type)

    async def send_audio(self, pcm: bytes) -> None:
        self._buffer.extend(pcm)
        self._since_decode += len(pcm)
        if self._since_decode >= self.DECODE_EVERY_BYTES and (
            self._decode_task is None or self._decode_task.done()
        ):
            self._since_decode = 0
            self._decode_task = asyncio.create_task(self._decode(final=False))

    async def finish(self) -> None:
        if self._decode_task:
            await self._decode_task
        await self._decode(final=True)
        await self._end_events()

    async def _decode(self, final: bool) -> None:
        async with self._decode_lock:
            data = bytes(self._buffer)
            if not data:
                return
            try:
                text = await asyncio.to_thread(self._transcribe, data)
            except Exception as exc:
                logger.exception("Whisper transcription failed")
                await self._emit(TranscriptEvent("error", f"Transcription failed: {exc}"[:300]))
                return
            if final or len(data) >= self.COMMIT_AFTER_BYTES:
                del self._buffer[: len(data)]
                await self._emit(TranscriptEvent("delta", f"{text} " if text else ""))
            else:
                await self._emit(TranscriptEvent("interim", text))

    def _transcribe(self, data: bytes) -> str:
        import numpy as np

        audio = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
        segments, _info = self._model.transcribe(
            audio,
            language=self._language,
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False,
            initial_prompt=self._prompt,
        )
        return " ".join(segment.text.strip() for segment in segments).strip()
