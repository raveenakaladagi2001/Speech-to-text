"""Provider-agnostic contract for streaming speech-to-text.

Audio in: raw 16-bit little-endian mono PCM at 16 kHz.
Events out (via `events()`):
  * ``delta``   - append-only text that is final.
  * ``interim`` - provisional text for the current segment; replaces the previous interim text.
  * ``error``   - unrecoverable provider error; the stream should be stopped.
"""

import asyncio
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Literal

SAMPLE_RATE = 16_000
BYTES_PER_SECOND = SAMPLE_RATE * 2  # 16-bit mono


@dataclass(frozen=True)
class TranscriptEvent:
    kind: Literal["delta", "interim", "error"]
    text: str


class STTSession(ABC):
    """One live transcription stream. Use as an async context manager."""

    def __init__(self) -> None:
        self._queue: asyncio.Queue[TranscriptEvent | None] = asyncio.Queue()
        self._stream_closed = False

    async def __aenter__(self) -> "STTSession":
        await self.start()
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        await self.close()

    async def start(self) -> None:
        """Open connections / load resources."""

    async def close(self) -> None:
        """Release resources. Must be idempotent."""
        await self._end_events()

    @abstractmethod
    async def send_audio(self, pcm: bytes) -> None:
        """Feed a chunk of PCM audio."""

    @abstractmethod
    async def finish(self) -> None:
        """Signal end of audio, emit any trailing transcripts, then end the event stream."""

    async def events(self) -> AsyncIterator[TranscriptEvent]:
        while True:
            event = await self._queue.get()
            if event is None:
                return
            yield event

    async def _emit(self, event: TranscriptEvent) -> None:
        if not self._stream_closed:
            await self._queue.put(event)

    async def _end_events(self) -> None:
        if not self._stream_closed:
            self._stream_closed = True
            await self._queue.put(None)


class STTProvider(ABC):
    name: str
    label: str

    @abstractmethod
    def status(self) -> tuple[bool, str]:
        """Return (ready, human-readable message)."""

    @abstractmethod
    def create_session(self, language: str, hints: str = "") -> STTSession:
        """Create a (not yet started) session for the given language code."""

    async def refine(self, pcm: bytes, language: str, hints: str = "", draft: str = "") -> str | None:
        """Optional accuracy pass over the whole recording. Return None to keep the live transcript."""
        return None

    async def transcribe_file(self, data: bytes, mime_type: str, language: str, hints: str = "") -> str | None:
        """Optional: transcribe an uploaded audio file. Raise NotImplementedError if the provider cannot."""
        raise NotImplementedError

    async def summarize(self, text: str, language: str) -> dict:
        """Optional: {summary, keywords, action_items} for a transcript. Raise NotImplementedError if unsupported."""
        raise NotImplementedError
