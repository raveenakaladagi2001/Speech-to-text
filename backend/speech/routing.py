from django.urls import path

from speech.consumers import TranscribeConsumer

websocket_urlpatterns = [path("ws/transcribe", TranscribeConsumer.as_asgi())]
