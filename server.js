const express = require('express');
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const app = express();
const srv = http.createServer(app);
const io = new Server(srv, { maxHttpBufferSize: 2e7, pingInterval: 10000, pingTimeout: 20000 });

app.use('/fonts', express.static('public/fonts', { maxAge: '30d', immutable: true }));
app.use(express.static('public'));
app.get('/health', (req, res) => res.send('ok'));

app.get('/qr', async (req, res) => {
  try {
    const svg = await QRCode.toString(String(req.query.t || '').slice(0, 300), { type: 'svg', margin: 1, color: { dark: '#120c2e', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  } catch { res.sendStatus(400); }
});

app.get('/info', (req, res) => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
  res.json({ ips, port: srv.address().port });
});

/* ---------- Spielzustand ---------- */
const games = {};
const token = () => crypto.randomBytes(12).toString('hex');
const newPin = () => { let p; do p = String(Math.floor(100000 + Math.random() * 900000)); while (games[p]); return p; };
const players = g => Object.values(g.players);
const active = g => players(g).filter(p => p.connected || p.answer !== null);
const plist = g => players(g).map(p => ({ name: p.name, av: p.av, off: !p.connected }));
const board = g => players(g).sort((a, b) => b.score - a.score).map(p => ({
  name: p.name, score: p.score, av: p.av, correct: p.correct, bestStreak: p.bestStreak
}));
const toHost = (g, ev, d) => { if (g.hostSid) io.to(g.hostSid).emit(ev, d); };
const toPlayer = (p, ev, d) => { if (p.sid) io.to(p.sid).emit(ev, d); };
const touch = g => { g.touched = Date.now(); };

function pendingList(g) {
  return active(g).filter(p => p.answer === null).map(p => ({ name: p.name, av: p.av }));
}

function questionPayload(g, mine) {
  const q = g.quiz.questions[g.i];
  return {
    i: g.i, total: g.quiz.questions.length, text: q.text, image: q.image, options: q.options, time: q.time,
    players: active(g).length, endsAt: g.endsAt, now: Date.now(), mine: mine === undefined ? null : mine
  };
}

function awards(g) {
  const list = players(g);
  const out = [];
  const fast = list.filter(p => p.fastest !== null).sort((a, b) => a.fastest - b.fastest)[0];
  if (fast) out.push({ k: 'fast', name: fast.name, av: fast.av, val: (fast.fastest / 1000).toFixed(1).replace('.', ',') + ' s' });
  const st = list.filter(p => p.bestStreak >= 2).sort((a, b) => b.bestStreak - a.bestStreak)[0];
  if (st) out.push({ k: 'streak', name: st.name, av: st.av, val: st.bestStreak + ' in Folge' });
  const total = g.quiz.questions.length;
  const acc = list.filter(p => p.correct > 0).sort((a, b) => b.correct - a.correct || b.score - a.score)[0];
  if (acc) out.push({ k: 'acc', name: acc.name, av: acc.av, val: acc.correct + ' von ' + total });
  return out;
}

function endQuestion(g) {
  if (g.state !== 'question') return;
  clearTimeout(g.timer);
  g.state = 'results';
  touch(g);
  const q = g.quiz.questions[g.i];
  const counts = q.options.map(() => 0);
  const b = board(g);
  for (const p of players(g)) {
    if (p.answer !== null) counts[p.answer]++; else p.streak = 0;
    p.lastResult = {
      answered: p.answer !== null, correct: p.answer === q.correct,
      gained: p.gained, streak: p.streak, score: p.score, rank: b.findIndex(x => x.name === p.name) + 1
    };
    toPlayer(p, 'result', p.lastResult);
  }
  const last = g.i === g.quiz.questions.length - 1;
  const secs = last ? 6 : (g.autoNext === false ? 0 : 8);
  g.lastResults = { correct: q.correct, counts, board: b.slice(0, 5), last, auto: secs };
  toHost(g, 'results', g.lastResults);
  if (secs) g.auto = setTimeout(function tick() {
    if (g.state !== 'results') return;
    if (!g.hostSid) { g.auto = setTimeout(tick, 3000); return; }
    next(g);
  }, secs * 1000);
}

function next(g) {
  clearTimeout(g.auto);
  g.i++;
  touch(g);
  if (g.i >= g.quiz.questions.length) {
    g.state = 'end';
    g.endedAt = Date.now();
    g.final = { list: board(g), awards: awards(g), questions: g.quiz.questions.length };
    io.to(g.pin).emit('end', g.final);
    return;
  }
  const q = g.quiz.questions[g.i];
  for (const p of players(g)) { p.answer = null; p.gained = 0; p.lastResult = null; }
  g.state = 'question';
  g.start = Date.now();
  g.endsAt = g.start + q.time * 1000;
  g.lastResults = null;
  for (const p of players(g)) toPlayer(p, 'question', questionPayload(g, null));
  toHost(g, 'question', questionPayload(g, null));
  toHost(g, 'pending', pendingList(g));
  g.timer = setTimeout(() => endQuestion(g), q.time * 1000 + 300);
}

function sendState(g, s, role, p) {
  if (g.state === 'lobby') {
    if (role === 'host') s.emit('players', plist(g));
    else s.emit('between');
  } else if (g.state === 'question') {
    s.emit('question', questionPayload(g, p ? p.answer : null));
    const act = active(g);
    s.emit('answered', { n: act.filter(x => x.answer !== null).length, total: act.length });
    if (role === 'host') s.emit('pending', pendingList(g));
  } else if (g.state === 'results') {
    if (role === 'host') s.emit('results', g.lastResults);
    else if (p && p.lastResult) s.emit('result', p.lastResult);
    else s.emit('between');
  } else if (g.state === 'end') {
    s.emit('end', g.final);
  }
}

function cleanText(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }

io.on('connection', s => {
  s.data = {};
  const gameOf = () => games[s.data.pin];
  const hostGame = () => { const g = gameOf(); return g && s.data.role === 'host' && g.hostSid === s.id ? g : null; };

  s.on('host:create', (quiz, cb) => {
    if (typeof cb !== 'function') return;
    if (Object.keys(games).length > 300) return cb({ error: 'Der Server ist gerade voll. Versuche es später noch einmal.' });
    const raw = Array.isArray(quiz && quiz.questions) ? quiz.questions.slice(0, 100) : [];
    const questions = raw.map(q => ({
      text: cleanText(q && q.text, 200),
      options: (Array.isArray(q && q.options) ? q.options : []).slice(0, 4).map(o => cleanText(o, 100)).filter(Boolean),
      correct: Number(q && q.correct),
      time: Math.min(120, Math.max(5, Number(q && q.time) || 20)),
      image: q && typeof q.image === 'string' && q.image.startsWith('data:image/jpeg;base64,') && q.image.length < 600000 ? q.image : ''
    })).filter(q => q.text && q.options.length >= 2 && q.correct >= 0 && q.correct < q.options.length);
    if (!questions.length) return cb({ error: 'Das Quiz hat keine gültigen Fragen.' });
    const pin = newPin(), tk = token();
    games[pin] = { pin, hostToken: tk, hostSid: s.id, quiz: { title: cleanText(quiz.title, 80), questions }, players: {}, i: -1, state: 'lobby', touched: Date.now(), hostAway: null };
    s.join(pin); s.data = { pin, role: 'host' };
    cb({ pin, token: tk });
  });

  s.on('player:join', (d, cb) => {
    if (typeof cb !== 'function') return;
    const g = games[d && d.pin];
    const name = cleanText(d && d.name, 20);
    if (!g) return cb({ error: 'Diese PIN gibt es nicht.' });
    if (g.state === 'question') return cb({ error: 'Eine Frage läuft gerade. Versuche es in ein paar Sekunden noch einmal.' });
    if (g.state === 'end') return cb({ error: 'Dieses Spiel ist schon beendet.' });
    if (!name) return cb({ error: 'Bitte gib einen Namen ein.' });
    if (players(g).length >= 200) return cb({ error: 'Das Spiel ist voll.' });
    if (players(g).some(p => p.name.toLowerCase() === name.toLowerCase())) return cb({ error: 'Dieser Name ist schon vergeben.' });
    const tk = token();
    g.players[tk] = {
      token: tk, sid: s.id, connected: true, name, score: 0, answer: null, gained: 0, streak: 0, bestStreak: 0,
      correct: 0, fastest: null, lastResult: null, av: Math.max(0, Math.min(19, parseInt(d.av) || 0))
    };
    s.join(g.pin); s.data = { pin: g.pin, role: 'player', token: tk };
    touch(g);
    cb({ ok: true, token: tk });
    toHost(g, 'players', plist(g));
  });

  s.on('resume', (d, cb) => {
    if (typeof cb !== 'function') return;
    const g = games[d && d.pin];
    if (!g) return cb({ error: 'gone' });
    if (d.role === 'host') {
      if (g.hostToken !== d.token) return cb({ error: 'bad' });
      g.hostSid = s.id; g.hostAway = null;
      s.join(g.pin); s.data = { pin: g.pin, role: 'host' };
      io.to(g.pin).emit('hostaway', false);
      cb({ ok: true, role: 'host', pin: g.pin, state: g.state, auto: g.autoNext !== false });
      sendState(g, s, 'host', null);
    } else {
      const p = g.players[d.token];
      if (!p) return cb({ error: 'bad' });
      p.sid = s.id; p.connected = true; p.offlineSince = null;
      s.join(g.pin); s.data = { pin: g.pin, role: 'player', token: p.token };
      cb({ ok: true, role: 'player', pin: g.pin, state: g.state, name: p.name, av: p.av, streak: p.streak, hostAway: !g.hostSid });
      sendState(g, s, 'player', p);
      toHost(g, 'players', plist(g));
      if (g.state === 'question') { const act = active(g); io.to(g.pin).emit('answered', { n: act.filter(x => x.answer !== null).length, total: act.length }); toHost(g, 'pending', pendingList(g)); }
    }
  });

  s.on('host:next', () => {
    const g = hostGame();
    if (!g || g.state === 'question' || g.state === 'end') return;
    next(g);
  });

  s.on('host:auto', v => {
    const g = hostGame();
    if (!g) return;
    g.autoNext = !!v;
    if (!v) clearTimeout(g.auto);
  });

  s.on('host:skip', () => { const g = hostGame(); if (g) endQuestion(g); });

  s.on('host:kick', name => {
    const g = hostGame();
    if (!g || (g.state !== 'lobby' && g.state !== 'results')) return;
    const p = players(g).find(x => x.name === name);
    if (!p) return;
    delete g.players[p.token];
    if (p.sid) {
      io.to(p.sid).emit('kicked');
      const t = io.sockets.sockets.get(p.sid);
      if (t) { t.leave(g.pin); t.data = {}; }
    }
    toHost(g, 'players', plist(g));
  });

  s.on('host:end', () => {
    const g = hostGame();
    if (!g) return;
    clearTimeout(g.timer); clearTimeout(g.auto);
    io.to(g.pin).emit('ended');
    delete games[g.pin];
  });

  s.on('player:leave', () => {
    const g = gameOf();
    if (!g || s.data.role !== 'player') return;
    const p = g.players[s.data.token];
    if (!p) return;
    delete g.players[p.token];
    s.leave(g.pin); s.data = {};
    toHost(g, 'players', plist(g));
    if (g.state === 'question') afterAnswer(g);
  });

  function afterAnswer(g) {
    const act = active(g);
    io.to(g.pin).emit('answered', { n: act.filter(x => x.answer !== null).length, total: act.length });
    toHost(g, 'pending', pendingList(g));
    if (act.length && act.every(x => x.answer !== null)) endQuestion(g);
  }

  s.on('answer', j => {
    const g = gameOf();
    const p = g && s.data.role === 'player' && g.players[s.data.token];
    if (!p || g.state !== 'question' || p.answer !== null) return;
    const now = Date.now();
    if (now > g.endsAt + 600) return;
    const q = g.quiz.questions[g.i];
    if (!Number.isInteger(j) || j < 0 || j >= q.options.length) return;
    p.answer = j;
    if (j === q.correct) {
      const ms = Math.max(0, now - g.start);
      const used = Math.min(1, ms / (q.time * 1000));
      p.streak++; p.correct++;
      p.bestStreak = Math.max(p.bestStreak, p.streak);
      if (p.fastest === null || ms < p.fastest) p.fastest = ms;
      p.gained = Math.round(1000 * (1 - used / 2)) + Math.min(500, (p.streak - 1) * 100);
      p.score += p.gained;
    } else p.streak = 0;
    touch(g);
    afterAnswer(g);
  });

  s.on('disconnect', () => {
    const g = gameOf();
    if (!g) return;
    if (s.data.role === 'host') {
      if (g.hostSid !== s.id) return;
      g.hostSid = null; g.hostAway = Date.now();
      io.to(g.pin).emit('hostaway', true);
    } else if (s.data.role === 'player') {
      const p = g.players[s.data.token];
      if (!p || p.sid !== s.id) return;
      p.connected = false; p.sid = null; p.offlineSince = Date.now();
      toHost(g, 'players', plist(g));
      if (g.state === 'question') afterAnswer(g);
    }
  });
});

/* Aufräumen: verlassene und beendete Spiele entfernen */
setInterval(() => {
  const now = Date.now();
  for (const [pin, g] of Object.entries(games)) {
    const hostGone = g.hostAway && now - g.hostAway > 5 * 60 * 1000;
    const finished = g.state === 'end' && now - g.endedAt > 15 * 60 * 1000;
    const idle = now - g.touched > 4 * 60 * 60 * 1000;
    if (hostGone || finished || idle) {
      clearTimeout(g.timer); clearTimeout(g.auto);
      io.to(pin).emit('ended');
      delete games[pin];
      continue;
    }
    if (g.state === 'lobby') {
      let changed = false;
      for (const p of players(g)) if (!p.connected && now - p.offlineSince > 60 * 1000) { delete g.players[p.token]; changed = true; }
      if (changed) toHost(g, 'players', plist(g));
    }
  }
}, 15000);

srv.listen(process.env.PORT || 3000, () => console.log('Quizzo läuft'));
