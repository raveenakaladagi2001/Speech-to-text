from django.urls import path

from speech import views

urlpatterns = [
    path("health", views.health),
    path("health/stt", views.stt_health),
    path("config", views.client_config),
    path("transcriptions", views.TranscriptionCollection.as_view()),
    path("transcriptions/stats", views.stats),
    path("transcriptions/bulk-delete", views.bulk_delete),
    path("transcriptions/<int:pk>", views.TranscriptionDetail.as_view()),
    path("tts", views.text_to_speech),
    path("transcribe", views.transcribe_file),
    path("summarize", views.summarize),
]
