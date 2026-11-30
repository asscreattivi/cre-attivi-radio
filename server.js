const express = require('express');
const http = require('http');
const https = require('https');
const WebSocket = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.json());

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'app.html'));
});

app.use(express.static(__dirname));

app.get('/live-stream', (req, res) => {
  const fetchStream = (targetUrl) => {
    const mod = targetUrl.startsWith('https') ? https : http;
    mod.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': '*/*'
      }
    }, (streamRes) => {
      if (streamRes.statusCode >= 300 && streamRes.statusCode < 400 && streamRes.headers.location) {
        return fetchStream(streamRes.headers.location);
      }
      res.setHeader('Content-Type', streamRes.headers['content-type'] || 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-cache, no-store');
      streamRes.pipe(res);
    }).on('error', (err) => {
      console.error('Errore stream:', err.message);
      res.status(502).end();
    });
  };
  fetchStream('https://icecast.gocast.fm/stream/cre-attivi-on-air');
});


const palinsestoPath = path.join(__dirname, 'palinsesto.json');

// --- API PALINSESTO ---
app.get('/api/palinsesto', (req, res) => {
  try {
    if (!fs.existsSync(palinsestoPath)) {
      fs.writeFileSync(palinsestoPath, JSON.stringify({
        lunedi: [], martedi: [], mercoledi: [], giovedi: [], venerdi: [], sabato: [], domenica: []
      }, null, 2));
    }
    const data = fs.readFileSync(palinsestoPath, 'utf8');
    res.json(JSON.parse(data));
  } catch (err) {
    res.status(500).json({ error: 'Errore lettura palinsesto' });
  }
});

app.post('/api/palinsesto', (req, res) => {
  try {
    fs.writeFileSync(palinsestoPath, JSON.stringify(req.body, null, 2));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Errore salvataggio palinsesto' });
  }
});

// --- FUNZIONE DI SUPPORTO PER RICHIESTE HTTPS (ElevenLabs) ---
function makeHttpsRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    options.family = 4; 
    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('error', (err) => reject(err));
    if (postData) req.write(postData);
    req.end();
  });
}

app.post('/api/voices', async (req, res) => {
  const { apiKey } = req.body;
  if (!apiKey) return res.status(400).json({ error: 'API Key mancante' });
  try {
    const result = await makeHttpsRequest({
      hostname: 'api.elevenlabs.io',
      path: '/v1/voices',
      method: 'GET',
      headers: { 'xi-api-key': apiKey.trim() }
    });
    if (result.status !== 200) return res.status(result.status).send(result.body.toString());
    res.set('Content-Type', 'application/json');
    res.send(result.body);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tts', async (req, res) => {
  const { apiKey, voiceId, text } = req.body;
  if (!apiKey || !text) return res.status(400).json({ error: 'Parametri mancanti' });

  const postData = JSON.stringify({
    text: text,
    model_id: 'eleven_multilingual_v2',
    voice_settings: { stability: 0.5, similarity_boost: 0.75 }
  });

  try {
    const result = await makeHttpsRequest({
      hostname: 'api.elevenlabs.io',
      path: `/v1/text-to-speech/${voiceId || 'pNInz6obpgDQGcFmaJgB'}`,
      method: 'POST',
      headers: {
        'xi-api-key': apiKey.trim(),
        'Content-Type': 'application/json',
        'Accept': 'audio/mpeg',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, postData);

    if (result.status !== 200) return res.status(result.status).send(result.body.toString());
    res.set('Content-Type', 'audio/mpeg');
    res.send(result.body);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- STREAMING AUDIO + REGISTRAZIONE + CHAT LIVE ---
const recDir = path.join(__dirname, 'registrazioni');
if (!fs.existsSync(recDir)) fs.mkdirSync(recDir);

app.post('/api/open-recordings', (req, res) => {
  const files = fs.readdirSync(recDir);
  const target = files.length ? path.join(recDir, files[files.length - 1]) : recDir;
  spawn('explorer.exe', ['/select,', target]);
  res.json({ success: true });
});



wss.on('connection', (ws) => {
  let ffmpeg = null;

  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }

      // Gestione Chat in Diretta (Broadcast a tutti i client connessi)
      if (msg.type === 'chat') {
        const chatPayload = JSON.stringify({
          type: 'chat',
          author: msg.author || 'Ascoltatore',
          text: msg.text || '',
          isStudio: !!msg.isStudio
        });
        wss.clients.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(chatPayload);
          }
        });
        return;
      }

      // Avvio Streaming / Registrazione
      if (msg.type === 'start') {
        const { host, port, mount, username, password } = msg.config;
        const mode = msg.mode;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const recFileName = `puntata_${timestamp}.mp3`;
        const recFilePath = path.join(recDir, recFileName);

        let ffmpegArgs = ['-f', 'webm', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2'];

        if (mode === 'live') {
          const cleanMount = mount.startsWith('/') ? mount : '/' + mount;
          const icecastUrl = `icecast://${encodeURIComponent(username || 'source')}:${encodeURIComponent(password)}@${host}:${port}${cleanMount}`;
          ffmpegArgs.push('-f', 'tee', '-map', '0:a', `[f=mp3:content_type=audio/mpeg]${icecastUrl}|[f=mp3]${recFilePath.replace(/\\/g, '/')}`);
        } else {
          ffmpegArgs.push('-f', 'mp3', recFilePath);
        }

        ffmpeg = spawn('ffmpeg', ffmpegArgs);
        ffmpeg.stdin.on('error', () => {});

        ffmpeg.stderr.on('data', (chunk) => {
          const log = chunk.toString();
          if (log.includes('Connection refused') || log.includes('401') || log.includes('Error')) {
            ws.send(JSON.stringify({ type: 'error', message: 'Errore connessione server radio.' }));
          }
        });

        ffmpeg.on('close', () => { ws.send(JSON.stringify({ type: 'stopped' })); });
        ws.send(JSON.stringify({ type: 'started', mode: mode, recFile: recFileName }));

      } else if (msg.type === 'stop') {
        if (ffmpeg) { ffmpeg.stdin.end(); ffmpeg = null; }
      }
    } else {
      if (ffmpeg && ffmpeg.stdin.writable) ffmpeg.stdin.write(data);
    }
  });

  ws.on('close', () => { if (ffmpeg) { ffmpeg.stdin.end(); ffmpeg = null; } });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('====================================================');
  console.log(`Regia Radio avviata su: http://localhost:${PORT}`);
  console.log(`App Ascoltatori su:     http://localhost:${PORT}/app.html`);
  console.log('====================================================');
});


