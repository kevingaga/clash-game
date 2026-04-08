import { useState, useEffect, useRef, useCallback } from "react";

// ═══════════════════════════════════════════════════════════
// SPRITE SYSTEM — loads spritesheets, falls back to emoji
// ═══════════════════════════════════════════════════════════

const SPRITE_BASE = "./sprites/"; // Change to your hosting path

// Registry: every sprite the game can use
// key → { path, frameW, frameH, frames, loaded, img }
const SPRITE_REGISTRY = {};

function regSprite(key, path, frameW, frameH, frames = 1) {
  SPRITE_REGISTRY[key] = { path: SPRITE_BASE + path, frameW, frameH, frames, loaded: false, img: null };
}

// ── Units (44×44 per frame, 4 frames for anim, 1 for death)
["knight","archer","bomber","giant","wizard","hog"].forEach(id => {
  regSprite(`${id}_idle`,   `units/${id}_idle.png`,   44, 44, 4);
  regSprite(`${id}_walk`,   `units/${id}_walk.png`,   44, 44, 4);
  regSprite(`${id}_attack`, `units/${id}_attack.png`, 44, 44, 4);
  regSprite(`${id}_death`,  `units/${id}_death.png`,  44, 44, 1);
});

// ── Towers (66×66 single frame)
regSprite("tower_blue",          "towers/tower_blue.png",          66, 66, 1);
regSprite("tower_red",           "towers/tower_red.png",           66, 66, 1);
regSprite("king_blue_dormant",   "towers/king_blue_dormant.png",   66, 66, 1);
regSprite("king_blue_active",    "towers/king_blue_active.png",    66, 66, 1);
regSprite("king_red_dormant",    "towers/king_red_dormant.png",    66, 66, 1);
regSprite("king_red_active",     "towers/king_red_active.png",     66, 66, 1);
regSprite("tower_destroyed",     "towers/tower_destroyed.png",     66, 66, 1);

// ── Terrain tiles (22×22, some animated 4 frames)
regSprite("tile_grass",  "terrain/grass.png",  22, 22, 1);
regSprite("tile_river",  "terrain/river.png",  22, 22, 4);
regSprite("tile_lava",   "terrain/lava.png",   22, 22, 4);
regSprite("tile_ice",    "terrain/ice.png",    22, 22, 1);
regSprite("tile_wall",   "terrain/wall.png",   22, 22, 1);
regSprite("tile_bridge", "terrain/bridge.png", 22, 22, 1);
regSprite("tile_void",   "terrain/void.png",   22, 22, 1);

// ── Spell FX (64×64, 4 frames)
["fireball","freeze","earthquake","flood","wall","bridge"].forEach(id => {
  regSprite(`fx_${id}`, `spells/${id}_impact.png`, 64, 64, 4);
});

// ── UI elements
regSprite("projectile",    "ui/projectile.png",    12, 12, 1);
regSprite("elixir_drop",   "ui/elixir_drop.png",   22, 22, 1);
regSprite("fx_hit",        "fx/hit_spark.png",      24, 24, 4);
regSprite("fx_frozen",     "fx/frozen_overlay.png",  44, 44, 1);
regSprite("fx_deploy",     "fx/deploy_smoke.png",    44, 44, 4);

// ── Card art (140×180)
[...["knight","archer","bomber","giant","wizard","hog"],
 ...["fireball","freeze","earthquake","wall","flood","bridge"]].forEach(id => {
  regSprite(`card_${id}`, `ui/card_${id}.png`, 140, 180, 1);
});

// Loader: attempts to load all sprites, silently fails (fallback to emoji)
function loadAllSprites(onProgress) {
  const entries = Object.entries(SPRITE_REGISTRY);
  let loaded = 0;
  entries.forEach(([key, def]) => {
    const img = new Image();
    img.onload = () => { def.img = img; def.loaded = true; loaded++; onProgress?.(loaded, entries.length); };
    img.onerror = () => { loaded++; onProgress?.(loaded, entries.length); }; // silent fail
    img.src = def.path;
  });
}

// Draw a sprite frame onto canvas
function drawSprite(ctx, key, frame, dx, dy, dw, dh, flipX = false) {
  const def = SPRITE_REGISTRY[key];
  if (!def?.loaded) return false; // signal: fallback needed
  const f = frame % def.frames;
  ctx.save();
  if (flipX) {
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(def.img, f * def.frameW, 0, def.frameW, def.frameH, 0, 0, dw, dh);
  } else {
    ctx.drawImage(def.img, f * def.frameW, 0, def.frameW, def.frameH, dx, dy, dw, dh);
  }
  ctx.restore();
  return true; // sprite drawn
}

function hasSpr(key) { return SPRITE_REGISTRY[key]?.loaded; }

// ═══════════════════════════════════════════════════════════
// ANIMATION STATE MACHINE
// ═══════════════════════════════════════════════════════════
// Each unit gets: { state: "idle"|"walk"|"attack"|"death", frame, tickAcc }
// state transitions driven by game logic each tick

function getAnimState(u, prevAnim) {
  const anim = prevAnim || { state: "idle", frame: 0, tickAcc: 0 };
  let newState = "idle";
  if (u.hp <= 0) newState = "death";
  else if (u.atkCd > 6) newState = "attack"; // just started attack
  else if (u._moved) newState = "walk";
  else newState = "idle";

  if (newState !== anim.state) {
    return { state: newState, frame: 0, tickAcc: 0 };
  }
  // advance frame every N ticks
  const speed = newState === "attack" ? 2 : newState === "walk" ? 3 : 5;
  anim.tickAcc++;
  if (anim.tickAcc >= speed) {
    anim.tickAcc = 0;
    if (newState === "death") { anim.frame = 0; } // single frame
    else { anim.frame = (anim.frame + 1) % 4; }
  }
  return anim;
}

// ═══════════════════════════════════════════════════════════
// GAME CONSTANTS & LOGIC (same as before, with anim hooks)
// ═══════════════════════════════════════════════════════════

const COLS = 18;
const ROWS = 28;
const CELL = 22;
const TICK = 100;
const TERRAIN_DURATION = 80;
const UNIT_DRAW = 44; // sprite draw size
const TOWER_DRAW = 66;

const TERRAIN = { GRASS: 0, RIVER: 1, WALL: 2, LAVA: 3, ICE: 4, BRIDGE: 5, VOID: 6 };
const TERRAIN_COLORS = {
  [TERRAIN.GRASS]: "#2d5a1e", [TERRAIN.RIVER]: "#1a6b8a", [TERRAIN.WALL]: "#5c4033",
  [TERRAIN.LAVA]: "#c0392b", [TERRAIN.ICE]: "#a8d8ea", [TERRAIN.BRIDGE]: "#8B7355", [TERRAIN.VOID]: "#111",
};
const TERRAIN_SPRITE_KEY = {
  [TERRAIN.GRASS]: "tile_grass", [TERRAIN.RIVER]: "tile_river", [TERRAIN.WALL]: "tile_wall",
  [TERRAIN.LAVA]: "tile_lava", [TERRAIN.ICE]: "tile_ice", [TERRAIN.BRIDGE]: "tile_bridge", [TERRAIN.VOID]: "tile_void",
};

const CARDS = [
  { id: "knight", name: "Knight", cost: 3, emoji: "⚔️", hp: 600, dmg: 75, speed: 1.2, range: 1.2, type: "melee", desc: "Tanky melee fighter" },
  { id: "archer", name: "Archer", cost: 3, emoji: "🏹", hp: 250, dmg: 50, speed: 1.0, range: 5, type: "ranged", desc: "Ranged attacker" },
  { id: "bomber", name: "Bomber", cost: 4, emoji: "💣", hp: 200, dmg: 120, speed: 0.8, range: 4, type: "ranged", splash: 2, desc: "Area damage dealer" },
  { id: "giant", name: "Giant", cost: 5, emoji: "🗿", hp: 1200, dmg: 100, speed: 0.6, range: 1.2, type: "melee", targetBuilding: true, desc: "Targets towers only" },
  { id: "wizard", name: "Wizard", cost: 5, emoji: "🧙", hp: 300, dmg: 90, speed: 0.9, range: 5, type: "ranged", splash: 2.5, desc: "Splash magic attacker" },
  { id: "hog", name: "Hog Rider", cost: 4, emoji: "🐗", hp: 500, dmg: 110, speed: 2.5, range: 1.2, type: "melee", targetBuilding: true, desc: "Fast tower rusher" },
];

const SPELLS = [
  { id: "fireball", name: "Fireball", cost: 4, emoji: "🔥", radius: 3, dmg: 300, desc: "Lava ~8s", mapEffect: TERRAIN.LAVA },
  { id: "freeze", name: "Freeze", cost: 4, emoji: "❄️", radius: 3, dmg: 50, desc: "Ice ~8s", mapEffect: TERRAIN.ICE, freeze: 30 },
  { id: "earthquake", name: "Quake", cost: 3, emoji: "🌋", radius: 4, dmg: 150, desc: "Void ~8s", mapEffect: TERRAIN.VOID },
  { id: "wall", name: "Wall", cost: 2, emoji: "🧱", radius: 2, dmg: 0, desc: "Walls ~8s", mapEffect: TERRAIN.WALL },
  { id: "flood", name: "Flood", cost: 3, emoji: "🌊", radius: 3, dmg: 80, desc: "River ~8s", mapEffect: TERRAIN.RIVER },
  { id: "bridge", name: "Bridge", cost: 1, emoji: "🌉", radius: 2, dmg: 0, desc: "Bridge ~8s", mapEffect: TERRAIN.BRIDGE },
];

function initMap() {
  const map = Array.from({ length: ROWS }, () => Array(COLS).fill(TERRAIN.GRASS));
  for (let c = 0; c < COLS; c++) { map[13][c] = TERRAIN.RIVER; map[14][c] = TERRAIN.RIVER; }
  [4, 5, 12, 13].forEach(c => { map[13][c] = TERRAIN.BRIDGE; map[14][c] = TERRAIN.BRIDGE; });
  for (let r = 5; r < 9; r++) { map[r][0] = TERRAIN.WALL; map[r][COLS - 1] = TERRAIN.WALL; }
  for (let r = 19; r < 23; r++) { map[r][0] = TERRAIN.WALL; map[r][COLS - 1] = TERRAIN.WALL; }
  return map;
}
function cloneMap(m) { return m.map(row => [...row]); }
function initTerrainTimers() { return Array.from({ length: ROWS }, () => Array(COLS).fill(0)); }

function initTowers() {
  return [
    { id: "p1-king", owner: 1, x: COLS / 2, y: ROWS - 2, hp: 1680, maxHp: 1680, range: 6, dmg: 50, isKing: true, activated: false },
    { id: "p1-left", owner: 1, x: 4, y: ROWS - 4, hp: 980, maxHp: 980, range: 5.5, dmg: 50 },
    { id: "p1-right", owner: 1, x: COLS - 4, y: ROWS - 4, hp: 980, maxHp: 980, range: 5.5, dmg: 50 },
    { id: "p2-king", owner: 2, x: COLS / 2, y: 1, hp: 1680, maxHp: 1680, range: 6, dmg: 50, isKing: true, activated: false },
    { id: "p2-left", owner: 2, x: 4, y: 3, hp: 980, maxHp: 980, range: 5.5, dmg: 50 },
    { id: "p2-right", owner: 2, x: COLS - 4, y: 3, hp: 980, maxHp: 980, range: 5.5, dmg: 50 },
  ];
}

function dist(a, b) { return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2); }
function canWalk(map, x, y) {
  const col = Math.floor(x), row = Math.floor(y);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return false;
  const t = map[row]?.[col];
  return t !== TERRAIN.WALL && t !== TERRAIN.VOID && t !== TERRAIN.RIVER;
}
function getSpeedMult(map, x, y) { const t = map[Math.floor(y)]?.[Math.floor(x)]; return t === TERRAIN.ICE ? 0.4 : t === TERRAIN.LAVA ? 0.7 : 1; }
function getLavaDmg(map, x, y) { return map[Math.floor(y)]?.[Math.floor(x)] === TERRAIN.LAVA ? 8 : 0; }

let uidCounter = 0;
function uid() { return ++uidCounter; }
function shuffleHand(a) { const s = [...a].sort(() => Math.random() - 0.5); return { hand: s.slice(0, 4), deck: s.slice(4) }; }
function drawCard(hand, deck, all) { if (hand.length >= 4) return { hand, deck }; const n = deck.length > 0 ? deck[0] : all[Math.floor(Math.random() * all.length)]; return { hand: [...hand, n], deck: deck.slice(1) }; }

function applySpellTerrain(s, cx, cy, spell) {
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if (dist({ x: c + 0.5, y: r + 0.5 }, { x: cx, y: cy }) <= spell.radius) {
      if (spell.mapEffect !== undefined) { s.map[r][c] = spell.mapEffect; s.terrainTimers[r][c] = TERRAIN_DURATION; }
    }
  }
  // Register spell FX animation
  s.spellFx.push({ x: cx, y: cy, spellId: spell.id, frame: 0, life: 16 });
}

function isKingActive(towers, owner) {
  return towers.filter(t => t.owner === owner && !t.isKing).some(t => t.hp <= 0);
}

const ALL_PLAYER_CARDS = [...CARDS, ...SPELLS];

// ═══════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════

export default function ClashArena() {
  const canvasRef = useRef(null);
  const stateRef = useRef(null);
  const animsRef = useRef({}); // unit id → anim state
  const [, forceUpdate] = useState(0);
  const [selectedCard, setSelectedCard] = useState(null);
  const [gameOver, setGameOver] = useState(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [spritesReady, setSpritesReady] = useState(false);

  // Load sprites on mount
  useEffect(() => {
    loadAllSprites((done, total) => { if (done >= total) setSpritesReady(true); });
    // Even if none load, mark ready after 3s so game starts
    const t = setTimeout(() => setSpritesReady(true), 3000);
    return () => clearTimeout(t);
  }, []);

  const initGame = useCallback(() => {
    const p1 = shuffleHand(ALL_PLAYER_CARDS);
    const p2 = shuffleHand(ALL_PLAYER_CARDS);
    uidCounter = 0;
    animsRef.current = {};
    const baseMap = initMap();
    stateRef.current = {
      map: cloneMap(baseMap), baseMap, terrainTimers: initTerrainTimers(),
      towers: initTowers(), units: [], particles: [], projectiles: [], spellFx: [],
      elixir: [0, 5, 5], tick: 0, timer: 1800,
      p1Hand: p1.hand, p1Deck: p1.deck, p2Hand: p2.hand, p2Deck: p2.deck, aiCooldown: 0,
    };
    setGameOver(null); setSelectedCard(null);
  }, []);

  useEffect(() => { initGame(); }, [initGame]);
  const getState = () => stateRef.current;

  // AI
  const aiTurn = useCallback((s) => {
    if (s.aiCooldown > 0) { s.aiCooldown--; return; }
    const affordable = s.p2Hand.filter(c => c.cost <= s.elixir[2]);
    if (affordable.length === 0) return;
    const card = affordable[Math.floor(Math.random() * affordable.length)];
    const isSpell = SPELLS.some(sp => sp.id === card.id);
    let tx, ty;
    if (isSpell) {
      const targets = s.units.filter(u => u.owner === 1);
      if (targets.length > 0 && Math.random() > 0.3) { const t = targets[Math.floor(Math.random() * targets.length)]; tx = t.x; ty = t.y; }
      else { tx = 3 + Math.random() * (COLS - 6); ty = 8 + Math.random() * 6; }
      s.elixir[2] -= card.cost;
      applySpellTerrain(s, tx, ty, card);
      s.units.forEach(u => { if (dist(u, { x: tx, y: ty }) <= card.radius) { if (u.owner !== 2) u.hp -= card.dmg; if (card.freeze) u.frozen = (u.frozen || 0) + card.freeze; } });
      s.towers.forEach(t => { if (dist(t, { x: tx, y: ty }) <= card.radius && t.owner === 1) t.hp -= card.dmg; });
      for (let i = 0; i < 8; i++) s.particles.push({ x: tx + (Math.random() - 0.5) * card.radius * 2, y: ty + (Math.random() - 0.5) * card.radius * 2, life: 20, color: card.mapEffect === TERRAIN.LAVA ? "#e74c3c" : card.mapEffect === TERRAIN.ICE ? "#87ceeb" : "#f39c12" });
    } else {
      tx = 3 + Math.random() * (COLS - 6); ty = 2 + Math.random() * 5;
      s.elixir[2] -= card.cost;
      s.units.push({ id: uid(), ...card, owner: 2, x: tx, y: ty, maxHp: card.hp, atkCd: 0, frozen: 0, _moved: false });
    }
    s.p2Hand = s.p2Hand.filter(c => c !== card);
    const d = drawCard(s.p2Hand, s.p2Deck, ALL_PLAYER_CARDS);
    s.p2Hand = d.hand; s.p2Deck = d.deck;
    s.aiCooldown = 15 + Math.floor(Math.random() * 20);
  }, []);

  // ── Game tick ──
  useEffect(() => {
    const interval = setInterval(() => {
      if (pausedRef.current) return;
      const s = getState(); if (!s || gameOver) return;
      s.tick++; s.timer = Math.max(0, s.timer - 1);
      const rate = s.timer < 600 ? 0.07 : 0.04;
      s.elixir[1] = Math.min(10, s.elixir[1] + rate);
      s.elixir[2] = Math.min(10, s.elixir[2] + rate);

      // Terrain decay
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        if (s.terrainTimers[r][c] > 0) { s.terrainTimers[r][c]--; if (s.terrainTimers[r][c] <= 0) s.map[r][c] = s.baseMap[r][c]; }
      }
      s.towers.forEach(t => { if (t.isKing) t.activated = isKingActive(s.towers, t.owner); });

      // Spell FX tick
      s.spellFx = s.spellFx.filter(f => f.life > 0);
      s.spellFx.forEach(f => { f.life--; f.frame = Math.min(3, Math.floor((16 - f.life) / 4)); });

      aiTurn(s);

      // Units
      s.units = s.units.filter(u => u.hp > 0);
      s.units.forEach(u => {
        u._moved = false;
        if (u.frozen > 0) { u.frozen--; return; }
        u.hp -= getLavaDmg(s.map, u.x, u.y);
        const spdMult = getSpeedMult(s.map, u.x, u.y);
        const enemyUnits = s.units.filter(e => e.owner !== u.owner && e.hp > 0);
        const enemyTowers = s.towers.filter(t => t.owner !== u.owner && t.hp > 0 && !(t.isKing && !t.activated));
        let target = null, minD = Infinity;
        if (u.targetBuilding) { enemyTowers.forEach(t => { const d2 = dist(u, t); if (d2 < minD) { minD = d2; target = t; } }); }
        else { enemyUnits.forEach(e => { const d2 = dist(u, e); if (d2 < minD) { minD = d2; target = e; } }); enemyTowers.forEach(t => { const d2 = dist(u, t); if (d2 < minD) { minD = d2; target = t; } }); }
        if (!target) { const king = s.towers.find(t => t.owner !== u.owner && t.isKing && t.hp > 0); if (king) { target = king; minD = dist(u, king); } }

        if (target && minD <= u.range) {
          if (u.atkCd <= 0) {
            if (u.type === "ranged") { s.projectiles.push({ x: u.x, y: u.y, tx: target.x, ty: target.y, dmg: u.dmg, owner: u.owner, life: 8, splash: u.splash || 0 }); }
            else { target.hp -= u.dmg; if (u.splash) { [...enemyUnits, ...enemyTowers].filter(e => e !== target && dist(e, target) <= u.splash).forEach(e => e.hp -= Math.floor(u.dmg * 0.5)); } }
            u.atkCd = 10;
          }
        } else if (target) {
          const dx = target.x - u.x, dy = target.y - u.y, d2 = Math.sqrt(dx * dx + dy * dy);
          const mx = (dx / d2) * u.speed * 0.15 * spdMult, my = (dy / d2) * u.speed * 0.15 * spdMult;
          const nx = u.x + mx, ny = u.y + my;
          if (canWalk(s.map, nx, ny)) { u.x = nx; u.y = ny; u._moved = true; }
          else if (canWalk(s.map, u.x, ny)) { u.y = ny; u._moved = true; }
          else if (canWalk(s.map, nx, u.y)) { u.x = nx; u._moved = true; }
        }
        if (u.atkCd > 0) u.atkCd--;
        // Update animation
        animsRef.current[u.id] = getAnimState(u, animsRef.current[u.id]);
      });

      // Projectiles
      s.projectiles = s.projectiles.filter(p => p.life > 0);
      s.projectiles.forEach(p => {
        const dx = p.tx - p.x, dy = p.ty - p.y, d2 = Math.sqrt(dx * dx + dy * dy);
        if (d2 < 0.5) {
          [...s.units.filter(u => u.owner !== p.owner), ...s.towers.filter(t => t.owner !== p.owner && t.hp > 0)]
            .forEach(t => { if (dist(t, { x: p.tx, y: p.ty }) <= Math.max(1, p.splash)) t.hp -= p.dmg; });
          p.life = 0; s.particles.push({ x: p.tx, y: p.ty, life: 10, color: "#ffa500" });
        } else { p.x += (dx / d2) * 0.8; p.y += (dy / d2) * 0.8; } p.life--;
      });

      // Tower attacks
      s.towers.forEach(t => {
        if (t.hp <= 0 || (t.isKing && !t.activated)) return;
        t.atkCd = (t.atkCd || 0) - 1; if (t.atkCd > 0) return;
        const targets = s.units.filter(u => u.owner !== t.owner && dist(u, t) <= t.range);
        if (targets.length > 0) { s.projectiles.push({ x: t.x, y: t.y, tx: targets[0].x, ty: targets[0].y, dmg: t.dmg, owner: t.owner, life: 12, splash: 0 }); t.atkCd = 8; }
      });

      s.particles = s.particles.filter(p => p.life > 0); s.particles.forEach(p => p.life--);

      const p1K = s.towers.find(t => t.id === "p1-king"), p2K = s.towers.find(t => t.id === "p2-king");
      if (p1K.hp <= 0) setGameOver("AI Wins!");
      else if (p2K.hp <= 0) setGameOver("You Win!");
      else if (s.timer <= 0) { const p1D = s.towers.filter(t => t.owner === 1 && t.hp <= 0).length, p2D = s.towers.filter(t => t.owner === 2 && t.hp <= 0).length; setGameOver(p2D > p1D ? "You Win!" : p1D > p2D ? "AI Wins!" : "Draw!"); }
      forceUpdate(n => n + 1);
    }, TICK);
    return () => clearInterval(interval);
  }, [gameOver, aiTurn]);

  // ═══════════════════════════════════════════════════════════
  // RENDER — sprites with emoji fallback
  // ═══════════════════════════════════════════════════════════
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const s = getState(); if (!s) return;
    const W = COLS * CELL, H = ROWS * CELL;
    canvas.width = W; canvas.height = H;
    ctx.clearRect(0, 0, W, H);

    // ── TERRAIN ──
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = s.map[r][c];
      const sprKey = TERRAIN_SPRITE_KEY[t];
      const animFrame = (t === TERRAIN.RIVER || t === TERRAIN.LAVA) ? Math.floor(s.tick / 6) % 4 : 0;
      if (!drawSprite(ctx, sprKey, animFrame, c * CELL, r * CELL, CELL, CELL)) {
        // Fallback: colored rect
        ctx.fillStyle = TERRAIN_COLORS[t];
        ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
        if (t === TERRAIN.GRASS && (r + c) % 2 === 0) { ctx.fillStyle = "rgba(0,0,0,0.05)"; ctx.fillRect(c * CELL, r * CELL, CELL, CELL); }
        if (t === TERRAIN.RIVER) { ctx.fillStyle = `rgba(255,255,255,${0.05 + 0.03 * Math.sin(s.tick * 0.1 + c)})`; ctx.fillRect(c * CELL, r * CELL, CELL, CELL); }
        if (t === TERRAIN.LAVA) { ctx.fillStyle = `rgba(255,${100 + 50 * Math.sin(s.tick * 0.2 + r + c)},0,0.3)`; ctx.fillRect(c * CELL, r * CELL, CELL, CELL); }
      }
      // Blink expiring terrain
      const tm = s.terrainTimers[r][c];
      if (tm > 0 && tm < 25) { const blink = Math.sin(s.tick * 0.4) > 0 ? 0.2 : 0; ctx.fillStyle = `rgba(255,255,255,${blink})`; ctx.fillRect(c * CELL, r * CELL, CELL, CELL); }
    }

    // Center line
    ctx.strokeStyle = "rgba(255,255,255,0.15)"; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(0, 13 * CELL); ctx.lineTo(W, 13 * CELL); ctx.stroke(); ctx.setLineDash([]);

    // ── TOWERS ──
    s.towers.forEach(t => {
      const cx = t.x * CELL, cy = t.y * CELL;
      const hw = TOWER_DRAW / 2;

      if (t.hp <= 0) {
        if (!drawSprite(ctx, "tower_destroyed", 0, cx - hw, cy - hw, TOWER_DRAW, TOWER_DRAW)) {
          ctx.fillStyle = "rgba(80,80,80,0.4)"; ctx.fillRect(cx - hw, cy - hw * 0.7, TOWER_DRAW, TOWER_DRAW * 0.7);
          ctx.font = "14px serif"; ctx.textAlign = "center"; ctx.fillText("💀", cx, cy + 4);
        }
        return;
      }

      // Pick sprite key
      let sprKey;
      if (t.isKing) {
        const color = t.owner === 1 ? "blue" : "red";
        sprKey = t.activated ? `king_${color}_active` : `king_${color}_dormant`;
      } else {
        sprKey = t.owner === 1 ? "tower_blue" : "tower_red";
      }

      if (!drawSprite(ctx, sprKey, 0, cx - hw, cy - hw, TOWER_DRAW, TOWER_DRAW)) {
        // Fallback: rect + emoji
        const sz = t.isKing ? 1.4 : 1.1;
        const dormant = t.isKing && !t.activated;
        ctx.fillStyle = dormant ? (t.owner === 1 ? "rgba(30,60,90,0.5)" : "rgba(90,30,30,0.5)") : (t.owner === 1 ? "#2980b9" : "#c0392b");
        ctx.fillRect((t.x - sz / 2) * CELL, (t.y - sz / 2) * CELL, CELL * sz, CELL * sz);
        ctx.strokeStyle = dormant ? "rgba(150,150,150,0.25)" : (t.owner === 1 ? "#3498db" : "#e74c3c");
        ctx.lineWidth = 2; ctx.strokeRect((t.x - sz / 2) * CELL, (t.y - sz / 2) * CELL, CELL * sz, CELL * sz);
        ctx.font = t.isKing ? "16px serif" : "12px serif"; ctx.textAlign = "center";
        if (dormant) { ctx.globalAlpha = 0.35 + 0.1 * Math.sin(s.tick * 0.08); ctx.fillText("💤", cx, cy + 4); ctx.globalAlpha = 1; }
        else { ctx.fillText(t.isKing ? "👑" : "🏰", cx, cy + 4); }
        if (t.isKing && t.activated) { const pulse = 0.15 + 0.1 * Math.sin(s.tick * 0.15); ctx.strokeStyle = t.owner === 1 ? `rgba(52,152,219,${pulse})` : `rgba(231,76,60,${pulse})`; ctx.lineWidth = 3; ctx.strokeRect((t.x - sz / 2 - 0.15) * CELL, (t.y - sz / 2 - 0.15) * CELL, CELL * (sz + 0.3), CELL * (sz + 0.3)); }
      }

      // HP bar (always drawn)
      const bsz = t.isKing ? 1.4 : 1.1;
      const bw = CELL * bsz, hpPct = t.hp / t.maxHp;
      ctx.fillStyle = "#333"; ctx.fillRect((t.x - bsz / 2) * CELL, (t.y - bsz / 2 - 0.35) * CELL, bw, 4);
      ctx.fillStyle = hpPct > 0.5 ? "#2ecc71" : hpPct > 0.25 ? "#f39c12" : "#e74c3c";
      ctx.fillRect((t.x - bsz / 2) * CELL, (t.y - bsz / 2 - 0.35) * CELL, bw * hpPct, 4);
    });

    // ── UNITS ──
    s.units.forEach(u => {
      if (u.hp <= 0) return;
      const px = u.x * CELL, py = u.y * CELL;
      const anim = animsRef.current[u.id] || { state: "idle", frame: 0 };
      const sprKey = `${u.id}_${anim.state}`;
      const flipX = u.owner === 2; // enemy faces opposite direction

      if (!drawSprite(ctx, sprKey, anim.frame, px - UNIT_DRAW / 2, py - UNIT_DRAW / 2, UNIT_DRAW, UNIT_DRAW, flipX)) {
        // Fallback: circle + emoji
        ctx.beginPath(); ctx.arc(px, py, CELL * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = u.owner === 1 ? "rgba(41,128,185,0.8)" : "rgba(192,57,43,0.8)"; ctx.fill();
        ctx.strokeStyle = u.owner === 1 ? "#3498db" : "#e74c3c"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.font = "13px serif"; ctx.textAlign = "center"; ctx.fillText(u.emoji, px, py + 4);
      }

      // Frozen overlay
      if (u.frozen > 0) {
        if (!drawSprite(ctx, "fx_frozen", 0, px - UNIT_DRAW / 2, py - UNIT_DRAW / 2, UNIT_DRAW, UNIT_DRAW)) {
          ctx.beginPath(); ctx.arc(px, py, CELL * 0.5, 0, Math.PI * 2); ctx.strokeStyle = "#87ceeb"; ctx.lineWidth = 2; ctx.stroke();
        }
      }

      // HP bar (always)
      const bw = CELL * 0.8, hpPct = u.hp / u.maxHp;
      ctx.fillStyle = "#222"; ctx.fillRect(px - bw / 2, py - CELL * 0.6, bw, 3);
      ctx.fillStyle = u.owner === 1 ? "#3498db" : "#e74c3c"; ctx.fillRect(px - bw / 2, py - CELL * 0.6, bw * hpPct, 3);
    });

    // ── SPELL FX ──
    s.spellFx.forEach(f => {
      const key = `fx_${f.spellId}`;
      const sz = 64;
      if (!drawSprite(ctx, key, f.frame, f.x * CELL - sz / 2, f.y * CELL - sz / 2, sz, sz)) {
        // No fallback needed — particles handle it
      }
    });

    // ── PROJECTILES ──
    s.projectiles.forEach(p => {
      if (!drawSprite(ctx, "projectile", 0, p.x * CELL - 6, p.y * CELL - 6, 12, 12)) {
        ctx.beginPath(); ctx.arc(p.x * CELL, p.y * CELL, 3, 0, Math.PI * 2); ctx.fillStyle = "#f1c40f"; ctx.fill();
      }
    });

    // ── PARTICLES ──
    s.particles.forEach(p => {
      ctx.beginPath(); ctx.arc(p.x * CELL, p.y * CELL, 3 + p.life * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = p.color || "#fff"; ctx.globalAlpha = p.life / 20; ctx.fill(); ctx.globalAlpha = 1;
    });
  });

  // ── CLICK HANDLER ──
  const handleCanvasClick = (e) => {
    const s = getState(); if (!s || !selectedCard || gameOver) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const sx = (COLS * CELL) / rect.width, sy = (ROWS * CELL) / rect.height;
    const cx = (e.clientX - rect.left) * sx / CELL, cy = (e.clientY - rect.top) * sy / CELL;
    if (cy < ROWS / 2 + 1 && !SPELLS.some(sp => sp.id === selectedCard.id)) return;
    if (s.elixir[1] < selectedCard.cost) return;
    s.elixir[1] -= selectedCard.cost;
    const isSpell = SPELLS.some(sp => sp.id === selectedCard.id);
    if (isSpell) {
      applySpellTerrain(s, cx, cy, selectedCard);
      s.units.forEach(u => { if (dist(u, { x: cx, y: cy }) <= selectedCard.radius) { if (u.owner !== 1) u.hp -= selectedCard.dmg; if (selectedCard.freeze) u.frozen = (u.frozen || 0) + selectedCard.freeze; } });
      s.towers.forEach(t => { if (dist(t, { x: cx, y: cy }) <= selectedCard.radius && t.owner === 2) t.hp -= selectedCard.dmg; });
      for (let i = 0; i < 12; i++) s.particles.push({ x: cx + (Math.random() - 0.5) * selectedCard.radius * 2, y: cy + (Math.random() - 0.5) * selectedCard.radius * 2, life: 25, color: selectedCard.mapEffect === TERRAIN.LAVA ? "#e74c3c" : selectedCard.mapEffect === TERRAIN.ICE ? "#87ceeb" : selectedCard.mapEffect === TERRAIN.RIVER ? "#1abc9c" : "#f39c12" });
    } else {
      s.units.push({ id: uid(), ...selectedCard, owner: 1, x: cx, y: cy, maxHp: selectedCard.hp, atkCd: 0, frozen: 0, _moved: false });
    }
    s.p1Hand = s.p1Hand.filter(c => c !== selectedCard);
    const d = drawCard(s.p1Hand, s.p1Deck, ALL_PLAYER_CARDS);
    s.p1Hand = d.hand; s.p1Deck = d.deck; setSelectedCard(null);
  };

  const s = getState(); if (!s) return null;
  const timerMin = Math.floor(s.timer / 600), timerSec = Math.floor((s.timer % 600) / 10);
  const p1KA = s.towers.find(t => t.id === "p1-king")?.activated;
  const p2KA = s.towers.find(t => t.id === "p2-king")?.activated;

  // ═══════════════════════════════════════════════════════════
  // JSX UI — Cards use card sprites with emoji fallback
  // ═══════════════════════════════════════════════════════════
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "linear-gradient(135deg, #0a0a1a 0%, #1a1a2e 50%, #16213e 100%)", fontFamily: "'Segoe UI', system-ui, sans-serif", color: "#e0e0e0", padding: 8, boxSizing: "border-box", overflow: "hidden" }}>

      {/* HUD */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: Math.min(COLS * CELL, 396), marginBottom: 4, padding: "4px 0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 11, color: "#e74c3c", fontWeight: 700 }}>AI</span>
          <span style={{ fontSize: 9 }}>{p2KA ? "👑" : "💤"}</span>
          <div style={{ width: 65, height: 6, background: "#333", borderRadius: 3, overflow: "hidden" }}>
            <div style={{ width: `${((s.towers.find(t => t.id === "p2-king")?.hp || 0) / 1680) * 100}%`, height: "100%", background: "#e74c3c", borderRadius: 3, transition: "width 0.2s" }} />
          </div>
        </div>
        <div style={{ background: "rgba(255,255,255,0.08)", borderRadius: 12, padding: "2px 10px", fontWeight: 700, fontSize: 14, letterSpacing: 1, fontVariantNumeric: "tabular-nums", color: s.timer < 600 ? "#e74c3c" : "#ecf0f1" }}>
          {timerMin}:{timerSec.toString().padStart(2, "0")}
          {s.timer < 600 && <span style={{ fontSize: 9, marginLeft: 4, color: "#e74c3c" }}>2X</span>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <div style={{ width: 65, height: 6, background: "#333", borderRadius: 3, overflow: "hidden" }}>
            <div style={{ width: `${((s.towers.find(t => t.id === "p1-king")?.hp || 0) / 1680) * 100}%`, height: "100%", background: "#3498db", borderRadius: 3, transition: "width 0.2s" }} />
          </div>
          <span style={{ fontSize: 9 }}>{p1KA ? "👑" : "💤"}</span>
          <span style={{ fontSize: 11, color: "#3498db", fontWeight: 700 }}>YOU</span>
        </div>
      </div>

      {/* Arena */}
      <div style={{ borderRadius: 8, overflow: "hidden", border: "2px solid rgba(255,255,255,0.1)", boxShadow: "0 0 30px rgba(0,0,0,0.5), inset 0 0 20px rgba(0,0,0,0.3)", position: "relative" }}>
        <canvas ref={canvasRef} width={COLS * CELL} height={ROWS * CELL} onClick={handleCanvasClick} style={{ display: "block", width: Math.min(COLS * CELL, 396), height: "auto", cursor: selectedCard ? "crosshair" : "default" }} />
        {gameOver && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.8)", zIndex: 10 }}>
            <div style={{ fontSize: 28, fontWeight: 900, color: gameOver.includes("You") ? "#f1c40f" : "#e74c3c", textShadow: "0 0 20px rgba(0,0,0,0.8)", marginBottom: 12 }}>{gameOver}</div>
            <button onClick={initGame} style={{ background: "linear-gradient(135deg, #f1c40f, #e67e22)", border: "none", borderRadius: 20, padding: "8px 24px", fontWeight: 700, fontSize: 14, cursor: "pointer", color: "#1a1a2e" }}>Play Again</button>
          </div>
        )}
      </div>

      {/* Elixir */}
      <div style={{ width: Math.min(COLS * CELL, 396), marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 16 }}>💧</span>
        <div style={{ flex: 1, height: 10, background: "#1a1a2e", borderRadius: 6, overflow: "hidden", border: "1px solid rgba(255,255,255,0.1)" }}>
          <div style={{ width: `${(s.elixir[1] / 10) * 100}%`, height: "100%", background: "linear-gradient(90deg, #8e44ad, #c39bd3)", borderRadius: 6, transition: "width 0.15s" }} />
        </div>
        <span style={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: "tabular-nums", minWidth: 20, textAlign: "right" }}>{Math.floor(s.elixir[1])}</span>
      </div>

      {/* Hand — card sprites with emoji fallback */}
      <div style={{ display: "flex", gap: 5, marginTop: 6, flexWrap: "wrap", justifyContent: "center", maxWidth: Math.min(COLS * CELL, 396) }}>
        {s.p1Hand.map((card, i) => {
          const canAfford = Math.floor(s.elixir[1]) >= card.cost;
          const isSel = selectedCard === card;
          const isSp = SPELLS.some(sp => sp.id === card.id);
          const cardSprKey = `card_${card.id}`;
          const hasCardArt = hasSpr(cardSprKey);
          return (
            <button key={card.id + "-" + i} onClick={() => setSelectedCard(isSel ? null : card)} style={{
              background: hasCardArt ? "transparent" : isSel ? "linear-gradient(135deg, #f39c12, #e67e22)" : canAfford ? isSp ? "linear-gradient(135deg, #2c3e50, #34495e)" : "linear-gradient(135deg, #1a3a4a, #2c5f6e)" : "rgba(40,40,60,0.6)",
              border: isSel ? "2px solid #f1c40f" : "1px solid rgba(255,255,255,0.12)", borderRadius: 8,
              padding: hasCardArt ? 0 : "4px 3px", cursor: canAfford ? "pointer" : "not-allowed",
              minWidth: 70, maxWidth: hasCardArt ? 70 : undefined, textAlign: "center", color: canAfford ? "#ecf0f1" : "#666",
              opacity: canAfford ? 1 : 0.5, transition: "all 0.15s",
              transform: isSel ? "scale(1.05) translateY(-2px)" : "none",
              boxShadow: isSel ? "0 4px 15px rgba(243,156,18,0.3)" : "none",
              overflow: "hidden", position: "relative",
            }}>
              {hasCardArt ? (
                <img src={SPRITE_REGISTRY[cardSprKey].img.src} alt={card.name} style={{ width: 70, height: 90, objectFit: "cover", display: "block" }} />
              ) : (
                <>
                  <div style={{ fontSize: 18 }}>{card.emoji}</div>
                  <div style={{ fontSize: 9, fontWeight: 600, lineHeight: 1.1 }}>{card.name}</div>
                </>
              )}
              <div style={{ fontSize: 10, fontWeight: 700, color: "#c39bd3", display: "flex", alignItems: "center", justifyContent: "center", gap: 2, marginTop: 1, ...(hasCardArt ? { position: "absolute", bottom: 2, left: 0, right: 0 } : {}) }}>💧{card.cost}</div>
              {isSel && !hasCardArt && <div style={{ fontSize: 8, color: "#ffeaa7", lineHeight: 1.1, marginTop: 2 }}>{card.desc}</div>}
            </button>
          );
        })}
      </div>

      {/* Controls */}
      <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
        <button onClick={() => { setPaused(p => { pausedRef.current = !p; return !p; }); }} style={{ background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 6, padding: "3px 12px", color: "#aaa", cursor: "pointer", fontSize: 11 }}>
          {paused ? "▶ Resume" : "⏸ Pause"}
        </button>
        <button onClick={initGame} style={{ background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 6, padding: "3px 12px", color: "#aaa", cursor: "pointer", fontSize: 11 }}>🔄 Restart</button>
      </div>
      <div style={{ fontSize: 9, color: "#555", marginTop: 4, textAlign: "center", lineHeight: 1.4 }}>
        {Object.values(SPRITE_REGISTRY).some(s => s.loaded)
          ? `✅ Sprites loaded · `
          : `🎨 No sprites yet (emoji mode) · `
        }
        Terrain ~8s · King 💤→👑
      </div>
    </div>
  );
}
