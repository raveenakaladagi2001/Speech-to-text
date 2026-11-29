"""ASGI entry point: HTTP goes to Django, WebSockets to Channels."""

import os

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

from django.core.asgi import get_asgi_application  # noqa: E402

django_asgi_app = get_asgi_application()  # must run before importing anything that touches models

from channels.routing import ProtocolTypeRouter, URLRouter  # noqa: E402

from speech import warmup  # noqa: E402
from speech.routing import websocket_urlpatterns  # noqa: E402

warmup.start()  # import the heavy libraries in the background so the first request is not slow

application = ProtocolTypeRouter({"http": django_asgi_app, "websocket": URLRouter(websocket_urlpatterns)})
