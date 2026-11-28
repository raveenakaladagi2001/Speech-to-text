from django.db import models
from django.utils import timezone


class Transcription(models.Model):
    title = models.CharField(max_length=200)
    text = models.TextField()  # LONGTEXT on MySQL, so 50k chars of Devanagari fit
    language = models.CharField(max_length=10, default="auto", db_index=True)
    provider = models.CharField(max_length=30, default="manual")
    duration_seconds = models.FloatField(default=0.0)
    word_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "transcriptions"  # same table the previous FastAPI backend used, so existing history carries over

    def __str__(self) -> str:
        return f"{self.pk}: {self.title}"
