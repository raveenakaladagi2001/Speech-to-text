"""Render errors as the JSON shape the frontend expects: {"detail": "message"} or {"detail": [{loc, msg}, ...]}."""

import logging

from django.db import DatabaseError
from django.http import JsonResponse

from speech.errors import ApiError

logger = logging.getLogger(__name__)


class JsonErrorMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_exception(self, request, exception):
        if isinstance(exception, ApiError):
            return JsonResponse({"detail": exception.detail}, status=exception.status)
        if isinstance(exception, DatabaseError):
            logger.exception("Database error", exc_info=exception)
            return JsonResponse({"detail": "A database error occurred. Please try again."}, status=500)
        return None
