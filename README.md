# vox.riko

> fast voice, sharp replies, quiet interface.

A minimal voice assistant powered by Pollinations.ai. Talk to Riko — she transcribes what you say, thinks of something snarky, and talks back. All in one pipeline, no backend needed.

---

## how it works

1. Paste your Pollinations API key
2. Pick a voice
3. Hit start — Riko greets you automatically
4. Tap the orb or press **space** to speak
5. Release to stop — she transcribes, responds, and speaks back

---

## stack

| step | model | api |
|---|---|---|
| speech-to-text | Whisper Large V3 (`whisper`) | `POST /v1/audio/transcriptions` |
| text generation | GPT-5.4 Nano (`openai-fast`) | `POST /v1/chat/completions` |
| text-to-speech | Qwen3-TTS Flash (`qwen-tts`) | `POST /v1/audio/speech` |

all via [gen.pollinations.ai](https://gen.pollinations.ai) — one API key, three models.

---

## features

- auto-greeting on session start
- conversation memory within a session
- orb animates per state — idle / listening / thinking / speaking
- space bar shortcut to toggle mic
- show/hide API key toggle
- voice descriptions per voice option
- clear conversation without ending session
- key stored in `localStorage` — never leaves your browser

---

## voices

| name | vibe |
|---|---|
| nova | balanced, clear, fast |
| shimmer | bright, airy, polished |
| alloy | neutral, steady, direct |
| coral | warm, expressive, close |
| sage | calm, low, measured |

---

## file structure

```
vox.riko/
├── index.html   — markup, setup + voice screens
├── style.css    — all styling, orb animations, states
├── app.js       — full pipeline logic, state management
└── README.md    — you are here
```

---

## running it

no build step. just open `index.html` in a browser. needs mic permission and a valid Pollinations API key from [enter.pollinations.ai](https://enter.pollinations.ai).

```bash
git clone https://github.com/ganya002/vox.riko
cd vox.riko
open index.html
```

---

## notes

- `qwen-tts` is a newer model on Pollinations — if TTS fails, check your key has access to it
- works best in Chrome or Edge (WebM audio support)
- Safari may need a different audio format — Firefox should work fine

---

## credits

built by [ganya002](https://github.com/ganya002) · powered by [Pollinations.ai](https://pollinations.ai) · Riko's personality is her own problem

---

*"hey. what do you want?"*
