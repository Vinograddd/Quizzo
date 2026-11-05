const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const os = require('os');
const QRCode = require('qrcode');

const app = express();
const srv = http.createServer(app);
const io = new Server(srv, { maxHttpBufferSize: 2e7 });
app.use(express.static('public'));

app.get('/qr', async (req, res) => {
  try {
    const svg = await QRCode.toString(String(req.query.t || '').slice(0, 300), { type: 'svg', margin: 1, color: { dark: '#0e1250', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  } catch { res.sendStatus(400); }
});

app.get('/info', (req, res) => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
  res.json({ ips, port: srv.address().port });
});

const games = {};
const newPin = () => { let p; do p = String(Math.floor(100000 + Math.random() * 900000)); while (games[p]); return p; };
const plist = g => Object.values(g.players).map(p => ({ name: p.name, av: p.av }));
const board = g => Object.values(g.players).sort((a, b) => b.score - a.score).map(p => ({ name: p.name, score: p.score, av: p.av }));

function endQuestion(g) {
  if (g.state !== 'question') return;
  clearTimeout(g.timer);
  g.state = 'results';
  const q = g.quiz.questions[g.i];
  const counts = q.options.map(() => 0);
  const b = board(g);
  for (const [id, p] of Object.entries(g.players)) {
    if (p.answer !== null) counts[p.answer]++; else p.streak = 0;
    io.to(id).emit('result', {
      answered: p.answer !== null, correct: p.answer === q.correct,
      gained: p.gained, streak: p.streak, score: p.score, rank: b.findIndex(x => x.name === p.name) + 1
    });
  }
  const last = g.i === g.quiz.questions.length - 1;
  io.to(g.host).emit('results', { correct: q.correct, counts, board: b.slice(0, 5), last });
  if (last) g.auto = setTimeout(() => next(g), 6000);
}

function next(g) {
  clearTimeout(g.auto);
  g.i++;
  if (g.i >= g.quiz.questions.length) {
    g.state = 'end';
    io.to(g.pin).emit('end', board(g));
    setTimeout(() => delete games[g.pin], 10 * 60 * 1000);
    return;
  }
  const q = g.quiz.questions[g.i];
  for (const p of Object.values(g.players)) { p.answer = null; p.gained = 0; }
  g.state = 'question';
  g.start = Date.now();
  io.to(g.pin).emit('question', { i: g.i, total: g.quiz.questions.length, text: q.text, image: q.image, options: q.options, time: q.time, players: Object.keys(g.players).length });
  g.timer = setTimeout(() => endQuestion(g), q.time * 1000 + 300);
}

io.on('connection', s => {
  s.data = {};
  s.on('host:create', (quiz, cb) => {
    const raw = Array.isArray(quiz && quiz.questions) ? quiz.questions.slice(0, 100) : [];
    const questions = raw.map(q => ({
      text: String(q.text || '').slice(0, 200),
      options: (Array.isArray(q.options) ? q.options : []).slice(0, 4).map(o => String(o).slice(0, 100)),
      correct: Number(q.correct),
      time: Math.min(120, Math.max(5, Number(q.time) || 20)),
      image: typeof q.image === 'string' && q.image.startsWith('data:image/jpeg;base64,') && q.image.length < 600000 ? q.image : ''
    })).filter(q => q.text && q.options.length >= 2 && q.correct >= 0 && q.correct < q.options.length);
    if (!questions.length) return cb({ error: 'Das Quiz hat keine gültigen Fragen.' });
    const pin = newPin();
    games[pin] = { pin, host: s.id, quiz: { questions }, players: {}, i: -1, state: 'lobby' };
    s.join(pin); s.data = { pin };
    cb({ pin });
  });

  s.on('player:join', (d, cb) => {
    const g = games[d && d.pin];
    const name = String((d && d.name) || '').trim().slice(0, 20);
    if (!g) return cb({ error: 'Diese PIN gibt es nicht.' });
    if (g.state !== 'lobby') return cb({ error: 'Das Spiel läuft bereits.' });
    if (!name) return cb({ error: 'Bitte gib einen Namen ein.' });
    if (Object.values(g.players).some(p => p.name.toLowerCase() === name.toLowerCase())) return cb({ error: 'Dieser Name ist schon vergeben.' });
    g.players[s.id] = { name, score: 0, answer: null, gained: 0, streak: 0, av: Math.max(0, Math.min(19, parseInt(d.av) || 0)) };
    s.join(g.pin); s.data = { pin: g.pin };
    cb({ ok: true });
    io.to(g.host).emit('players', plist(g));
  });

  s.on('host:next', () => {
    const g = games[s.data.pin];
    if (!g || g.host !== s.id || g.state === 'question' || g.state === 'end') return;
    next(g);
  });

  s.on('host:skip', () => {
    const g = games[s.data.pin];
    if (g && g.host === s.id) endQuestion(g);
  });

  s.on('host:kick', name => {
    const g = games[s.data.pin];
    if (!g || g.host !== s.id || g.state !== 'lobby') return;
    const id = Object.keys(g.players).find(i => g.players[i].name === name);
    if (!id) return;
    delete g.players[id];
    io.to(id).emit('kicked');
    const t = io.sockets.sockets.get(id);
    if (t) { t.leave(g.pin); t.data = {}; }
    io.to(g.host).emit('players', plist(g));
  });

  s.on('answer', j => {
    const g = games[s.data.pin];
    const p = g && g.players[s.id];
    if (!p || g.state !== 'question' || p.answer !== null) return;
    const q = g.quiz.questions[g.i];
    if (!Number.isInteger(j) || j < 0 || j >= q.options.length) return;
    p.answer = j;
    if (j === q.correct) {
      const used = (Date.now() - g.start) / (q.time * 1000);
      p.streak++;
      p.gained = Math.max(500, Math.min(1000, Math.round(1000 * (1 - used / 2)))) + Math.min(500, (p.streak - 1) * 100);
      p.score += p.gained;
    } else p.streak = 0;
    const all = Object.values(g.players);
    io.to(g.pin).emit('answered', { n: all.filter(x => x.answer !== null).length, total: all.length });
    if (all.every(x => x.answer !== null)) endQuestion(g);
  });

  s.on('disconnect', () => {
    const g = games[s.data.pin];
    if (!g) return;
    if (g.host === s.id) { io.to(g.pin).emit('ended'); clearTimeout(g.timer); delete games[g.pin]; }
    else if (g.state === 'lobby') {
      delete g.players[s.id];
      io.to(g.host).emit('players', plist(g));
    }
  });
});

srv.listen(process.env.PORT || 3000, () => console.log('Quizzo läuft'));
