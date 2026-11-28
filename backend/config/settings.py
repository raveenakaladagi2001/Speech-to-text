"""Django settings. Values come from environment variables / backend/.env (see speech/conf.py)."""

from pathlib import Path
from urllib.parse import unquote, urlparse

from speech.conf import get_settings

BASE_DIR = Path(__file__).resolve().parent.parent
_env = get_settings()

SECRET_KEY = _env.secret_key
DEBUG = _env.debug
ALLOWED_HOSTS = _env.allowed_hosts

INSTALLED_APPS = [
    "daphne",  # ASGI server; makes `manage.py runserver` serve WebSockets too
    "django.contrib.staticfiles",
    "corsheaders",
    "channels",
    "speech",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "speech.middleware.JsonErrorMiddleware",
]

ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
WSGI_APPLICATION = "config.wsgi.application"
APPEND_SLASH = False  # API URLs have no trailing slash

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_TZ = True
STATIC_URL = "static/"
DEFAULT_AUTO_FIELD = "django.db.models.AutoField"


def _database(url: str) -> dict:
    """Turn a DATABASE_URL (sqlite / postgres / mysql) into a Django DATABASES entry."""
    parsed = urlparse(url)
    scheme = parsed.scheme.split("+")[0]
    if scheme == "sqlite":
        name = unquote(parsed.path[1:]) if parsed.path.startswith("/") else unquote(parsed.path)
        path = Path(name or "speech_to_text.db")
        return {"ENGINE": "django.db.backends.sqlite3", "NAME": path if path.is_absolute() else BASE_DIR / path}
    engines = {
        "postgres": "django.db.backends.postgresql",
        "postgresql": "django.db.backends.postgresql",
        "mysql": "django.db.backends.mysql",
    }
    if scheme not in engines:
        raise ValueError(f"Unsupported DATABASE_URL scheme: {parsed.scheme!r}")
    config = {
        "ENGINE": engines[scheme],
        "NAME": parsed.path.lstrip("/"),
        "USER": unquote(parsed.username or ""),
        "PASSWORD": unquote(parsed.password or ""),
        "HOST": parsed.hostname or "",
        "PORT": str(parsed.port or ""),
        "CONN_MAX_AGE": 60,
    }
    if scheme == "mysql":
        config["OPTIONS"] = {"charset": "utf8mb4"}
    return config


DATABASES = {"default": _database(_env.database_url)}

# Browser access: the frontend dev server's origin(s). The same list guards the WebSocket (speech/consumers.py).
CORS_ALLOWED_ORIGINS = _env.cors_origins
CORS_ALLOW_METHODS = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
CORS_ALLOW_HEADERS = ["content-type"]

SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
X_FRAME_OPTIONS = "DENY"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "%(asctime)s %(levelname)s [%(name)s] %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["console"], "level": _env.log_level.upper()},
}
