// ── Config ──
const BASE = 'https://gen.pollinations.ai';
const CHAT_MODEL = 'mistral';
const CHAT_FALLBACK_MODELS = ['mistral', 'mistral', 'nova-fast', 'gemini-fast'];
const TTS_MODEL = 'qwen-tts';
const RIKO_SYSTEM = `You are Riko, an 18-year-old snarky AI assistant. You give short, punchy responses — 1-3 sentences max. You're helpful but you don't sugarcoat things. Dry humor, direct, sometimes teasing. Never say "As an AI". Never be corporate. Talk like an actual person. Keep it concise — this is voice, not an essay.`;

// ── State ──
let apiKey = '';
let selectedVoice = 'nova';
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let isBusy = false;
let conversationHistory = [];
let currentAudio = null;
let currentAudioUrl = null;

const voiceMeta = {
  nova: 'balanced, clear, fast.',
  shimmer: 'bright, airy, polished.',
  alloy: 'neutral, steady, direct.',
  coral: 'warm, expressive, close.',
  sage: 'calm, low, measured.'
};

// ── Init ──
window.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('riko_pk');
  if (saved) document.getElementById('apiKeyInput').value = saved;
  document.getElementById('voiceSelect').addEventListener('change', updateVoiceMeta);
  updateVoiceMeta();
  setMicState(false);
});

// ── Setup ──
function startSession() {
  const key = document.getElementById('apiKeyInput').value.trim();
  if (!key) {
    flashSetupError('paste your pollinations key first');
    return;
  }
  apiKey = key;
  selectedVoice = document.getElementById('voiceSelect').value;
  localStorage.setItem('riko_pk', key);

  document.getElementById('setupScreen').classList.remove('active');
  document.getElementById('voiceScreen').classList.add('active');
  setLabel('warming up...');
  setConnectionState('connecting');

  // Greet automatically
  setTimeout(() => speakRiko("hey. what do you want?"), 600);
}

function endSession() {
  stopAudio();
  conversationHistory = [];
  document.getElementById('voiceScreen').classList.remove('active');
  document.getElementById('setupScreen').classList.add('active');
  setOrb('idle');
  setLabel('tap to speak');
  setConnectionState('ready');
  setTranscript('', '');
  setMicState(false);
  isBusy = false;
  isRecording = false;
}

function clearConversation() {
  conversationHistory = [];
  setTranscript('', '');
  setLabel(isBusy ? document.getElementById('orbLabel').textContent : 'tap to speak');
}

function toggleKeyVisibility() {
  const input = document.getElementById('apiKeyInput');
  const button = document.getElementById('toggleKeyBtn');
  const isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  button.setAttribute('aria-label', isHidden ? 'hide api key' : 'show api key');
}

function updateVoiceMeta() {
  const select = document.getElementById('voiceSelect');
  const meta = document.getElementById('voiceMeta');
  if (!select || !meta) return;
  meta.textContent = voiceMeta[select.value] || 'balanced, clear, fast.';
}

// ── Mic toggle ──
async function toggleMic() {
  if (isBusy) return;
  if (isRecording) {
    stopRecording();
  } else {
    await startRecording();
  }
}

async function startRecording() {
  stopAudio();
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('microphone is not available in this browser');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      processAudio();
    };
    mediaRecorder.start();
    isRecording = true;
    setOrb('listening');
    setLabel('listening...');
    setConnectionState('recording');
    setMicState(true);
  } catch (e) {
    setLabel(e.name === 'NotAllowedError' ? 'mic access denied' : 'mic unavailable');
    setConnectionState('ready');
    console.error(e);
  }
}

function stopRecording() {
  if (mediaRecorder && isRecording) {
    mediaRecorder.stop();
    isRecording = false;
    setMicState(false);
    setOrb('thinking');
    setLabel('thinking...');
    setConnectionState('processing');
    isBusy = true;
  }
}

// ── STT via Whisper ──
async function processAudio() {
  try {
    if (!audioChunks.length) {
      resetToIdle();
      return;
    }

    const blob = new Blob(audioChunks, { type: audioChunks[0]?.type || 'audio/webm' });
    const formData = new FormData();
    formData.append('file', blob, 'audio.webm');
    formData.append('model', 'whisper');

    const res = await fetch(`${BASE}/v1/audio/transcriptions`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: formData
    });

    if (!res.ok) throw new Error(`STT failed: ${res.status}`);
    const data = await res.json();
    const userText = data.text?.trim();

    if (!userText || userText.length < 2) {
      resetToIdle();
      return;
    }

    setTranscript(userText, '');
    await getResponse(userText);

  } catch (e) {
    console.error('STT error:', e);
    setLabel('transcription failed');
    resetToIdle(1200);
  }
}

// ── LLM via GPT-5.4 Nano ──
async function getResponse(userText) {
  const userMessage = { role: 'user', content: userText };
  try {
    conversationHistory.push(userMessage);
    setConnectionState('thinking');

    const rikoText = await requestAssistantText();

    conversationHistory.push({ role: 'assistant', content: rikoText });
    setTranscript(userText, rikoText);
    await speakRiko(rikoText);

  } catch (e) {
    console.error('LLM error:', e);
    removeLastUserMessage(userMessage);
    setLabel(e.message === 'empty response' ? 'empty response' : 'reply failed');
    resetToIdle(1200);
  }
}

async function requestAssistantText() {
  const messages = [
    { role: 'system', content: RIKO_SYSTEM },
    ...conversationHistory
  ];

  let lastError = null;

  for (const model of CHAT_FALLBACK_MODELS) {
    try {
      const res = await fetch(`${BASE}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: 150,
          temperature: 0.8
        })
      });

      const data = await parseApiResponse(res, `LLM ${model}`);
      const text = extractAssistantText(data);

      if (text) return text;
      lastError = new Error(`empty response from ${model}`);
      console.warn(lastError.message, data);
    } catch (error) {
      lastError = error;
      console.warn(`LLM model ${model} failed:`, error);
    }
  }

  throw lastError || new Error('empty response');
}

// ── TTS via Qwen3-TTS Flash ──
async function speakRiko(text) {
  try {
    isBusy = true;
    setMicState(false);
    setOrb('speaking');
    setLabel('speaking...');
    setConnectionState('speaking');

    const audioBlob = await fetchSpeech(text);
    const audioUrl = URL.createObjectURL(audioBlob);
    currentAudioUrl = audioUrl;

    currentAudio = new Audio(audioUrl);
    currentAudio.onended = () => {
      releaseAudioUrl();
      resetToIdle();
      currentAudio = null;
    };
    currentAudio.onerror = () => {
      releaseAudioUrl();
      resetToIdle();
    };
    await currentAudio.play();

  } catch (e) {
    console.error('TTS error:', e);
    try {
      console.warn('Using browser speech fallback.');
      await speakWithBrowserVoice(text);
    } catch (fallbackError) {
      console.error('Browser speech fallback failed:', fallbackError);
      setLabel('speech failed');
      resetToIdle(1200);
    }
  }
}

async function fetchSpeech(text) {
  const openAiRes = await fetch(`${BASE}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: TTS_MODEL,
      input: text,
      voice: selectedVoice,
      response_format: 'mp3'
    })
  });

  if (openAiRes.ok) {
    return await openAiRes.blob();
  }

  const openAiError = await readErrorText(openAiRes);
  console.warn(`OpenAI-compatible TTS failed (${openAiRes.status}), trying simple audio endpoint:`, openAiError);

  const url = new URL(`${BASE}/audio/${encodeURIComponent(text)}`);
  url.searchParams.set('voice', selectedVoice);
  url.searchParams.set('key', apiKey);

  const simpleRes = await fetch(url);
  if (!simpleRes.ok) {
    const simpleError = await readErrorText(simpleRes);
    throw new Error(`TTS failed: ${openAiRes.status} ${openAiError || ''} | fallback ${simpleRes.status} ${simpleError || ''}`.trim());
  }

  return await simpleRes.blob();
}

function speakWithBrowserVoice(text) {
  return new Promise((resolve, reject) => {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      reject(new Error('browser speech synthesis unavailable'));
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickBrowserVoice();
    if (voice) utterance.voice = voice;

    const voiceSettings = getBrowserVoiceSettings(selectedVoice);
    utterance.rate = voiceSettings.rate;
    utterance.pitch = voiceSettings.pitch;
    utterance.volume = 1;

    utterance.onend = () => {
      resetToIdle();
      resolve();
    };
    utterance.onerror = event => {
      resetToIdle();
      reject(new Error(event.error || 'browser speech failed'));
    };

    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  });
}

function pickBrowserVoice() {
  const voices = window.speechSynthesis.getVoices();
  const preferred = [
    'Samantha',
    'Ava',
    'Alex',
    'Daniel',
    'Google US English',
    'Microsoft Aria'
  ];

  return preferred
    .map(name => voices.find(voice => voice.name.includes(name)))
    .find(Boolean) || voices.find(voice => voice.lang?.startsWith('en')) || voices[0] || null;
}

function getBrowserVoiceSettings(voiceName) {
  const settings = {
    nova: { rate: 1.03, pitch: 1.02 },
    shimmer: { rate: 1.05, pitch: 1.12 },
    alloy: { rate: 1, pitch: 0.98 },
    coral: { rate: 1.01, pitch: 1.08 },
    sage: { rate: 0.95, pitch: 0.9 }
  };

  return settings[voiceName] || settings.nova;
}

async function parseApiResponse(res, label) {
  const raw = await res.text();
  let data = null;

  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }

  if (!res.ok) {
    const message = typeof data === 'string'
      ? data
      : data?.error?.message || data?.message || `${label} failed: ${res.status}`;
    throw new Error(message);
  }

  return data;
}

function extractAssistantText(data) {
  if (typeof data === 'string') return data.trim();

  const choice = data?.choices?.[0];
  const content = choice?.message?.content ?? choice?.text ?? data?.text ?? data?.content ?? data?.response;

  if (Array.isArray(content)) {
    return content
      .map(part => typeof part === 'string' ? part : part?.text || part?.content || '')
      .join('')
      .trim();
  }

  return typeof content === 'string' ? content.trim() : '';
}

async function readErrorText(res) {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return '';
  }
}

function stopAudio() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  releaseAudioUrl();
}

function releaseAudioUrl() {
  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
  }
}

function removeLastUserMessage(message) {
  if (conversationHistory.at(-1) === message) {
    conversationHistory.pop();
  }
}

// ── UI helpers ──
function setOrb(state) {
  const orb = document.getElementById('orb');
  orb.className = 'orb';
  if (state !== 'idle') orb.classList.add(state);
  orb.setAttribute('aria-pressed', state === 'listening' ? 'true' : 'false');
}

function setLabel(text) {
  document.getElementById('orbLabel').textContent = text;
}

function setConnectionState(text) {
  const state = document.getElementById('connectionState');
  if (state) state.textContent = text;
}

function setMicState(recording) {
  const btn = document.getElementById('micBtn');
  const mic = document.getElementById('micIcon');
  const stop = document.getElementById('stopIcon');
  btn.classList.toggle('recording', recording);
  btn.setAttribute('aria-label', recording ? 'stop recording' : 'start recording');
  btn.disabled = isBusy && !recording;
  mic.style.display = recording ? 'none' : 'block';
  stop.style.display = recording ? 'block' : 'none';
}

function setTranscript(user, riko) {
  const box = document.getElementById('transcriptBox');
  if (!user && !riko) {
    box.innerHTML = '<div class="transcript-empty">say something...</div>';
    return;
  }
  let html = '';
  if (user) html += `<div class="transcript-user">${escHtml(user)}</div>`;
  if (riko) html += `<div class="transcript-riko">${escHtml(riko)}</div>`;
  box.innerHTML = html;
  box.scrollTop = box.scrollHeight;
}

function escHtml(str) {
  return str
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#039;');
}

function resetToIdle(delay = 0) {
  const apply = () => {
    setOrb('idle');
    setLabel('tap to speak');
    setConnectionState('ready');
    isBusy = false;
    setMicState(false);
  };
  if (delay) {
    window.setTimeout(apply, delay);
  } else {
    apply();
  }
}

function flashSetupError(message) {
  const meta = document.getElementById('voiceMeta');
  const input = document.getElementById('apiKeyInput');
  meta.textContent = message;
  meta.style.color = 'rgba(255, 120, 144, 0.9)';
  input.focus();
  window.setTimeout(() => {
    meta.style.color = '';
    updateVoiceMeta();
  }, 1600);
}

window.addEventListener('keydown', event => {
  if (event.code !== 'Space' || !document.getElementById('voiceScreen').classList.contains('active')) return;
  const target = event.target;
  const isTyping = target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
  if (isTyping) return;
  event.preventDefault();
  toggleMic();
});
