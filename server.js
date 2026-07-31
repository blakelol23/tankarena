// Tank Arena - a small self-hosted 2-player online tank battle game
// Inspired by the general idea of TankTrouble (maze + bouncing shells),
// built from scratch. Run with: npm install && npm start

const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;

// ---------- Static file server ----------
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

const server = http.createServer((req, res) => {
  let filePath = req.url.split('?')[0];
  if (filePath === '/') filePath = '/index.html';
  const fullPath = path.join(__dirname, 'public', filePath);

  // Prevent path traversal outside /public
  if (!fullPath.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });

// ---------- Game constants ----------
const COLS = 12;
const ROWS = 8;
const CELL = 60;
const WALL_THICK = 8;
const WORLD_W = COLS * CELL;
const WORLD_H = ROWS * CELL;

const TANK_RADIUS = 16;
const TANK_SPEED = 130;       // px/s
const TANK_TURN_SPEED = 2.6;  // rad/s
const BULLET_SPEED = 300;     // px/s
const BULLET_RADIUS = 4;
const MAX_BULLETS_PER_PLAYER = 3;
const FIRE_COOLDOWN = 0.35;   // seconds
const BULLET_LIFETIME = 6;    // seconds
const RESPAWN_DELAY = 1.5;    // seconds
const TICK_RATE = 60;
const KILLS_TO_WIN = 10;

const COLORS = ['#4fd1c5', '#f6ad55'];

// ---------- Maze generation ----------
function generateMaze() {
  // wall grids: true = wall present
  const vWalls = Array.from({ length: COLS + 1 }, () => Array(ROWS).fill(true)); // vertical boundaries
  const hWalls = Array.from({ length: COLS }, () => Array(ROWS + 1).fill(true)); // horizontal boundaries

  const visited = Array.from({ length: COLS }, () => Array(ROWS).fill(false));
  const stack = [[0, 0]];
  visited[0][0] = true;

  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const neighbors = [];
    if (cx > 0 && !visited[cx - 1][cy]) neighbors.push(['L', cx - 1, cy]);
    if (cx < COLS - 1 && !visited[cx + 1][cy]) neighbors.push(['R', cx + 1, cy]);
    if (cy > 0 && !visited[cx][cy - 1]) neighbors.push(['U', cx, cy - 1]);
    if (cy < ROWS - 1 && !visited[cx][cy + 1]) neighbors.push(['D', cx, cy + 1]);

    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }
    const [dir, nx, ny] = neighbors[Math.floor(Math.random() * neighbors.length)];
    if (dir === 'L') vWalls[cx][cy] = false;
    if (dir === 'R') vWalls[cx + 1][cy] = false;
    if (dir === 'U') hWalls[cx][cy] = false;
    if (dir === 'D') hWalls[cx][cy + 1] = false;
    visited[nx][ny] = true;
    stack.push([nx, ny]);
  }

  // Knock out some extra interior walls so there are loops, not a single perfect path.
  for (let x = 1; x < COLS; x++) {
    for (let y = 0; y < ROWS; y++) {
      if (vWalls[x][y] && Math.random() < 0.18) vWalls[x][y] = false;
    }
  }
  for (let x = 0; x < COLS; x++) {
    for (let y = 1; y < ROWS; y++) {
      if (hWalls[x][y] && Math.random() < 0.18) hWalls[x][y] = false;
    }
  }

  // Convert to rectangles for collision + rendering
  const rects = [];
  for (let x = 0; x <= COLS; x++) {
    for (let y = 0; y < ROWS; y++) {
      if (vWalls[x][y]) {
        rects.push({
          x: x * CELL - WALL_THICK / 2,
          y: y * CELL,
          w: WALL_THICK,
          h: CELL,
        });
      }
    }
  }
  for (let x = 0; x < COLS; x++) {
    for (let y = 0; y <= ROWS; y++) {
      if (hWalls[x][y]) {
        rects.push({
          x: x * CELL,
          y: y * CELL - WALL_THICK / 2,
          w: CELL,
          h: WALL_THICK,
        });
      }
    }
  }
  return rects;
}

function randomOpenSpot(walls) {
  // Try random points until one isn't overlapping a wall too closely
  for (let i = 0; i < 200; i++) {
    const x = 30 + Math.random() * (WORLD_W - 60);
    const y = 30 + Math.random() * (WORLD_H - 60);
    let clear = true;
    for (const w of walls) {
      if (circleRectOverlap(x, y, TANK_RADIUS + 4, w)) { clear = false; break; }
    }
    if (clear) return { x, y };
  }
  return { x: CELL, y: CELL };
}

function circleRectOverlap(cx, cy, cr, rect) {
  const closestX = clamp(cx, rect.x, rect.x + rect.w);
  const closestY = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return (dx * dx + dy * dy) < (cr * cr);
}

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

// ---------- Rooms ----------
// Each room holds up to 2 players. Room key comes from ?room= query, default "main".
const rooms = new Map();

function getRoom(name) {
  if (!rooms.has(name)) {
    rooms.set(name, {
      name,
      walls: generateMaze(),
      players: new Map(), // id -> player
      bullets: [],
      nextBulletId: 1,
      scores: {},
      loopHandle: null,
    });
  }
  return rooms.get(name);
}

function spawnPlayer(room, id) {
  const spot = randomOpenSpot(room.walls);
  return {
    id,
    x: spot.x,
    y: spot.y,
    angle: Math.random() * Math.PI * 2,
    input: { up: false, down: false, left: false, right: false, shoot: false },
    alive: true,
    respawnAt: 0,
    cooldown: 0,
    kills: 0,
    deaths: 0,
  };
}

function broadcast(room, obj) {
  const msg = JSON.stringify(obj);
  for (const p of room.players.values()) {
    if (p.ws.readyState === WebSocket.OPEN) p.ws.send(msg);
  }
}

function startLoopIfNeeded(room) {
  if (room.loopHandle) return;
  let last = Date.now();
  room.loopHandle = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    stepRoom(room, dt);
  }, 1000 / TICK_RATE);
}

function stopLoopIfEmpty(room) {
  if (room.players.size === 0 && room.loopHandle) {
    clearInterval(room.loopHandle);
    room.loopHandle = null;
    rooms.delete(room.name);
  }
}

function stepRoom(room, dt) {
  const now = Date.now();
  const players = Array.from(room.players.values());

  // --- update tanks ---
  for (const p of players) {
    if (!p.alive) {
      if (now >= p.respawnAt && p.respawnAt !== 0) {
        const spot = randomOpenSpot(room.walls);
        p.x = spot.x; p.y = spot.y;
        p.angle = Math.random() * Math.PI * 2;
        p.alive = true;
      }
      continue;
    }

    if (p.input.left) p.angle -= TANK_TURN_SPEED * dt;
    if (p.input.right) p.angle += TANK_TURN_SPEED * dt;

    let moveDir = 0;
    if (p.input.up) moveDir += 1;
    if (p.input.down) moveDir -= 1;

    if (moveDir !== 0) {
      const nx = p.x + Math.cos(p.angle) * moveDir * TANK_SPEED * dt;
      const ny = p.y + Math.sin(p.angle) * moveDir * TANK_SPEED * dt;
      if (!collidesWalls(nx, p.y, TANK_RADIUS, room.walls)) p.x = nx;
      if (!collidesWalls(p.x, ny, TANK_RADIUS, room.walls)) p.y = ny;
    }
    p.x = clamp(p.x, TANK_RADIUS, WORLD_W - TANK_RADIUS);
    p.y = clamp(p.y, TANK_RADIUS, WORLD_H - TANK_RADIUS);

    // push apart from other tanks so they don't overlap
    for (const other of players) {
      if (other === p || !other.alive) continue;
      const dx = p.x - other.x, dy = p.y - other.y;
      const dist = Math.hypot(dx, dy);
      const minDist = TANK_RADIUS * 2;
      if (dist > 0 && dist < minDist) {
        const push = (minDist - dist) / 2;
        const ux = dx / dist, uy = dy / dist;
        p.x += ux * push; p.y += uy * push;
        other.x -= ux * push; other.y -= uy * push;
      }
    }

    if (p.cooldown > 0) p.cooldown -= dt;
    if (p.input.shoot && p.cooldown <= 0) {
      const myBullets = room.bullets.filter(b => b.owner === p.id).length;
      if (myBullets < MAX_BULLETS_PER_PLAYER) {
        p.cooldown = FIRE_COOLDOWN;
        const bx = p.x + Math.cos(p.angle) * (TANK_RADIUS + BULLET_RADIUS + 2);
        const by = p.y + Math.sin(p.angle) * (TANK_RADIUS + BULLET_RADIUS + 2);
        room.bullets.push({
          id: room.nextBulletId++,
          owner: p.id,
          x: bx, y: by,
          vx: Math.cos(p.angle) * BULLET_SPEED,
          vy: Math.sin(p.angle) * BULLET_SPEED,
          life: BULLET_LIFETIME,
        });
      }
    }
  }

  // --- update bullets ---
  const remaining = [];
  for (const b of room.bullets) {
    b.life -= dt;
    if (b.life <= 0) continue;

    let nx = b.x + b.vx * dt;
    let ny = b.y + b.vy * dt;

    // wall bounce
    for (const w of room.walls) {
      if (circleRectOverlap(nx, ny, BULLET_RADIUS, w)) {
        const overlapX = circleRectOverlap(nx, b.y, BULLET_RADIUS, w);
        const overlapY = circleRectOverlap(b.x, ny, BULLET_RADIUS, w);
        if (overlapX && !overlapY) { b.vx = -b.vx; nx = b.x; }
        else if (overlapY && !overlapX) { b.vy = -b.vy; ny = b.y; }
        else { b.vx = -b.vx; b.vy = -b.vy; nx = b.x; ny = b.y; }
        break;
      }
    }

    b.x = clamp(nx, 0, WORLD_W);
    b.y = clamp(ny, 0, WORLD_H);

    // hit detection
    let hit = false;
    for (const p of players) {
      if (!p.alive || p.id === b.owner) continue;
      const dist = Math.hypot(p.x - b.x, p.y - b.y);
      if (dist < TANK_RADIUS + BULLET_RADIUS) {
        p.alive = false;
        p.deaths += 1;
        p.respawnAt = now + RESPAWN_DELAY * 1000;
        const shooter = room.players.get(b.owner);
        if (shooter) shooter.kills += 1;
        hit = true;
        broadcast(room, { type: 'kill', killer: b.owner, victim: p.id });
        break;
      }
    }
    if (!hit) remaining.push(b);
  }
  room.bullets = remaining;

  // --- broadcast state ---
  broadcast(room, {
    type: 'state',
    players: players.map(p => ({
      id: p.id, x: p.x, y: p.y, angle: p.angle, alive: p.alive,
      kills: p.kills, deaths: p.deaths,
    })),
    bullets: room.bullets.map(b => ({ id: b.id, x: b.x, y: b.y, owner: b.owner })),
  });
}

function collidesWalls(x, y, r, walls) {
  for (const w of walls) {
    if (circleRectOverlap(x, y, r, w)) return true;
  }
  return false;
}

// ---------- WebSocket handling ----------
let nextId = 1;

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const roomName = url.searchParams.get('room') || 'main';
  const room = getRoom(roomName);

  if (room.players.size >= 2) {
    ws.send(JSON.stringify({ type: 'full' }));
    ws.close();
    return;
  }

  const id = nextId++;
  const player = spawnPlayer(room, id);
  player.ws = ws;
  room.players.set(id, player);
  startLoopIfNeeded(room);

  const colorIndex = room.players.size - 1;

  ws.send(JSON.stringify({
    type: 'welcome',
    id,
    color: COLORS[colorIndex],
    world: { w: WORLD_W, h: WORLD_H },
    walls: room.walls,
    killsToWin: KILLS_TO_WIN,
  }));

  broadcast(room, { type: 'players', count: room.players.size });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'input') {
      const p = room.players.get(id);
      if (!p) return;
      p.input.up = !!msg.up;
      p.input.down = !!msg.down;
      p.input.left = !!msg.left;
      p.input.right = !!msg.right;
      p.input.shoot = !!msg.shoot;
    }
  });

  ws.on('close', () => {
    room.players.delete(id);
    broadcast(room, { type: 'players', count: room.players.size });
    stopLoopIfEmpty(room);
  });
});

server.listen(PORT, () => {
  console.log(`Tank Arena server running on http://localhost:${PORT}`);
});
