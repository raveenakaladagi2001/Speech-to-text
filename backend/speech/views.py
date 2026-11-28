"""HTTP API views. Response shapes match what the frontend (frontend/js/app.js) expects."""

import asyncio
import json
import logging
import math
from datetime import datetime, timedelta, timezone

from django.db import connection
from django.db.models import Count, Q, Sum
from django.db.models.functions import Coalesce, Lower
from django.http import HttpResponse, JsonResponse
from django.views import View
from pydantic import BaseModel, ValidationError

from speech.conf import get_settings
from speech.errors import ApiError
from speech.languages import LANGUAGES
from speech.models import Transcription
from speech.schemas import (
    SORT_OPTIONS,
    BulkDeleteRequest,
    SummarizeRequest,
    TranscriptionCreate,
    TranscriptionUpdate,
    TTSRequest,
    count_words,
)
from speech.services import tts as tts_service
from speech.services.stt import get_stt_provider

logger = logging.getLogger(__name__)

ACTIVITY_DAYS = 14

# Formats Gemini accepts for audio understanding (browsers label m4a as audio/mp4 or audio/x-m4a).
ALLOWED_AUDIO = {
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/mpeg": "audio/mp3",
    "audio/mp3": "audio/mp3",
    "audio/ogg": "audio/ogg",
    "audio/flac": "audio/flac",
    "audio/x-flac": "audio/flac",
    "audio/aac": "audio/aac",
    "audio/mp4": "audio/aac",
    "audio/x-m4a": "audio/aac",
    "audio/m4a": "audio/aac",
    "audio/aiff": "audio/aiff",
    "audio/x-aiff": "audio/aiff",
    "audio/webm": "audio/webm",
}


# ----------------------------------------------------------------------------------------------- helpers


def _invalid(loc: list, msg: str) -> ApiError:
    return ApiError(422, [{"loc": loc, "msg": msg, "type": "value_error"}])


def parse_body(request, model: type[BaseModel]):
    """Validate a JSON request body. Failures become a 422 shaped like [{loc, msg}, ...]."""
    try:
        payload = json.loads(request.body or b"")
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise _invalid(["body"], "Request body must be valid JSON.") from None
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        errors = [{"loc": ["body", *e["loc"]], "msg": e["msg"], "type": e["type"]} for e in exc.errors()]
        raise ApiError(422, errors) from None


def int_param(request, name: str, default: int, lo: int, hi: int) -> int:
    raw = request.GET.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError:
        raise _invalid(["query", name], "Input should be a valid integer.") from None
    if not lo <= value <= hi:
        raise _invalid(["query", name], f"Input should be between {lo} and {hi}.")
    return value


def text_param(request, name: str, default: str, max_length: int) -> str:
    value = request.GET.get(name, default)
    if len(value) > max_length:
        raise _invalid(["query", name], f"Input should have at most {max_length} characters.")
    return value


def serialize(item: Transcription) -> dict:
    return {
        "id": item.pk,
        "title": item.title,
        "text": item.text,
        "language": item.language,
        "provider": item.provider,
        "duration_seconds": item.duration_seconds,
        "word_count": item.word_count,
        "created_at": item.created_at.isoformat(),
        "updated_at": item.updated_at.isoformat(),
    }


def get_or_404(pk: int) -> Transcription:
    try:
        return Transcription.objects.get(pk=pk)
    except Transcription.DoesNotExist:
        raise ApiError(404, "Transcription not found.") from None


# ----------------------------------------------------------------------------------------------- system


def index(request):
    return JsonResponse({"name": get_settings().app_name, "health": "/api/health"})


def not_found(request, exception=None):
    return JsonResponse({"detail": "Not found."}, status=404)


def server_error(request):
    return JsonResponse({"detail": "Internal server error."}, status=500)


def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        logger.exception("Database health check failed")
        return JsonResponse({"status": "error", "database": "unavailable"}, status=503)
    return JsonResponse({"status": "ok", "database": "ok"})


async def stt_health(request):
    provider = get_stt_provider()
    ready, message = provider.status()
    if not ready:
        return JsonResponse({"status": "error", "message": message}, status=503)
    session = provider.create_session("auto")
    try:
        await asyncio.wait_for(session.start(), timeout=10)
    except asyncio.TimeoutError:
        return JsonResponse({"status": "error", "message": "The speech service did not answer within 10 seconds."}, status=503)
    except Exception as exc:
        logger.warning("STT health check failed: %s", str(exc)[:200])
        return JsonResponse({"status": "error", "message": f"Could not open a speech session: {exc}"[:300]}, status=503)
    finally:
        await session.close()
    return JsonResponse({"status": "ok", "provider": provider.name, "message": message})


def client_config(request):
    settings = get_settings()
    provider = get_stt_provider()
    ready, message = provider.status()
    return JsonResponse(
        {
            "app_name": settings.app_name,
            "provider": {"name": provider.name, "label": provider.label, "ready": ready, "message": message},
            "languages": [{"code": code, "label": label} for code, label in LANGUAGES.items()],
            "limits": {
                "max_session_seconds": settings.max_session_seconds,
                "title_max_length": settings.title_max_length,
                "text_max_length": settings.text_max_length,
                "tts_max_chars": settings.tts_max_chars,
                "max_upload_mb": settings.max_upload_mb,
            },
        }
    )


# ----------------------------------------------------------------------------------------------- transcriptions CRUD

_SORTS = {
    "newest": ("-created_at", "-id"),
    "oldest": ("created_at", "id"),
    "title": (Lower("title").asc(), "-id"),
    "longest": ("-duration_seconds", "-id"),
}


class TranscriptionCollection(View):
    def get(self, request):
        query = text_param(request, "q", "", 200).strip()
        language = text_param(request, "language", "", 10)
        sort = request.GET.get("sort", "newest")
        if sort not in SORT_OPTIONS:
            raise _invalid(["query", "sort"], f"Input should be one of: {', '.join(SORT_OPTIONS)}.")
        page = int_param(request, "page", 1, 1, 100_000)
        page_size = int_param(request, "page_size", 10, 1, 100)
        if language and language not in LANGUAGES:
            raise ApiError(422, "Unsupported language filter.")

        qs = Transcription.objects.all()
        if query:
            qs = qs.filter(Q(title__icontains=query) | Q(text__icontains=query))
        if language:
            qs = qs.filter(language=language)
        total = qs.count()
        start = (page - 1) * page_size
        items = qs.order_by(*_SORTS[sort])[start : start + page_size]
        return JsonResponse(
            {
                "items": [serialize(i) for i in items],
                "total": total,
                "page": page,
                "page_size": page_size,
                "pages": max(1, math.ceil(total / page_size)),
            }
        )

    def post(self, request):
        data = parse_body(request, TranscriptionCreate)
        item = Transcription.objects.create(**data.model_dump(), word_count=count_words(data.text))
        return JsonResponse(serialize(item), status=201)


class TranscriptionDetail(View):
    def get(self, request, pk: int):
        return JsonResponse(serialize(get_or_404(pk)))

    def patch(self, request, pk: int):
        item = get_or_404(pk)
        data = parse_body(request, TranscriptionUpdate)
        changes = data.model_dump(exclude_unset=True)
        for field, value in changes.items():
            setattr(item, field, value)
        if "text" in changes:
            item.word_count = count_words(item.text)
        item.save()
        return JsonResponse(serialize(item))

    def delete(self, request, pk: int):
        get_or_404(pk).delete()
        return HttpResponse(status=204)


def bulk_delete(request):
    if request.method != "POST":
        return HttpResponse(status=405)
    data = parse_body(request, BulkDeleteRequest)
    deleted, _ = Transcription.objects.filter(pk__in=data.ids).delete()
    return JsonResponse({"deleted": deleted})


def stats(request):
    totals = Transcription.objects.aggregate(
        total=Count("id"),
        words=Coalesce(Sum("word_count"), 0),
        seconds=Coalesce(Sum("duration_seconds"), 0.0),
    )
    by_language = (
        Transcription.objects.values("language").annotate(count=Count("id")).order_by("-count", "language")
    )
    today = datetime.now(timezone.utc).date()
    first_day = today - timedelta(days=ACTIVITY_DAYS - 1)
    recent = Transcription.objects.filter(
        created_at__gte=datetime.combine(first_day, datetime.min.time(), timezone.utc)
    ).values_list("created_at", "word_count", "duration_seconds")
    per_day: dict[str, dict] = {}
    for moment, words, seconds in recent:
        day = per_day.setdefault(moment.astimezone(timezone.utc).date().isoformat(), {"count": 0, "words": 0, "seconds": 0.0})
        day["count"] += 1
        day["words"] += words or 0
        day["seconds"] += seconds or 0.0
    empty = {"count": 0, "words": 0, "seconds": 0.0}
    activity = [
        {"date": (d := (first_day + timedelta(days=i)).isoformat()), **per_day.get(d, empty)} for i in range(ACTIVITY_DAYS)
    ]
    return JsonResponse(
        {
            "activity": activity,
            "total": totals["total"],
            "total_words": int(totals["words"]),
            "total_duration_seconds": float(totals["seconds"]),
            "languages": [{"language": row["language"], "count": row["count"]} for row in by_language],
        }
    )


# ----------------------------------------------------------------------------------------------- speech services


async def text_to_speech(request):
    if request.method != "POST":
        return HttpResponse(status=405)
    payload = parse_body(request, TTSRequest)
    try:
        audio = await asyncio.to_thread(tts_service.synthesize, payload.text, payload.language)
    except tts_service.TTSUnavailableError as exc:
        raise ApiError(502, str(exc)) from exc
    content_type = "audio/wav" if audio[:4] == b"RIFF" else "audio/mpeg"
    response = HttpResponse(audio, content_type=content_type)
    response["Cache-Control"] = "no-store"
    return response


async def summarize(request):
    if request.method != "POST":
        return HttpResponse(status=405)
    payload = parse_body(request, SummarizeRequest)
    provider = get_stt_provider()
    ready, message = provider.status()
    if not ready:
        raise ApiError(503, f"Speech service is not configured: {message}")
    try:
        result = await asyncio.wait_for(provider.summarize(payload.text, payload.language), timeout=40)
    except NotImplementedError:
        raise ApiError(501, "This provider cannot summarise.") from None
    except asyncio.TimeoutError:
        raise ApiError(504, "The summary took too long. Try again.") from None
    except Exception as exc:
        logger.warning("Summary failed: %s", str(exc)[:200])
        raise ApiError(502, "Could not generate a summary right now. Try again.") from exc
    return JsonResponse(
        {
            "summary": result.get("summary", ""),
            "keywords": result.get("keywords", []),
            "action_items": result.get("action_items", []),
        }
    )


async def transcribe_file(request):
    """Transcribe an uploaded audio file. The audio is the raw request body, with its own Content-Type:

        POST /api/transcribe?language=en     Content-Type: audio/mpeg      <bytes>
    """
    if request.method != "POST":
        return HttpResponse(status=405)
    settings = get_settings()
    language = text_param(request, "language", "auto", 10)
    hints = text_param(request, "hints", "", 600)
    if language not in LANGUAGES:
        raise ApiError(422, "Unsupported language.")
    provider = get_stt_provider()
    ready, message = provider.status()
    if not ready:
        raise ApiError(503, f"Speech service is not configured: {message}")

    content_type = request.META.get("CONTENT_TYPE", "").split(";")[0].strip().lower()
    mime = ALLOWED_AUDIO.get(content_type)
    if mime is None:
        raise ApiError(415, "Unsupported audio type. Use WAV, MP3, M4A/AAC, OGG, FLAC or WebM.")

    limit = settings.max_upload_mb * 1024 * 1024
    too_large = ApiError(413, f"File is too large (max {settings.max_upload_mb} MB).")
    declared = request.META.get("CONTENT_LENGTH", "")
    if declared.isdigit() and int(declared) > limit:
        raise too_large
    data = request.read(limit + 1)  # bounded read, even when Content-Length is missing or wrong
    if len(data) > limit:
        raise too_large
    if len(data) < 1024:
        raise ApiError(422, "The audio file is empty or too short.")

    try:
        text = await asyncio.wait_for(provider.transcribe_file(data, mime, language, hints=hints), timeout=70)
    except NotImplementedError:
        raise ApiError(501, "This speech provider cannot transcribe files.") from None
    except asyncio.TimeoutError:
        raise ApiError(504, "Transcription took too long. Try a shorter file.") from None
    except Exception as exc:
        logger.warning("File transcription failed: %s", str(exc)[:200])
        raise ApiError(502, "The speech service could not read that file. Try WAV or MP3.") from exc
    return JsonResponse({"text": (text or "").strip(), "bytes": len(data)})
