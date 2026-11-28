# Speech to Text

Real-time multilingual (English / Hindi / Kannada, incl. Hinglish) speech-to-text with a history dashboard.

```
backend/    Django + Channels (config/, speech/, manage.py, requirements.txt, .env)
frontend/   React + Vite app  (src/, public/, package.json, .env)
```

## Run

```
# backend  -> http://127.0.0.1:8000   (HTTP API + live WebSocket)
cd backend
pip install -r requirements.txt
copy .env.example .env          # then set GEMINI_API_KEY
python manage.py migrate        # use `migrate --fake-initial` if you already have a speech_to_text.db from before
python manage.py runserver

# frontend -> http://localhost:5173
cd frontend
npm install                     # first time only
npm run dev
```

`frontend/.env` (`VITE_API_BASE`) points the UI at the API. Serving the UI from another origin? Add it to
`CORS_ORIGINS` in `backend/.env`. `npm run build` creates a production bundle in `frontend/dist`.

## How transcription works

1. The browser streams 16 kHz PCM over a WebSocket; Gemini Live returns text phrase by phrase (a "live draft").
2. Chrome/Edge's built-in recognizer shows greyed instant words while you speak (English/Hindi/Hinglish/Kannada only).
3. When you stop, the whole clip is re-transcribed by a full Gemini model (hedged across fallbacks) and written
   in the **language you selected** (translated if you spoke another one). Auto-detect keeps what was spoken.
