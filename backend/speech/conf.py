"""Application settings, loaded from environment variables and an optional `.env` file."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parent.parent / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_name: str = "Speech to Text"
    log_level: str = "INFO"

    # Django settings (override in .env).
    secret_key: str = "dev-only-insecure-key-change-me"
    debug: bool = True
    allowed_hosts: list[str] = ["localhost", "127.0.0.1", "[::1]"]

    # Database URL. PostgreSQL is the intended production database, e.g.
    #   postgres://user:pass@localhost:5432/speech_to_text   (or postgresql+psycopg://...)
    #   mysql://user:pass@localhost:3306/speech_to_text      (needs `pip install mysqlclient`)
    # SQLite is only a zero-setup fallback for local development.
    database_url: str = "sqlite:///speech_to_text.db"

    # Speech-to-text provider: "gemini" (Gemini Live API) or "whisper" (self-hosted faster-whisper).
    stt_provider: Literal["gemini", "whisper"] = "gemini"

    gemini_api_key: str | None = None
    gemini_live_model: str = "gemini-3.1-flash-live-preview"

    # Second pass: when recording stops, the whole clip is re-transcribed by a full Gemini model for accuracy.
    refine_enabled: bool = True
    gemini_refine_model: str = "gemini-3.1-flash-lite"

    # "Listen" (read the transcript aloud). "auto" (default) tries Microsoft neural voices (if edge-tts is installed),
    # then Gemini speech voices, then the Google Translate voice. Or force one: "edge", "gemini", "gtts".
    tts_provider: Literal["auto", "edge", "gemini", "gtts"] = "auto"
    edge_tts_rate: str = "-4%"  # speaking speed, e.g. "-10%" slower, "+10%" faster
    gemini_tts_model: str = "gemini-2.5-flash-preview-tts"
    gemini_tts_voice: str = "Kore"  # professional female voice. Others: Erinome (clear), Gacrux (mature), Sulafat (warm), Despina (smooth)

    whisper_model_size: str = "small"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"

    # Origins allowed to call the API / open the WebSocket from a browser (the frontend dev server).
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # Limits / validation
    max_session_seconds: int = Field(default=300, ge=10, le=3600)
    max_upload_mb: int = Field(default=18, ge=1, le=19)  # inline audio limit of the Gemini API is ~20 MB
    max_audio_chunk_bytes: int = Field(default=64_000, ge=1_024)
    title_max_length: int = 200
    text_max_length: int = 50_000
    tts_max_chars: int = Field(default=3_000, ge=100, le=10_000)


@lru_cache
def get_settings() -> Settings:
    return Settings()
