"""Real-time transcription over WebSocket (ws://host/ws/transcribe?language=en&hints=...).

Protocol (client -> server):
  * binary frames: raw PCM16 mono 16 kHz audio chunks
  * text frames:   {"type": "stop"} to finish, {"type": "ping"} for keep-alive
Protocol (server -> client), JSON text frames:
  * {"type": "ready", "provider": ..., "max_seconds": ...}
  * {"type": "transcript", "committed": ..., "interim": ..., "text": ...}
  * {"type": "status", "state": "finalizing"}
  * {"type": "notice", "code": ..., "message": ...}
  * {"type": "final", "text": ..., "duration_seconds": ..., "refining": true | false}
        sent right after the last audio is drained. With "refining": true the accurate version follows:
  * {"type": "refined", "text": ...}   (text is empty when the accuracy pass produced nothing better)
  * {"type": "idle"}                   (a standby connection that nobody used was closed)
  * {"type": "error", "message": ...}

Standby ("?warm=1"): the browser opens the connection and the speech session ahead of time (when the user is about to
record), so pressing Start only has to open the microphone. The recording clock starts at the first audio frame, and an
unused standby connection is closed after STANDBY_SECONDS.
"""

import asyncio
import contextlib
import json
import logging
import time
from urllib.parse import parse_qs, urlparse

import numpy as np
from channels.generic.websocket import AsyncWebsocketConsumer

from speech.conf import get_settings
from speech.languages import LANGUAGES
from speech.services.stt import STTSession, get_stt_provider
from speech.services.stt.base import BYTES_PER_SECOND
from speech.services.transcript import TranscriptBuffer

logger = logging.getLogger(__name__)

SILENCE_RMS = 60  # of 32768: below this the clip is treated as silence
POLICY_VIOLATION = 4008  # Daphne only allows 1000 or 3000-4999 for server-initiated closes
INTERNAL_ERROR = 4011
STANDBY_SECONDS = 120  # how long an unused standby connection is kept


def _is_silent(pcm: bytes) -> bool:
    """True when the recording has no audible signal. Models invent text for silence, so skip them."""
    samples = np.frombuffer(pcm[: len(pcm) // 2 * 2], dtype=np.int16)
    if samples.size == 0:
        return True
    return float(np.sqrt(np.mean(samples.astype(np.float64) ** 2))) < SILENCE_RMS


class TranscribeConsumer(AsyncWebsocketConsumer):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.settings = get_settings()
        self.provider = None
        self.session: STTSession | None = None
        self.language = "auto"
        self.hints = ""
        self.buffer = TranscriptBuffer()
        self.audio = bytearray()
        self.started: float | None = 0.0  # None while a standby connection waits for its first audio
        self.warm = False
        self.idle_task: asyncio.Task | None = None
        self.events_task: asyncio.Task | None = None
        self.final_task: asyncio.Task | None = None
        self.refine_task: asyncio.Task | None = None
        self.finalizing = False
        self.gone = False  # the socket is closed (by the client or by us)

    # ------------------------------------------------------------------ helpers

    def _same_origin(self) -> bool:
        """Block cross-site WebSocket hijacking: browsers always send Origin."""
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in self.scope.get("headers", [])}
        origin = headers.get("origin")
        if not origin:
            return True
        if origin in self.settings.cors_origins:
            return True
        return urlparse(origin).netloc == headers.get("host")

    async def _send(self, payload: dict) -> bool:
        if self.gone:
            return False
        try:
            await self.send(text_data=json.dumps(payload))
            return True
        except Exception:
            self.gone = True
            return False

    async def _reject(self, message: str, code: int) -> None:
        await self._send({"type": "error", "message": message})
        await self._close(code)

    async def _close(self, code: int = 1000) -> None:
        if not self.gone:
            self.gone = True
            try:
                await self.close(code=code)
            except Exception:
                logger.exception("Could not close the WebSocket")

    # ------------------------------------------------------------------ lifecycle

    async def connect(self) -> None:
        if not self._same_origin():
            await self.close(code=POLICY_VIOLATION)
            return
        await self.accept()

        query = parse_qs(self.scope.get("query_string", b"").decode("utf-8", "replace"))
        self.language = query.get("language", ["auto"])[0]
        self.hints = query.get("hints", [""])[0]
        self.warm = query.get("warm", ["0"])[0] == "1"
        if self.language not in LANGUAGES or len(self.hints) > 600:
            await self._reject("Unsupported language.", POLICY_VIOLATION)
            return

        self.provider = get_stt_provider()
        ready, message = self.provider.status()
        if not ready:
            await self._reject(f"Speech service is not configured: {message}", INTERNAL_ERROR)
            return

        self.session = self.provider.create_session(self.language, self.hints)
        try:
            await self.session.start()
        except Exception as exc:
            logger.exception("Failed to start STT session")
            await self._reject(f"Could not start the speech service: {exc}"[:300], INTERNAL_ERROR)
            return

        await self._send({"type": "ready", "provider": self.provider.name, "max_seconds": self.settings.max_session_seconds})
        self.events_task = asyncio.create_task(self._forward_events())
        if self.warm:
            self.started = None  # the recording clock starts with the first audio frame
            self.idle_task = asyncio.create_task(self._close_if_unused())
        else:
            self.started = time.monotonic()

    async def _close_if_unused(self) -> None:
        await asyncio.sleep(STANDBY_SECONDS)
        if self.started is None and not self.finalizing and not self.gone:
            await self._send({"type": "idle"})
            await self._close()

    async def disconnect(self, code) -> None:
        self.gone = True
        for task in (self.final_task, self.refine_task, self.events_task, self.idle_task):
            if task and not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
        if self.session:
            with contextlib.suppress(Exception):
                await self.session.close()

    # ------------------------------------------------------------------ incoming frames

    async def receive(self, text_data=None, bytes_data=None) -> None:
        if self.session is None or self.events_task is None or self.finalizing or self.gone:
            return
        if self.events_task.done():  # provider ended (an error, if any, was already sent to the client)
            self._start_finalizing()
            return

        if bytes_data is not None:
            if self.started is None:  # first audio on a standby connection: the recording begins now
                self.started = time.monotonic()
                if self.idle_task:
                    self.idle_task.cancel()
            if not bytes_data or len(bytes_data) > self.settings.max_audio_chunk_bytes or len(bytes_data) % 2:
                await self._send({"type": "notice", "code": "bad_frame", "message": "Ignored an invalid audio frame."})
            else:
                await self.session.send_audio(bytes_data)
                self.audio += bytes_data
        elif text_data is not None:
            try:
                payload = json.loads(text_data)
            except json.JSONDecodeError:
                payload = {}
            kind = payload.get("type") if isinstance(payload, dict) else None
            if kind == "stop":
                self._start_finalizing()
                return
            if kind == "ping":
                await self._send({"type": "pong"})

        if self.started is not None and time.monotonic() - self.started >= self.settings.max_session_seconds:
            await self._send(
                {
                    "type": "notice",
                    "code": "session_limit",
                    "message": f"Maximum recording length of {self.settings.max_session_seconds // 60} min reached.",
                }
            )
            self._start_finalizing()

    # ------------------------------------------------------------------ transcript events

    async def _forward_events(self) -> bool:
        """Relay transcript events to the client. Returns False if the provider reported an error."""
        async for event in self.session.events():
            if event.kind == "error":
                await self._send({"type": "error", "message": event.text})
                return False
            self.buffer.apply(event)
            await self._send(
                {"type": "transcript", "committed": self.buffer.committed, "interim": self.buffer.interim, "text": self.buffer.text}
            )
        return True

    def _start_finalizing(self) -> None:
        self.finalizing = True
        self.final_task = asyncio.create_task(self._finalize())

    async def _finalize(self) -> None:
        """Wrap up the recording: drain the live stream, run the accuracy pass, send the final text, close."""
        events_task = self.events_task
        try:
            provider_failed = (
                events_task.done() and not events_task.cancelled() and events_task.exception() is None and events_task.result() is False
            )
            if not provider_failed:
                await self._send({"type": "status", "state": "finalizing"})
                # Speed: the accuracy pass needs only the audio (the live draft is just a hint), so start it now
                # and let it run while the live stream drains its last words, instead of one after the other.
                pcm = bytes(self.audio)
                if pcm and not _is_silent(pcm):
                    self.refine_task = asyncio.create_task(
                        asyncio.wait_for(
                            self.provider.refine(pcm, self.language, hints=self.hints, draft=self.buffer.text), timeout=25
                        )
                    )
                try:
                    await asyncio.wait_for(self.session.finish(), timeout=30)
                    await asyncio.wait_for(events_task, timeout=5)
                except Exception:
                    logger.warning("Finalising transcript did not complete cleanly", exc_info=True)
                final_text = self.buffer.text
                duration = round(len(self.audio) / BYTES_PER_SECOND, 2)
                if self.refine_task is None:
                    await self._send({"type": "final", "text": final_text, "duration_seconds": duration, "refining": False})
                else:
                    # Show the live transcript immediately and send the accurate version when it is ready, instead of
                    # making the user wait for the accuracy pass.
                    await self._send({"type": "final", "text": final_text, "duration_seconds": duration, "refining": True})
                    refined = ""
                    try:
                        refined = (await self.refine_task) or ""
                    except Exception:
                        logger.warning("Accuracy pass failed; keeping the live transcript", exc_info=True)
                    await self._send({"type": "refined", "text": refined})
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Transcription stream failed")
            await self._send({"type": "error", "message": "The transcription stream failed unexpectedly."})
        finally:
            with contextlib.suppress(Exception):
                await self.session.close()
            await self._close()
