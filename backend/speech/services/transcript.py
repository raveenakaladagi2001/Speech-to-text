"""Accumulates streaming transcript events into the current full transcript."""

import re

from speech.services.stt.base import TranscriptEvent

_WS = re.compile(r"\s+")


def normalize(text: str) -> str:
    return _WS.sub(" ", text).strip()


class TranscriptBuffer:
    def __init__(self) -> None:
        self._committed = ""
        self._interim = ""

    def apply(self, event: TranscriptEvent) -> None:
        if event.kind == "delta":
            self._committed += self._join(self._committed, event.text)
            self._interim = ""
        elif event.kind == "interim":
            self._interim = event.text

    @staticmethod
    def _join(current: str, delta: str) -> str:
        """Gemini sends phrases of separate turns without a separating space ("system.Tomorrow")."""
        if current and not current[-1].isspace() and not delta[:1].isspace() and current[-1] in ".?!।,;:" and delta[:1].isalnum():
            return " " + delta
        return delta

    @property
    def committed(self) -> str:
        return normalize(self._committed)

    @property
    def interim(self) -> str:
        return normalize(self._interim)

    @property
    def text(self) -> str:
        return normalize(f"{self._committed} {self._interim}")
