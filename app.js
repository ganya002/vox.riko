// ── Config ──
const BASE = 'https://gen.pollinations.ai';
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
  try {
    conversationHistory.push({ role: 'user', content: userText });
    setConnectionState('thinking');

    const res = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'openai-fast',
        messages: [
          { role: 'system', content: RIKO_SYSTEM },
          ...conversationHistory
        ],
        max_tokens: 150
      })
    });

    if (!res.ok) throw new Error(`LLM failed: ${res.status}`);
    const data = await res.json();
    const rikoText = data.choices?.[0]?.message?.content?.trim();

    if (!rikoText) throw new Error('empty response');

    conversationHistory.push({ role: 'assistant', content: rikoText });
    setTranscript(userText, rikoText);
    await speakRiko(rikoText);

  } catch (e) {
    console.error('LLM error:', e);
    setLabel('something broke');
    resetToIdle(1200);
  }
}

// ── TTS via Qwen3-TTS Flash ──
async function speakRiko(text) {
  try {
    isBusy = true;
    setMicState(false);
    setOrb('speaking');
    setLabel('speaking...');
    setConnectionState('speaking');

    const res = await fetch(`${BASE}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'qwen-tts',
        input: text,
        voice: selectedVoice
      })
    });

    if (!res.ok) throw new Error(`TTS failed: ${res.status}`);
    const audioBlob = await res.blob();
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
    resetToIdle();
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
