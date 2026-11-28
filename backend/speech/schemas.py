"""Request validation (pydantic). Responses are plain dicts built in views.py."""

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from speech.conf import get_settings
from speech.languages import LANGUAGES

_settings = get_settings()
TITLE_MAX = _settings.title_max_length
TEXT_MAX = _settings.text_max_length
SUMMARY_MIN_CHARS = 30

# Control characters (except tab/newline/carriage return) are stripped; NUL bytes also break PostgreSQL.
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

PROVIDERS = ("gemini", "whisper", "manual")
SORT_OPTIONS = ("newest", "oldest", "title", "longest")
SortOption = Literal["newest", "oldest", "title", "longest"]


def _clean(value: object) -> object:
    if isinstance(value, str):
        return _CONTROL_CHARS.sub("", value).strip()
    return value


def _check_title(value: str) -> str:
    if not value:
        raise ValueError("Title is required.")
    if len(value) > TITLE_MAX:
        raise ValueError(f"Title must be at most {TITLE_MAX} characters.")
    return re.sub(r"\s+", " ", value)


def _check_text(value: str) -> str:
    if not value:
        raise ValueError("Transcript text is required.")
    if len(value) > TEXT_MAX:
        raise ValueError(f"Transcript must be at most {TEXT_MAX:,} characters.")
    return value


def _check_language(value: str) -> str:
    if value not in LANGUAGES:
        raise ValueError("Unsupported language.")
    return value


def count_words(text: str) -> int:
    return len(text.split())


class TranscriptionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    text: str
    language: str = "auto"
    provider: str = "manual"
    duration_seconds: float = Field(default=0.0, ge=0, le=86_400)

    clean_strings = field_validator("title", "text", "language", "provider", mode="before")(_clean)
    validate_title = field_validator("title")(_check_title)
    validate_text = field_validator("text")(_check_text)
    validate_language = field_validator("language")(_check_language)

    @field_validator("provider")
    @classmethod
    def _provider(cls, value: str) -> str:
        if value not in PROVIDERS:
            raise ValueError(f"Provider must be one of: {', '.join(PROVIDERS)}.")
        return value


class TranscriptionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    text: str | None = None
    language: str | None = None

    clean_strings = field_validator("title", "text", "language", mode="before")(_clean)
    validate_title = field_validator("title")(lambda v: v if v is None else _check_title(v))
    validate_text = field_validator("text")(lambda v: v if v is None else _check_text(v))
    validate_language = field_validator("language")(lambda v: v if v is None else _check_language(v))

    @model_validator(mode="after")
    def _not_empty(self) -> "TranscriptionUpdate":
        if not self.model_fields_set:
            raise ValueError("Provide at least one field to update.")
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"'{name}' cannot be null.")
        return self


class BulkDeleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[int] = Field(min_length=1, max_length=100)

    @field_validator("ids")
    @classmethod
    def _positive_unique(cls, ids: list[int]) -> list[int]:
        if any(i < 1 for i in ids):
            raise ValueError("IDs must be positive integers.")
        return sorted(set(ids))


class TTSRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    language: str = "auto"

    clean_strings = field_validator("text", "language", mode="before")(_clean)
    validate_language = field_validator("language")(_check_language)

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        if not value:
            raise ValueError("Text is required.")
        limit = get_settings().tts_max_chars
        if len(value) > limit:
            raise ValueError(f"Text must be at most {limit:,} characters.")
        return value


class SummarizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    language: str = "auto"

    clean_text = field_validator("text", mode="before")(_clean)
    validate_language = field_validator("language")(_check_language)

    @field_validator("text")
    @classmethod
    def _length(cls, value: str) -> str:
        limit = get_settings().text_max_length
        if len(value) < SUMMARY_MIN_CHARS:
            raise ValueError("There is not enough text to summarise yet.")
        if len(value) > limit:
            raise ValueError(f"Text must be at most {limit:,} characters.")
        return value
