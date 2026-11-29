

let audioCtx, dest, masterBus, micRawNode, micGain, musicGain, jingleGain, guestGain, mediaRecorder, ws, chatWs, activeElAudio = null;
let micAnalyser, masterAnalyser, vuAnimId;
let currentMode = null, isTalking = false, playlist = [], idx = -1, browserVoices = [];
const player = document.getElementById('musicPlayer'), listBox = document.getElementById('playlistBox');
const j1 = new Audio(), j2 = new Audio();
const status = document.getElementById('status'), recStatus = document.getElementById('recStatus');
const btnOnAir = document.getElementById('btnOnAir'), btnRecOnly = document.getElementById('btnRecOnly');

['host', 'port', 'mount', 'username', 'password', 'vdoUrl', 'elApiKey'].forEach(k => {
  const v = localStorage.getItem('radio_' + k);
  if (v) document.getElementById(k).value = v;
});
const savedVdo = localStorage.getItem('radio_vdoUrl');
if (savedVdo) document.getElementById('vdoFrame').src = savedVdo;

async function updateVoiceOptions() {
  const engine = document.getElementById('aiEngine').value;
  const sel = document.getElementById('aiVoice');
  const keyInput = document.getElementById('elApiKey');
  if (engine === 'elevenlabs') {
    keyInput.style.visibility = 'visible';
    const apiKey = keyInput.value.trim();
    sel.innerHTML = `<option value="pNInz6obpgDQGcFmaJgB">Adam (Predefinita)</option>`;
    if (apiKey) {
      try {
        const res = await fetch('/api/voices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey })
        });
        if (res.ok) {
          const data = await res.json();
          sel.innerHTML = '';
          data.voices.forEach(v => {
            const opt = document.createElement('option');
            opt.value = v.voice_id;
            opt.textContent = `${v.name} (${v.labels?.accent || v.category || 'Studio'})`;
            sel.appendChild(opt);
          });
        }
      } catch (e) {}
    }
  } else {
    keyInput.style.visibility = 'hidden';
    browserVoices = speechSynthesis.getVoices().filter(v => v.lang.startsWith('it'));
    if (!browserVoices.length) browserVoices = speechSynthesis.getVoices();
    sel.innerHTML = '';
    browserVoices.forEach((v, i) => {
      const opt = document.createElement('option');
      opt.value = i; opt.textContent = v.name; sel.appendChild(opt);
    });
  }
}
document.getElementById('elApiKey').onchange = updateVoiceOptions;
document.getElementById('aiEngine').onchange = updateVoiceOptions;
speechSynthesis.onvoiceschanged = updateVoiceOptions;
// updateVoiceOptions();

function applyVoiceFx(effectType) {
  if (!micRawNode || !micGain || !audioCtx) return;
  micRawNode.disconnect();

  if (effectType === 'none') {
    micRawNode.connect(micGain);
  } else if (effectType === 'radio') {
    const bassBoost = audioCtx.createBiquadFilter();
    bassBoost.type = 'lowshelf'; bassBoost.frequency.value = 180; bassBoost.gain.value = 7;
    const presence = audioCtx.createBiquadFilter();
    presence.type = 'peaking'; presence.frequency.value = 3200; presence.gain.value = 3;
    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -24; compressor.knee.value = 20; compressor.ratio.value = 8;
    compressor.attack.value = 0.005; compressor.release.value = 0.15;

    micRawNode.connect(bassBoost);
    bassBoost.connect(presence);
    presence.connect(compressor);
    compressor.connect(micGain);
  } else if (effectType === 'megaphone') {
    const bandpass = audioCtx.createBiquadFilter();
    bandpass.type = 'bandpass'; bandpass.frequency.value = 1600; bandpass.Q.value = 1.8;
    const boost = audioCtx.createGain();
    boost.gain.value = 1.8;

    micRawNode.connect(bandpass);
    bandpass.connect(boost);
    boost.connect(micGain);
  } else if (effectType === 'echo') {
    const delay = audioCtx.createDelay(); delay.delayTime.value = 0.28;
    const feedback = audioCtx.createGain(); feedback.gain.value = 0.35;
    const wetGain = audioCtx.createGain(); wetGain.gain.value = 0.45;

    micRawNode.connect(micGain);
    micRawNode.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wetGain);
    wetGain.connect(micGain);
  }
}
document.getElementById('voiceFx').onchange = (e) => applyVoiceFx(e.target.value);

function startVuMeters() {
  if (vuAnimId) cancelAnimationFrame(vuAnimId);
  const micData = new Uint8Array(micAnalyser.frequencyBinCount);
  const masterData = new Uint8Array(masterAnalyser.frequencyBinCount);
  const vuMicEl = document.getElementById('vuMic');
  const vuMasterEl = document.getElementById('vuMaster');

  function update() {
    micAnalyser.getByteTimeDomainData(micData);
    let micMax = 0;
    for (let i = 0; i < micData.length; i++) {
      const v = Math.abs(micData[i] - 128) / 128;
      if (v > micMax) micMax = v;
    }
    vuMicEl.style.width = Math.min(100, Math.round(micMax * 180)) + '%';

    masterAnalyser.getByteTimeDomainData(masterData);
    let masterMax = 0;
    for (let i = 0; i < masterData.length; i++) {
      const v = Math.abs(masterData[i] - 128) / 128;
      if (v > masterMax) masterMax = v;
    }
    vuMasterEl.style.width = Math.min(100, Math.round(masterMax * 150)) + '%';
    vuAnimId = requestAnimationFrame(update);
  }
  update();
}

async function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    dest = audioCtx.createMediaStreamDestination();
    
    masterBus = audioCtx.createGain();
    masterAnalyser = audioCtx.createAnalyser();
    masterAnalyser.fftSize = 256;
    masterBus.connect(masterAnalyser);
    masterBus.connect(dest);

    micGain = audioCtx.createGain(); 
    micGain.gain.value = 0; 
    micAnalyser = audioCtx.createAnalyser();
    micAnalyser.fftSize = 256;
    micGain.connect(micAnalyser);
    micGain.connect(masterBus);

    try {
      const ms = await navigator.mediaDevices.getUserMedia({ audio: true });
      micRawNode = audioCtx.createMediaStreamSource(ms);
      applyVoiceFx(document.getElementById('voiceFx').value);
    } catch (e) {
      alert("ERRORE MICROFONO: " + e.name + " - " + e.message);
    }


    musicGain = audioCtx.createGain(); 
    musicGain.gain.value = parseFloat(document.getElementById('musicVol').value);
    const mSrc = audioCtx.createMediaElementSource(player);
    mSrc.connect(musicGain); 
    musicGain.connect(masterBus); 
    musicGain.connect(audioCtx.destination);

    jingleGain = audioCtx.createGain();
    [j1, j2].forEach(j => audioCtx.createMediaElementSource(j).connect(jingleGain));
    jingleGain.connect(masterBus); 
    jingleGain.connect(audioCtx.destination);

    guestGain = audioCtx.createGain(); 
    guestGain.gain.value = parseFloat(document.getElementById('guestVol').value);
    guestGain.connect(masterBus);

    startVuMeters();
  }
  if (audioCtx.state === 'suspended') await audioCtx.resume();
}

document.getElementById('btnCaptureGuest').onclick = async () => {
  await initAudio();
  try {
    const tabStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    if (tabStream.getAudioTracks().length > 0) {
      audioCtx.createMediaStreamSource(tabStream).connect(guestGain);
      const btn = document.getElementById('btnCaptureGuest');
      btn.style.background = '#2a9d8f'; btn.textContent = '✅ AUDIO OSPITE COLLEGATO IN DIRETTA';
    } else { alert('Spunta "Condividi audio della scheda"!'); }
  } catch (e) {}
};



function duckMusic(abbassa) {
  if (!musicGain || isTalking) return;
  const mVol = parseFloat(document.getElementById('musicVol').value);
  musicGain.gain.cancelScheduledValues(audioCtx.currentTime);
  musicGain.gain.setTargetAtTime(abbassa ? mVol * 0.20 : mVol, audioCtx.currentTime, 0.1);
}

document.getElementById('btnSpeakAi').onclick = async () => {
  const text = document.getElementById('aiText').value.trim();
  if (!text) return;
  await initAudio();
  const engine = document.getElementById('aiEngine').value;

  if (engine === 'elevenlabs') {
    const apiKey = document.getElementById('elApiKey').value.trim();
    if (!apiKey) { status.textContent = 'Inserisci API Key ElevenLabs!'; status.style.color = '#e63946'; return; }
    localStorage.setItem('radio_elApiKey', apiKey);
    const voiceId = document.getElementById('aiVoice').value;
    const btn = document.getElementById('btnSpeakAi');
    btn.textContent = '⏳ Generazione...';
    status.textContent = 'Generazione voce ElevenLabs...'; status.style.color = '#f4a261';

    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: apiKey, voiceId: voiceId, text: text })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      if (activeElAudio) { activeElAudio.pause(); }
      activeElAudio = new Audio(url);
      const srcNode = audioCtx.createMediaElementSource(activeElAudio);
      srcNode.connect(masterBus);
      srcNode.connect(audioCtx.destination);

      activeElAudio.onplay = () => {
        duckMusic(true);
        status.textContent = '🗣️ Speaker IA in onda!'; status.style.color = '#2a9d8f';
      };
      activeElAudio.onended = () => {
        duckMusic(false);
        status.textContent = 'Stato: Pronto'; status.style.color = '#aaa';
      };
      await activeElAudio.play();
    } catch (err) {
      duckMusic(false);
      status.textContent = 'Errore: ' + err.message; status.style.color = '#e63946';
    }
    btn.textContent = '🗣️ LEGGI IN ONDA';
  } else {
    speechSynthesis.cancel();
    duckMusic(true);
    const utter = new SpeechSynthesisUtterance(text);
    const vIdx = document.getElementById('aiVoice').value;
    if (browserVoices[vIdx]) utter.voice = browserVoices[vIdx];
    utter.onend = () => duckMusic(false);
    utter.onerror = () => duckMusic(false);
    speechSynthesis.speak(utter);
    speechSynthesis.resume();
  }
};

document.getElementById('btnStopAi').onclick = () => {
  if (activeElAudio) { activeElAudio.pause(); activeElAudio.currentTime = 0; }
  speechSynthesis.cancel();
  duckMusic(false);
};

document.getElementById('btnLoadVdo').onclick = () => {
  const url = document.getElementById('vdoUrl').value.trim();
  if (url) { localStorage.setItem('radio_vdoUrl', url); document.getElementById('vdoFrame').src = url; }
};
document.getElementById('guestVol').oninput = (e) => { if (guestGain) guestGain.gain.value = e.target.value; };

function renderList() {
  listBox.innerHTML = '';
  playlist.forEach((f, i) => {
    const li = document.createElement('li');
    li.textContent = `${i + 1}. ${f.name}`;
    if (i === idx) li.classList.add('playing');
    li.onclick = () => playTrack(i);
    listBox.appendChild(li);
  });
}

async function playTrack(i) {
  if (i < 0 || i >= playlist.length) return;
  await initAudio();
  if (audioCtx.state === 'suspended') await audioCtx.resume();
  idx = i;
  player.src = URL.createObjectURL(playlist[i]);
  player.play().catch(err => alert("Errore riproduzione: " + err.message));
  renderList();
}

player.onended = () => { if (playlist.length) playTrack((idx + 1) % playlist.length); };

document.getElementById('musicFiles').onchange = (e) => {
  const files = Array.from(e.target.files);
  if (files.length) { playlist = playlist.concat(files); renderList(); if (idx === -1) playTrack(0); }
};
document.getElementById('btnNext').onclick = () => { if (playlist.length) playTrack((idx + 1) % playlist.length); };
document.getElementById('btnPrev').onclick = () => { if (playlist.length) playTrack((idx - 1 + playlist.length) % playlist.length); };



document.getElementById('j1File').onchange = (e) => { const f = e.target.files.item(0); if (f) j1.src = URL.createObjectURL(f); };
document.getElementById('j2File').onchange = (e) => { const f = e.target.files.item(0); if (f) j2.src = URL.createObjectURL(f); };
document.getElementById('playJ1').onclick = async () => { if (j1.src) { await initAudio(); j1.currentTime = 0; j1.play(); } };
document.getElementById('playJ2').onclick = async () => { if (j2.src) { await initAudio(); j2.currentTime = 0; j2.play(); } };
document.getElementById('stopJ1').onclick = () => { j1.pause(); j1.currentTime = 0; };
document.getElementById('stopJ2').onclick = () => { j2.pause(); j2.currentTime = 0; };

document.getElementById('micVol').oninput = (e) => { if (micGain && isTalking) micGain.gain.value = e.target.value; };
document.getElementById('musicVol').oninput = (e) => { if (musicGain && !isTalking) musicGain.gain.value = e.target.value; };

document.getElementById('btnTalk').onclick = async () => {
  await initAudio(); isTalking = !isTalking;
  const btn = document.getElementById('btnTalk');
  const mVol = parseFloat(document.getElementById('musicVol').value), micV = parseFloat(document.getElementById('micVol').value);
  btn.classList.toggle('active', isTalking);
  btn.textContent = isTalking ? "🎙️ MICROFONO IN ONDA (Clicca per chiudere)" : "🎙️ ATTIVA MICROFONO (Abbassa Musica)";
  micGain.gain.setTargetAtTime(isTalking ? micV : 0, audioCtx.currentTime, 0.05);
  musicGain.gain.setTargetAtTime(isTalking ? mVol * 0.25 : mVol, audioCtx.currentTime, 0.15);
};

async function startSession(mode) {
  const cfg = {
    host: document.getElementById('host').value.trim(), port: document.getElementById('port').value.trim(),
    mount: document.getElementById('mount').value.trim(), username: document.getElementById('username').value.trim(),
    password: document.getElementById('password').value.trim()
  };
  if (mode === 'live' && (!cfg.host || !cfg.port || !cfg.password)) { status.textContent = "Compila Host, Porta e Password!"; return; }
  Object.entries(cfg).forEach(([k, v]) => localStorage.setItem('radio_' + k, v));
  const vdoVal = document.getElementById('vdoUrl').value.trim();
  if (vdoVal) localStorage.setItem('radio_vdoUrl', vdoVal);

  await initAudio();
  ws = new WebSocket(`ws://${location.host}`);
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'start', mode: mode, config: cfg }));
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    mediaRecorder = new MediaRecorder(dest.stream, { mimeType: mime });
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0 && ws.readyState === 1) ws.send(e.data); };
    mediaRecorder.start(250);
    currentMode = mode;
    if (mode === 'live') {
      btnOnAir.classList.add('live'); btnOnAir.textContent = "⏹️ TERMINA DIRETTA"; btnRecOnly.disabled = true;
      status.textContent = "Stato: 🔴 IN ONDA SU SERVER!"; status.style.color = "#2a9d8f";
    } else {
      btnRecOnly.classList.add('recording'); btnRecOnly.textContent = "⏹️ FERMA REGISTRAZIONE"; btnOnAir.disabled = true;
      status.textContent = "Stato: ⏺️ REGISTRAZIONE PUNTATA IN CORSO"; status.style.color = "#f59e0b";
    }
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'started') recStatus.textContent = `💾 Salvataggio in: E:\\WebRadio\\registrazioni\\${msg.recFile}`;
    if (msg.type === 'error') { status.textContent = "Errore: " + msg.message; status.style.color = "#e63946"; }
  };
}

function stopSession() {
  if (mediaRecorder) mediaRecorder.stop();
  if (ws) { ws.send(JSON.stringify({ type: 'stop' })); ws.close(); }
  currentMode = null;
  btnOnAir.classList.remove('live'); btnOnAir.textContent = "🔴 VAI IN ONDA (Live + Registra)"; btnOnAir.disabled = false;
  btnRecOnly.classList.remove('recording'); btnRecOnly.textContent = "⏺️ REGISTRA PUNTATA (Offline)"; btnRecOnly.disabled = false;
  status.textContent = "Stato: Offline"; status.style.color = "#aaa";
  recStatus.textContent = "✅ File MP3 salvato nella cartella 'registrazioni'!";
}

btnOnAir.onclick = () => { if (!currentMode) startSession('live'); else if (currentMode === 'live') stopSession(); };
btnRecOnly.onclick = () => { if (!currentMode) startSession('record-only'); else if (currentMode === 'record-only') stopSession(); };

// --- CHAT LIVE REGIA <-> APP ---
function connectRegiaChat() {
  chatWs = new WebSocket(`ws://${location.host}`);
  chatWs.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.type === 'chat') {
        const box = document.getElementById('regiaChatBox');
        const div = document.createElement('div');
        div.className = 'chat-line' + (data.isStudio ? ' studio' : '');
        div.innerHTML = `<strong>${data.author}:</strong> ${data.text}`;
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
      }
    } catch (err) {}
  };
  chatWs.onclose = () => setTimeout(connectRegiaChat, 3000);
}
connectRegiaChat();

document.getElementById('btnRegiaSendChat').onclick = () => {
  const input = document.getElementById('regiaChatInput');
  const text = input.value.trim();
  if (!text || !chatWs || chatWs.readyState !== 1) return;
  chatWs.send(JSON.stringify({ type: 'chat', author: '🎙️ Studio Cre-Attivi', text, isStudio: true }));
  input.value = '';
};

// --- EDITOR PALINSESTO REGIA ---
let fullSchedule = {};
async function loadRegiaSchedule() {
  try {
    const res = await fetch('/api/palinsesto');
    fullSchedule = await res.json();
    renderRegiaSchedule();
  } catch (e) {}
}

function renderRegiaSchedule() {
  const day = document.getElementById('schedDay').value;
  const ul = document.getElementById('regiaScheduleList');
  const items = fullSchedule[day] || [];
  ul.innerHTML = '';
  if (!items.length) {
    ul.innerHTML = '<li style="color:#777;">Nessun programma in questo giorno.</li>';
    return;
  }
  items.forEach((item, index) => {
    const li = document.createElement('li');
    li.innerHTML = `<span><strong>${item.inizio}-${item.fine}</strong> | ${item.programma} (${item.speaker})</span>
                    <button style="background:#e63946; color:#fff; padding:3px 7px; font-size:11px;" onclick="deleteSchedItem('${day}', ${index})">✖</button>`;
    ul.appendChild(li);
  });
}

document.getElementById('schedDay').onchange = renderRegiaSchedule;

document.getElementById('btnAddSched').onclick = async () => {
  const day = document.getElementById('schedDay').value;
  const inizio = document.getElementById('schedStart').value.trim();
  const fine = document.getElementById('schedEnd').value.trim();
  const programma = document.getElementById('schedTitle').value.trim();
  const speaker = document.getElementById('schedSpeaker').value.trim() || 'Redazione';

  if (!inizio || !fine || !programma) { alert('Compila Orario Inizio, Fine e Nome Programma!'); return; }
  if (!fullSchedule[day]) fullSchedule[day] = [];
  fullSchedule[day].push({ inizio, fine, programma, speaker });
  fullSchedule[day].sort((a, b) => a.inizio.localeCompare(b.inizio));

  await fetch('/api/palinsesto', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fullSchedule)
  });

  document.getElementById('schedTitle').value = '';
  renderRegiaSchedule();
};

window.deleteSchedItem = async (day, index) => {
  fullSchedule[day].splice(index, 1);
  await fetch('/api/palinsesto', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fullSchedule)
  });
  renderRegiaSchedule();
};

loadRegiaSchedule();

async function loadMicDevices() {
  try {
    await navigator.mediaDevices.getUserMedia({ audio: true });
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter(d => d.kind === 'audioinput');
    const sel = document.getElementById('micSelect');
    sel.innerHTML = '';
    mics.forEach((m, i) => {
      const opt = document.createElement('option');
      opt.value = m.deviceId;
      opt.textContent = m.label || `Microfono ${i + 1}`;
      sel.appendChild(opt);
    });
    sel.onchange = async () => {
      if (!audioCtx) await initAudio();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: sel.value ? { exact: sel.value } : undefined }
      });
      if (micRawNode) micRawNode.disconnect();
      micRawNode = audioCtx.createMediaStreamSource(stream);
      applyVoiceFx(document.getElementById('voiceFx').value);
    };
  } catch (e) { console.error(e); }
}
loadMicDevices();

document.getElementById('btnOpenRec').onclick = () => fetch('/api/open-recordings', { method: 'POST' });


document.getElementById('status').textContent = "✅ REGIA CARICATA E PRONTA!";
