"""Gemini Live API provider.

The browser streams PCM to our server, which relays it to a Gemini Live session with
`input_audio_transcription` enabled. Gemini returns incremental transcripts of the user's speech,
including code-mixed speech such as Hinglish, which we forward to the client as `delta` events.

Live models only produce AUDIO responses, so the session is told to act as a silent transcriber;
any audio the model produces is discarded.
"""

import asyncio
import contextlib
import io
import json
import logging
import time
import wave
from typing import Any

from speech.languages import glossary_instruction, output_instruction, summary_language, transcription_hint
from speech.services.stt.base import STTProvider, STTSession, TranscriptEvent

logger = logging.getLogger(__name__)

HEDGE_AFTER = 2.0  # seconds before a slow model is raced against the next one
REFINE_TOTAL_SECONDS = 20.0
FILE_TOTAL_SECONDS = 55.0
FILE_MODEL = "gemini-3.1-flash-lite"
SUMMARY_TOTAL_SECONDS = 25.0
SUMMARY_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "summary": {"type": "STRING"},
        "keywords": {"type": "ARRAY", "items": {"type": "STRING"}},
        "action_items": {"type": "ARRAY", "items": {"type": "STRING"}},
    },
    "required": ["summary", "keywords", "action_items"],
}
REFINE_FALLBACK_MODELS = ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite")

SYSTEM_INSTRUCTION = (
    "You are a passive, silent speech transcription service. The user is dictating, not talking to you. "
    "Never answer questions, never greet, never hold a conversation, and keep any reply empty. "
)


class GeminiLiveProvider(STTProvider):
    name = "gemini"
    label = "Gemini Live"

    def __init__(self, api_key: str | None, model: str, refine_model: str | None = None) -> None:
        self._api_key = (api_key or "").strip()
        self.model = model
        self.refine_model = refine_model
        self._client: Any = None

    def status(self) -> tuple[bool, str]:
        if not self._api_key:
            return False, "GEMINI_API_KEY is not set. Add it to your .env file and restart the server."
        try:
            import google.genai  # noqa: F401
        except ImportError:
            return False, "The 'google-genai' package is not installed."
        return True, f"Gemini Live ({self.model})"

    def _get_client(self) -> Any:
        if self._client is None:
            from google import genai

            self._client = genai.Client(api_key=self._api_key, http_options={"api_version": "v1beta"})
        return self._client

    def create_session(self, language: str, hints: str = "") -> STTSession:
        return GeminiLiveSession(self._get_client(), self.model, language, hints)

    async def refine(self, pcm: bytes, language: str, hints: str = "", draft: str = "") -> str | None:
        """Re-transcribe the whole clip with a full model: far more accurate than Live's side-channel transcript."""
        if not self.refine_model or len(pcm) < 16_000:  # under 0.5 s
            return None
        wav = io.BytesIO()
        with wave.open(wav, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16_000)
            w.writeframes(pcm)
        return await self._transcribe_audio(
            wav.getvalue(), "audio/wav", language, self.refine_model, REFINE_TOTAL_SECONDS, hints=hints, draft=draft
        )

    async def transcribe_file(self, data: bytes, mime_type: str, language: str, hints: str = "") -> str | None:
        """Transcribe an uploaded audio file (wav, mp3, ogg, flac, aac, webm...). Works without the live stream."""
        return await self._transcribe_audio(
            data, mime_type, language, self.refine_model or FILE_MODEL, FILE_TOTAL_SECONDS, hints=hints
        )

    async def _transcribe_audio(
        self,
        audio: bytes,
        mime_type: str,
        language: str,
        primary_model: str,
        total_seconds: float,
        hints: str = "",
        draft: str = "",
    ) -> str | None:
        from google.genai import types

        prompt = (
            "Transcribe this audio accurately, with natural punctuation and capitalisation. "
            "Transcribe every spoken word from the very start to the very end, without skipping or repeating any part. "
            "Do not summarise or add commentary; output only the transcript. "
            "If there is no intelligible speech, output nothing. "
            "Write numbers, times, dates and amounts as digits (for example 3:30, 12, 5,000). "
            "Keep proper nouns, brand names and technical terms exactly as spoken. "
            + output_instruction(language)
            + glossary_instruction(hints)
        )
        if draft.strip():
            prompt += (
                " A rough live draft of this audio follows. It may contain mistakes: always trust the audio over it, "
                'and use it only as a hint for names and context. Draft: "' + draft.strip()[:3000].replace('"', "'") + '"'
            )
        contents = [types.Part.from_bytes(data=audio, mime_type=mime_type), prompt]
        config = types.GenerateContentConfig(
            temperature=0, http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1))
        )
        client = self._get_client()

        async def attempt(model: str) -> str | None:
            response = await client.aio.models.generate_content(model=model, contents=contents, config=config)
            return (response.text or "").strip() or None

        return await self._hedged(attempt, primary_model, total_seconds)

    async def summarize(self, text: str, language: str) -> dict:
        """Summary, keywords and action items for a transcript, written in the requested language."""
        from google.genai import types

        prompt = (
            "You analyse the transcript of a spoken recording. Return JSON with three fields. "
            "summary: 2 to 4 clear sentences covering the main points. "
            "keywords: 3 to 8 short key phrases (one to three words each). "
            "action_items: tasks, decisions or follow-ups that were mentioned, each as a short imperative sentence; "
            "an empty array when there are none. "
            "Use only information found in the transcript and never invent facts. "
            + summary_language(language)
            + ' Transcript: """' + text[:30000].replace('"""', '"') + '"""'
        )
        config = types.GenerateContentConfig(
            temperature=0.2,
            response_mime_type="application/json",
            response_schema=SUMMARY_SCHEMA,
            # A summary does not need a reasoning pass: switching it off cuts about a second off every summary.
            thinking_config=types.ThinkingConfig(thinking_budget=0),
            http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1)),
        )
        client = self._get_client()

        async def attempt(model: str) -> dict:
            response = await client.aio.models.generate_content(model=model, contents=prompt, config=config)
            return _parse_summary(response.text or "")

        return await self._hedged(attempt, self.refine_model or FILE_MODEL, SUMMARY_TOTAL_SECONDS)

    async def _hedged(self, attempt, primary_model: str, total_seconds: float):
        """Race models: if one has not answered within HEDGE_AFTER seconds (overloaded models stall rather than
        fail), start the next in parallel and take whichever succeeds first."""
        models = list(dict.fromkeys([primary_model, *REFINE_FALLBACK_MODELS]))
        pending: dict[asyncio.Task, str] = {}
        last_exc: Exception | None = None
        deadline = time.monotonic() + total_seconds

        def launch() -> None:
            model = models.pop(0)
            pending[asyncio.create_task(attempt(model))] = model

        launch()
        try:
            while pending and (remaining := deadline - time.monotonic()) > 0:
                done, _ = await asyncio.wait(
                    pending, timeout=min(HEDGE_AFTER, remaining) if models else remaining,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for task in done:
                    model = pending.pop(task)
                    if task.exception() is None:
                        return task.result()
                    logger.warning("Request to %s failed: %s", model, str(task.exception())[:120])
                    last_exc = task.exception()
                if models and (not done or not pending):  # stalled, or failed outright: bring in the next model
                    launch()
        finally:
            for task in pending:
                task.cancel()
        raise last_exc or TimeoutError("The speech service timed out")


def _parse_summary(raw: str) -> dict:
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("unexpected summary format")

    def clean(items, limit, size):
        out = []
        for item in items if isinstance(items, list) else []:
            text = " ".join(str(item).split())[:size]
            if text and text.lower() not in {o.lower() for o in out}:
                out.append(text)
        return out[:limit]

    return {
        "summary": " ".join(str(data.get("summary", "")).split())[:1500],
        "keywords": clean(data.get("keywords"), 8, 60),
        "action_items": clean(data.get("action_items"), 10, 240),
    }


class GeminiLiveSession(STTSession):
    QUIET_PERIOD = 0.35  # seconds without new transcripts after end-of-audio before we consider it done
    TURN_GRACE = 0.15  # after a post-stop transcript + turn_complete, wait this long for stragglers
    MAX_DRAIN = 2.5  # hard cap on waiting for trailing transcripts

    def __init__(self, client: Any, model: str, language: str, hints: str = "") -> None:
        super().__init__()
        self._client = client
        self._model = model
        self._language = language
        self._hints = hints
        self._cm: Any = None
        self._session: Any = None
        self._recv_task: asyncio.Task | None = None
        self._last_event = time.monotonic()
        self._boundary = False  # a model turn just ended: the next transcript chunk starts a new phrase
        self._stopped_at: float | None = None
        self._text_after_stop = False
        self._turn_done_after_stop = False

    async def start(self) -> None:
        from google.genai import types

        self._types = types
        config = {
            "response_modalities": ["AUDIO"],
            "input_audio_transcription": {},
            # Commit phrases quickly: a short silence ends a "turn", which is when Gemini emits text.
            "realtime_input_config": {
                "automatic_activity_detection": {
                    "start_of_speech_sensitivity": "START_SENSITIVITY_HIGH",
                    "end_of_speech_sensitivity": "END_SENSITIVITY_HIGH",
                    "prefix_padding_ms": 600,
                    "silence_duration_ms": 500,
                },
            },
            "system_instruction": SYSTEM_INSTRUCTION + transcription_hint(self._language) + glossary_instruction(self._hints),
        }
        self._cm = self._client.aio.live.connect(model=self._model, config=config)
        self._session = await self._cm.__aenter__()
        self._recv_task = asyncio.create_task(self._receive_loop())

    async def _receive_loop(self) -> None:
        try:
            while True:
                received_any = False
                # `receive()` ends after each model turn, so keep re-entering it.
                async for message in self._session.receive():
                    received_any = True
                    content = getattr(message, "server_content", None)
                    transcription = getattr(content, "input_transcription", None) if content else None
                    text = getattr(transcription, "text", None)
                    if text:
                        self._last_event = time.monotonic()
                        if self._stopped_at:
                            self._text_after_stop = True
                        if self._boundary and not text[:1].isspace():
                            text = " " + text  # separate phrases of different turns ("system." + "Tomorrow")
                        self._boundary = False
                        await self._emit(TranscriptEvent("delta", text))
                    if content is not None and getattr(content, "turn_complete", False):
                        self._boundary = True
                        if self._stopped_at:
                            self._turn_done_after_stop = True
                if not received_any:
                    break
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # network errors, quota, invalid key, ...
            logger.exception("Gemini Live receive loop failed")
            await self._emit(TranscriptEvent("error", f"Gemini Live connection error: {exc}"[:300]))

    async def send_audio(self, pcm: bytes) -> None:
        await self._session.send_realtime_input(
            audio=self._types.Blob(data=pcm, mime_type="audio/pcm;rate=16000")
        )

    async def finish(self) -> None:
        self._stopped_at = time.monotonic()
        try:
            await self._session.send_realtime_input(audio_stream_end=True)
        except Exception:
            logger.warning("Failed to send audio_stream_end to Gemini", exc_info=True)

        stopped_at = self._stopped_at or time.monotonic()
        deadline = stopped_at + self.MAX_DRAIN
        while time.monotonic() < deadline and self._recv_task and not self._recv_task.done():
            quiet_for = time.monotonic() - max(self._last_event, stopped_at)
            if self._text_after_stop and self._turn_done_after_stop and quiet_for >= self.TURN_GRACE:
                break  # the final turn was transcribed and closed: no need to wait longer
            if quiet_for >= self.QUIET_PERIOD:
                break
            await asyncio.sleep(0.05)
        await self._end_events()

    async def close(self) -> None:
        if self._recv_task and not self._recv_task.done():
            self._recv_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._recv_task
        if self._cm is not None:
            cm, self._cm = self._cm, None
            try:
                await cm.__aexit__(None, None, None)
            except Exception:
                logger.debug("Error closing Gemini Live session", exc_info=True)
        await super().close()
