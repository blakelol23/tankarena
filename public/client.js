(function () {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const statusEl = document.getElementById('status');
  const scoreboardEl = document.getElementById('scoreboard');

  const params = new URLSearchParams(window.location.search);
  const room = params.get('room') || 'main';

  let myId = null;
  let myColor = '#4fd1c5';
  let world = { w: 720, h: 480 };
  let walls = [];
  let killsToWin = 10;

  let latestState = { players: [], bullets: [] };

  const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${wsProtocol}://${window.location.host}?room=${encodeURIComponent(room)}`);

  ws.addEventListener('open', () => {
    statusEl.textContent = 'Waiting for both players…';
  });

  ws.addEventListener('close', () => {
    statusEl.textContent = 'Disconnected. Refresh to reconnect.';
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'welcome') {
      myId = msg.id;
      myColor = msg.color;
      world = msg.world;
      walls = msg.walls;
      killsToWin = msg.killsToWin;
      canvas.width = world.w;
      canvas.height = world.h;
    } else if (msg.type === 'players') {
      statusEl.textContent = msg.count < 2
        ? 'Waiting for the other player to join…'
        : 'Both tanks online. Good luck.';
    } else if (msg.type === 'state') {
      latestState = msg;
      updateScoreboard(msg.players);
    } else if (msg.type === 'kill') {
      // could add flash/sound here later
    } else if (msg.type === 'full') {
      statusEl.textContent = 'This room already has 2 players.';
    }
  });

  function updateScoreboard(players) {
    scoreboardEl.innerHTML = players.map(p => {
      const mine = p.id === myId ? ' (you)' : '';
      const winner = p.kills >= killsToWin ? ' 🏆' : '';
      return `<span>${p.kills} kills${mine}${winner}</span>`;
    }).join('');
  }

  // ---------- input ----------
  const keys = { up: false, down: false, left: false, right: false, shoot: false };

  function keyMap(code) {
    switch (code) {
      case 'KeyW': case 'ArrowUp': return 'up';
      case 'KeyS': case 'ArrowDown': return 'down';
      case 'KeyA': case 'ArrowLeft': return 'left';
      case 'KeyD': case 'ArrowRight': return 'right';
      case 'Space': return 'shoot';
      default: return null;
    }
  }

  window.addEventListener('keydown', (e) => {
    const k = keyMap(e.code);
    if (k) { keys[k] = true; e.preventDefault(); sendInput(); }
  });
  window.addEventListener('keyup', (e) => {
    const k = keyMap(e.code);
    if (k) { keys[k] = false; e.preventDefault(); sendInput(); }
  });

  let lastSent = '';
  function sendInput() {
    if (ws.readyState !== WebSocket.OPEN) return;
    const payload = JSON.stringify({ type: 'input', ...keys });
    if (payload !== lastSent) {
      ws.send(payload);
      lastSent = payload;
    }
  }
  // keep sending periodically too, in case a message is missed
  setInterval(sendInput, 100);

  // ---------- rendering ----------
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // floor grid
    ctx.strokeStyle = '#262b34';
    ctx.lineWidth = 1;
    for (let x = 0; x <= canvas.width; x += 60) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 60) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    // walls
    ctx.fillStyle = '#454c5a';
    for (const w of walls) {
      ctx.fillRect(w.x, w.y, w.w, w.h);
    }

    // bullets
    ctx.fillStyle = '#ffe08a';
    for (const b of latestState.bullets || []) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // tanks
    const colors = ['#4fd1c5', '#f6ad55'];
    (latestState.players || []).forEach((p, i) => {
      if (!p.alive) return;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.fillStyle = colors[i % colors.length];
      // body
      ctx.fillRect(-16, -11, 32, 22);
      // barrel
      ctx.fillStyle = '#20242c';
      ctx.fillRect(0, -3, 22, 6);
      ctx.restore();

      // outline highlight for "you"
      if (p.id === myId) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 20, 0, Math.PI * 2);
        ctx.stroke();
      }
    });

    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
