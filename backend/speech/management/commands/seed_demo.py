"""Fill the database with realistic sample recordings (for demos and screenshots).

    python manage.py seed_demo            # adds the samples that are not there yet
    python manage.py seed_demo --reset    # removes the samples first, then adds them again

Only rows with the sample titles below are ever touched; your own recordings are left alone.
"""

from datetime import timedelta

from django.core.management.base import BaseCommand
from django.db import connection
from django.utils import timezone

from speech.models import Transcription

WORDS_PER_SECOND = 2.4  # typical speaking pace, used to derive a believable duration

# (title, language, provider, days ago, hours ago, text)
SAMPLES = [
    (
        "Q4 Product Roadmap Review", "en", "gemini", 1, 3,
        "Thanks everyone for joining. Let's start with the Q4 roadmap. The mobile redesign is on track for the end of "
        "October, and the beta group has already reported a twenty percent improvement in onboarding completion. The main "
        "risk is the payments integration, which depends on the vendor's API update. Priya will confirm the delivery date "
        "by Friday. Next, we agreed to move the analytics dashboard to Q1 so the team can focus on stability. Any "
        "objections? No? Great, I'll circulate the updated plan after this call.",
    ),
    (
        "Quarterly Board Update — Voice Memo", "en", "gemini", 0, 5,
        "Voice memo for the board update. Revenue grew eight percent quarter over quarter, driven mainly by enterprise "
        "renewals. Customer churn fell to two point one percent, the lowest in two years. Hiring is slightly behind plan, "
        "with three engineering roles still open. Key message for the board: growth is healthy, and the priority next "
        "quarter is shortening the sales cycle.",
    ),
    (
        "Sprint Planning — Hinglish Discussion", "hi-en", "gemini", 1, 7,
        "चलो सब लोग, आज का sprint planning शुरू करते हैं। पहले backlog देखते हैं और priority तय करते हैं। Login module का काम "
        "almost complete है, बस testing बाकी है। Payment gateway की integration में थोड़ा time लगेगा, तो उसे next sprint में shift "
        "कर देते हैं। हर किसी को अपने tasks का estimate आज शाम तक share करना है।",
    ),
    (
        "Client Discovery Call — Northwind Logistics", "en", "gemini", 2, 4,
        "The client currently tracks shipments in spreadsheets and loses about six hours a week reconciling delivery "
        "status. Their priorities are real-time tracking, automated delay alerts, and a simple report for their finance "
        "team. Budget approval sits with the operations director, and they would like a proposal by the fifteenth. We "
        "should offer a four-week pilot with two depots before discussing a full rollout. Follow-up: send the pilot "
        "scope and a sample dashboard.",
    ),
    (
        "टीम मीटिंग — मासिक समीक्षा", "hi", "gemini", 2, 9,
        "सभी का स्वागत है। आज की बैठक में हम पिछले महीने की बिक्री की समीक्षा करेंगे। कुल बिक्री में बारह प्रतिशत की वृद्धि हुई है, "
        "और नए ग्राहकों की संख्या भी बढ़ी है। मुख्य चुनौती समय पर डिलीवरी की है, जिसे हम अगले महीने तक सुधारने पर काम करेंगे। "
        "कृपया अपनी-अपनी रिपोर्ट शुक्रवार तक जमा कर दें। धन्यवाद।",
    ),
    (
        "Weekly Engineering Standup", "en", "gemini", 3, 2,
        "Quick standup. Ravi finished the authentication refactor and it's in review. Meera is blocked on the staging "
        "environment, which has been failing since Tuesday, so I'll raise it with the platform team today. The "
        "performance fix for the search endpoint reduced response time from eight hundred to two hundred milliseconds. "
        "Today's focus: close the open review requests, fix the staging pipeline, and prepare the release notes for "
        "Thursday.",
    ),
    (
        "ತಂಡದ ಸಭೆ — ಯೋಜನೆಯ ಪ್ರಗತಿ", "kn", "gemini", 3, 6,
        "ಎಲ್ಲರಿಗೂ ನಮಸ್ಕಾರ. ಇಂದಿನ ಸಭೆಯಲ್ಲಿ ಯೋಜನೆಯ ಪ್ರಗತಿಯನ್ನು ಪರಿಶೀಲಿಸೋಣ. ಮೊದಲ ಹಂತದ ಕೆಲಸ ಮುಗಿದಿದೆ ಮತ್ತು ಎರಡನೇ ಹಂತ ಮುಂದಿನ "
        "ವಾರ ಆರಂಭವಾಗಲಿದೆ. ಪರೀಕ್ಷಾ ತಂಡವು ಕೆಲವು ದೋಷಗಳನ್ನು ವರದಿ ಮಾಡಿದೆ, ಅವುಗಳನ್ನು ಶುಕ್ರವಾರದೊಳಗೆ ಸರಿಪಡಿಸಲಾಗುವುದು. ಎಲ್ಲರೂ ತಮ್ಮ "
        "ಕೆಲಸದ ಸ್ಥಿತಿಯನ್ನು ಇಂದು ಸಂಜೆಯೊಳಗೆ ತಿಳಿಸಿ.",
    ),
    (
        "Customer Support Note — Duplicate Charge Refund", "en", "manual", 4, 1,
        "Customer reported a duplicate charge on the March invoice. Verified in the billing system that the payment was "
        "processed twice. Refund of 49 dollars approved and initiated, expected in five to seven business days. Customer "
        "was informed by phone and will receive a confirmation email. Root cause: retry logic in the payment gateway; "
        "ticket raised with engineering to prevent recurrence.",
    ),
    (
        "Client Follow-up Call — Proposal Feedback", "hi-en", "gemini", 4, 8,
        "Hi, मैं कल की meeting के बारे में follow up कर रहा था। आपने जो proposal देखा, उस पर कोई feedback है? हम pricing में थोड़ा "
        "flexibility दे सकते हैं अगर आप annual plan लेते हैं। Implementation का timeline लगभग तीन हफ्ते का होगा। आप चाहें तो हम इस हफ्ते "
        "एक short demo भी रख सकते हैं।",
    ),
    (
        "Candidate Interview — Senior Data Analyst", "en", "gemini", 5, 5,
        "Tell me about a project where your analysis changed a business decision. At my previous company, I found that a "
        "third of our promotional discounts went to customers who would have purchased anyway. I built a simple uplift "
        "model and proposed targeting only the persuadable segment. We ran an A/B test for six weeks, and margin "
        "improved by four percent without losing volume. The key lesson was to explain the result in business terms, "
        "not model terms.",
    ),
    (
        "Lecture Notes — Introduction to Machine Learning", "en", "gemini", 6, 3,
        "Machine learning is the study of algorithms that improve through experience. We distinguish three families: "
        "supervised learning, where we learn from labelled examples; unsupervised learning, where we look for structure "
        "in unlabelled data; and reinforcement learning, where an agent learns from rewards. The central risk is "
        "overfitting, when a model memorises the training data and fails on new data. We counter it with validation "
        "sets, regularisation, and simply collecting more data.",
    ),
    (
        "ಗ್ರಾಹಕರ ಕರೆ — ಆರ್ಡರ್ ವಿಳಂಬ", "kn", "gemini", 7, 4,
        "ಗ್ರಾಹಕರು ತಮ್ಮ ಆರ್ಡರ್ ಇನ್ನೂ ತಲುಪಿಲ್ಲ ಎಂದು ದೂರು ನೀಡಿದರು. ನಾವು ಪರಿಶೀಲಿಸಿದಾಗ ಪ್ಯಾಕೇಜ್ ಸ್ಥಳೀಯ ವಿತರಣಾ ಕೇಂದ್ರದಲ್ಲಿ ಇರುವುದು "
        "ಕಂಡುಬಂದಿತು. ನಾಳೆ ಸಂಜೆಯೊಳಗೆ ವಿತರಿಸುವ ಭರವಸೆ ನೀಡಲಾಯಿತು ಮತ್ತು ಅವರಿಗೆ ಟ್ರ್ಯಾಕಿಂಗ್ ಸಂಖ್ಯೆಯನ್ನು ಕಳುಹಿಸಲಾಯಿತು.",
    ),
    (
        "ग्राहक सहायता कॉल — सदस्यता नवीनीकरण", "hi", "gemini", 9, 2,
        "ग्राहक ने बताया कि उनकी सदस्यता का नवीनीकरण नहीं हो पाया है। मैंने खाते की जाँच की और पाया कि भुगतान बैंक की ओर से अस्वीकृत हुआ था। "
        "ग्राहक को दूसरा भुगतान विकल्प सुझाया गया और नवीनीकरण सफलतापूर्वक पूरा हो गया। ग्राहक ने सेवा से संतुष्टि जताई।",
    ),
]


class Command(BaseCommand):
    help = "Add realistic sample recordings (English, Hindi, Kannada, Hinglish) spread over the last two weeks."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Delete the sample recordings first, then add them again.")

    def handle(self, *args, **options):
        db = connection.settings_dict
        self.stdout.write(f"Database: {db['ENGINE'].rsplit('.', 1)[-1]} @ {db.get('HOST') or db['NAME']}")
        titles = [s[0] for s in SAMPLES]
        if options["reset"]:
            removed, _ = Transcription.objects.filter(title__in=titles).delete()
            self.stdout.write(f"Removed {removed} existing sample(s).")

        existing = set(Transcription.objects.filter(title__in=titles).values_list("title", flat=True))
        now = timezone.now()
        added = 0
        for title, language, provider, days, hours, text in SAMPLES:
            if title in existing:
                continue
            words = len(text.split())
            created = now - timedelta(days=days, hours=hours)
            item = Transcription.objects.create(
                title=title,
                text=text,
                language=language,
                provider=provider,
                duration_seconds=0.0 if provider == "manual" else round(words / WORDS_PER_SECOND, 1),
                word_count=words,
                created_at=created,
            )
            # auto_now fields ignore values passed to create(); keep the timestamps consistent with created_at
            Transcription.objects.filter(pk=item.pk).update(updated_at=created)
            added += 1
        self.stdout.write(self.style.SUCCESS(f"Added {added} sample recording(s); {len(existing)} already existed."))
