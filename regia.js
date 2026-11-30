let audioCtx, destNode, masterGain, micGain, musicGain, guestGain;
let micRawNode, micEffectOut, micAnalyser, musicAnalyser, masterAnalyser;
let mediaRecorder, ws, broadcastMode = null;
let micActive = false, playlistFiles = [], currentTrack = 0;

const musicPlayer = document.getElementById('musicPlayer');
const statusEl = document.getElementById('status');

async function initAudio() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    return;
  }
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  destNode = audioCtx.createMediaStreamDestination();
  masterGain = audioCtx.createGain();
  masterGain.connect(destNode);

  micAnalyser = audioCtx.createAnalyser();
  musicAnalyser = audioCtx.createAnalyser();
  masterAnalyser = audioCtx.createAnalyser();
  masterGain.connect(masterAnalyser);

  const musicSrc = audioCtx.createMediaElementSource(musicPlayer);
  musicGain = audioCtx.createGain();
  musicGain.gain.value = parseFloat(document.getElementById('musicVol').value);
  musicSrc.connect(musicGain);
  musicGain.connect(musicAnalyser);
  musicGain.connect(masterGain);
  musicGain.connect(audioCtx.destination);

  micGain = audioCtx.createGain();
  micGain.gain.value = 0;
  micGain.connect(micAnalyser);
  micGain.connect(masterGain);
  micGain.connect(audioCtx.destination);


  await setupMicrophone(document.getElementById('micSelect').value);
  requestAnimationFrame(updateMeters);
}

async function setupMicrophone(deviceId) {
  try {
    const constraints = { audio: deviceId ? { deviceId: { ideal: deviceId } } : true };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    if (micRawNode) micRawNode.disconnect();
    micRawNode = audioCtx.createMediaStreamSource(stream);
    applyVoiceFx(document.getElementById('voiceFx').value);
  } catch (e) {
    statusEl.textContent = 'Avviso Mic (solo musica attiva): ' + e.message;
  }
}

function applyVoiceFx(type) {
  if (!audioCtx || !micRawNode) return;
  if (micEffectOut) micEffectOut.disconnect();

  if (type === 'radio') {
    const hp = audioCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 120;
    const boost = audioCtx.createBiquadFilter(); boost.type = 'peaking'; boost.frequency.value = 3200; boost.gain.value = 6;
    const comp = audioCtx.createDynamicsCompressor();
    micRawNode.connect(hp); hp.connect(boost); boost.connect(comp); comp.connect(micGain);
    micEffectOut = comp;
  } else if (type === 'deep') {
    const low = audioCtx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 220; low.gain.value = 10;
    micRawNode.connect(low); low.connect(micGain);
    micEffectOut = low;
  } else if (type === 'robot') {
    const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 3;
    micRawNode.connect(bp); bp.connect(micGain);
    micEffectOut = bp;
  } else {
    micRawNode.connect(micGain);
    micEffectOut = micRawNode;
  }
}

async function loadMicDevices() {
  try {
    await navigator.mediaDevices.getUserMedia({ audio: true });
    const devices = await navigator.mediaDevices.enumerateDevices();
    const sel = document.getElementById('micSelect');
    sel.innerHTML = '';
    devices.filter(d => d.kind === 'audioinput').forEach((d, idx) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Microfono ${idx + 1}`;
      sel.appendChild(opt);
    });
  } catch (e) {}
}
loadMicDevices();

document.getElementById('micSelect').onchange = async (e) => {
  if (!audioCtx) await initAudio();
  else await setupMicrophone(e.target.value);
};
document.getElementById('voiceFx').onchange = (e) => applyVoiceFx(e.target.value);
document.getElementById('micVol').oninput = (e) => { if (micActive && micGain) micGain.gain.value = parseFloat(e.target.value); };

document.getElementById('btnTalk').onclick = async () => {
  await initAudio();
  micActive = !micActive;
  const btn = document.getElementById('btnTalk');
  const baseMusic = parseFloat(document.getElementById('musicVol').value);
  const duck = parseFloat(document.getElementById('duckLevel').value);
  if (micActive) {
    micGain.gain.value = parseFloat(document.getElementById('micVol').value);
    musicGain.gain.setTargetAtTime(baseMusic * duck, audioCtx.currentTime, 0.15);
    btn.textContent = '[ON AIR] MICROFONO ATTIVO';
    btn.className = 'btn-red';
  } else {
    micGain.gain.value = 0;
    musicGain.gain.setTargetAtTime(baseMusic, audioCtx.currentTime, 0.25);
    btn.textContent = 'ATTIVA MICROFONO (TALK)';
    btn.className = 'btn-gray';
  }
};

function getLevel(analyser) {
  if (!analyser) return 0;
  const arr = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(arr);
  return Math.min(100, Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 1.6));
}
function updateMeters() {
  document.getElementById('vuMic').style.width = getLevel(micAnalyser) + '%';
  if(document.getElementById('vuMusic')) document.getElementById('vuMusic').style.width = getLevel(musicAnalyser) + '%';
  document.getElementById('vuMaster').style.width = getLevel(masterAnalyser) + '%';
  requestAnimationFrame(updateMeters);
}
async function startBroadcast(mode) {
  await initAudio();
  ws.send(JSON.stringify({
    type: 'start',
    mode,
    config: {
      host: document.getElementById('host').value.trim(),
      port: document.getElementById('port').value.trim(),
      mount: document.getElementById('mount').value.trim(),
      username: document.getElementById('username').value.trim(),
      password: document.getElementById('password').value
    }
  }));

  mediaRecorder = new MediaRecorder(destNode.stream, { mimeType: 'audio/webm;codecs=opus' });
  mediaRecorder.ondataavailable = e => { if (e.data.size > 0 && ws && ws.readyState === 1) ws.send(e.data); };
  mediaRecorder.start(100);
  broadcastMode = mode;
}

function stopBroadcast() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'stop' }));
  broadcastMode = null;
  document.getElementById('btnOnAir').textContent = 'VAI IN ONDA (Live + Reg.)';
  document.getElementById('btnRecOnly').textContent = 'Registra (Offline)';
}

document.getElementById('btnOnAir').onclick = () => {
  if (broadcastMode === 'live') stopBroadcast();
  else if (!broadcastMode) {
    startBroadcast('live');
    document.getElementById('btnOnAir').textContent = '[STOP] TERMINA DIRETTA';
  }
};

document.getElementById('btnRecOnly').onclick = () => {
  if (broadcastMode === 'record') stopBroadcast();
  else if (!broadcastMode) {
    startBroadcast('record');
    document.getElementById('btnRecOnly').textContent = '[STOP] FERMA REGISTRAZIONE';
  }
};

document.getElementById('btnOpenRec').onclick = () => fetch('/api/open-recordings', { method: 'POST' });

document.getElementById('musicFiles').onchange = (e) => {
  playlistFiles = Array.from(e.target.files);
  const ul = document.getElementById('playlist');
  ul.innerHTML = '';
  playlistFiles.forEach((f, i) => {
    const li = document.createElement('li');
    li.textContent = `${i + 1}. ${f.name}`;
    li.onclick = () => playTrack(i);
    ul.appendChild(li);
  });
  if (playlistFiles.length) playTrack(0);
};

async function playTrack(idx) {
  if (!playlistFiles[idx]) return;
  await initAudio();
  currentTrack = idx;
  musicPlayer.src = URL.createObjectURL(playlistFiles[idx]);
  musicPlayer.play();
  document.querySelectorAll('#playlist li').forEach((el, i) => el.classList.toggle('active', i === idx));
}

document.getElementById('btnPrev').onclick = () => playTrack((currentTrack - 1 + playlistFiles.length) % playlistFiles.length);
document.getElementById('btnNext').onclick = () => playTrack((currentTrack + 1) % playlistFiles.length);
musicPlayer.onended = () => { if (document.getElementById('autoNext').checked) playTrack((currentTrack + 1) % playlistFiles.length); };
document.getElementById('musicVol').oninput = (e) => { if (musicGain && !micActive) musicGain.gain.value = parseFloat(e.target.value); };

function setupJingle(fileId, playId, stopId) {
  const audio = new Audio();
  let connected = false;
  document.getElementById(fileId).onchange = (e) => { if (e.target.files[0]) audio.src = URL.createObjectURL(e.target.files[0]); };
  document.getElementById(playId).onclick = async () => {
    if (!audio.src) return;
    await initAudio();
    if (!connected) {
      const src = audioCtx.createMediaElementSource(audio);
      src.connect(masterGain); src.connect(audioCtx.destination);
      connected = true;
    }
    audio.currentTime = 0; audio.play();
  };
  document.getElementById(stopId).onclick = () => { audio.pause(); audio.currentTime = 0; };
}
setupJingle('j1File', 'playJ1', 'stopJ1');
setupJingle('j2File', 'playJ2', 'stopJ2');

const aiAudio = new Audio();
let aiConnected = false;
document.getElementById('btnSpeakAi').onclick = async () => {
  const text = document.getElementById('aiText').value.trim();
  if (!text) return;
  await initAudio();
  if (document.getElementById('aiEngine').value === 'browser') {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    return;
  }
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voiceId: document.getElementById('aiVoice').value, apiKey: document.getElementById('elApiKey').value.trim() })
  });
  if (!res.ok) return alert('Errore ElevenLabs: verifica API Key');
  aiAudio.src = URL.createObjectURL(await res.blob());
  if (!aiConnected) {
    const src = audioCtx.createMediaElementSource(aiAudio);
    src.connect(masterGain); src.connect(audioCtx.destination);
    aiConnected = true;
  }
  aiAudio.play();
};
document.getElementById('btnStopAi').onclick = () => { aiAudio.pause(); aiAudio.currentTime = 0; window.speechSynthesis.cancel(); };

document.getElementById('btnLoadVdo').onclick = () => { document.getElementById('vdoFrame').src = document.getElementById('vdoUrl').value.trim(); };
document.getElementById('btnCaptureGuest').onclick = async () => {
  await initAudio();
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  const src = audioCtx.createMediaStreamSource(stream);
  guestGain = audioCtx.createGain();
  guestGain.gain.value = parseFloat(document.getElementById('guestVol').value);
  src.connect(guestGain); guestGain.connect(masterGain);
};
document.getElementById('guestVol').oninput = (e) => { if (guestGain) guestGain.gain.value = parseFloat(e.target.value); };

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'started') statusEl.textContent = `Stato: IN ONDA (${msg.mode}) â€¢ File: ${msg.recFile}`;
      if (msg.type === 'stopped') statusEl.textContent = 'Stato: Offline (Registrazione salvata)';
      if (msg.type === 'error') statusEl.textContent = 'Errore: ' + msg.message;
      if (msg.type === 'chat') {
        const box = document.getElementById('regiaChatBox');
        const div = document.createElement('div');
        div.className = 'chat-line' + (msg.isStudio ? ' studio' : '');
        div.innerHTML = `<b>${msg.author}:</b> ${msg.text}`;
        box.appendChild(div); box.scrollTop = box.scrollHeight;
      }
    } catch (err) {}
  };
  ws.onclose = () => setTimeout(connectWS, 3000);
}
connectWS();

document.getElementById('btnRegiaSendChat').onclick = () => {
  const inp = document.getElementById('regiaChatInput');
  const text = inp.value.trim();
  if (!text || !ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'chat', author: 'ðŸŽ™ï¸ Regia Cre-Attivi', text, isStudio: true }));
  inp.value = '';
};

let palData = {};
async function loadSched() {
  const res = await fetch('/api/palinsesto');
  palData = await res.json();
  renderSched();
}
function renderSched() {
  const day = document.getElementById('schedDay').value;
  const list = document.getElementById('regiaScheduleList');
  list.innerHTML = '';
  (palData[day] || []).forEach((item, idx) => {
    const div = document.createElement('div');
    div.className = 'pal-item';
    div.innerHTML = `<span><b>${item.inizio}-${item.fine}</b> ${item.programma} (${item.speaker})</span><button class="btn-red" style="padding:2px 6px;" onclick="delSched('${day}',${idx})">âœ•</button>`;
    list.appendChild(div);
  });
}
window.delSched = async (day, idx) => {
  palData[day].splice(idx, 1);
  await fetch('/api/palinsesto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(palData) });
  renderSched();
};
document.getElementById('schedDay').onchange = renderSched;
document.getElementById('btnAddSched').onclick = async () => {
  const day = document.getElementById('schedDay').value;
  if (!palData[day]) palData[day] = [];
  palData[day].push({
    inizio: document.getElementById('schedStart').value,
    fine: document.getElementById('schedEnd').value,
    programma: document.getElementById('schedTitle').value.trim(),
    speaker: document.getElementById('schedSpeaker').value.trim()
  });
  await fetch('/api/palinsesto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(palData) });
  renderSched();
};
loadSched();







