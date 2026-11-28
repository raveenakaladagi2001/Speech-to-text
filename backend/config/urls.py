from django.urls import include, path

from speech import views

urlpatterns = [
    path("", views.index),
    path("api/", include("speech.urls")),
]

handler404 = "speech.views.not_found"
handler500 = "speech.views.server_error"
