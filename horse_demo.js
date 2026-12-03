// =============================================================================
// Demo: a tiny 3D platformer built on 3d.js
//   WASD / arrow keys  move (relative to the camera)
//   Space              jump
//   Mouse drag         orbit the camera, scroll to zoom
//   F                  fullscreen on/off
// =============================================================================

const canvas = document.querySelector("canvas");
const scene = new Scene(canvas);
const camera = new Camera();

// ---- level ------------------------------------------------------------------
const grass = {
  fill: "#6bbf59",
  fill2: "#5fb04e",
  thickness: 0.6,
  sideFill: "#8b5a2b",
};
const stone = {
  fill: "#b8b8c8",
  fill2: "#a8a8ba",
  thickness: 0.4,
  sideFill: "#77778a",
};

const platforms = [
  new Platform({ position: [0, 0, 0], width: 10, depth: 10, ...grass }),
  new Platform({ position: [0, 1, -9], width: 4, depth: 4, ...stone }),
  new Platform({ position: [5, 2, -14], width: 3, depth: 3, ...stone }),
  new Platform({ position: [11, 3, -14], width: 3, depth: 3, ...stone }),
  new Platform({ position: [11, 4, -8], width: 4, depth: 3, ...stone }),
  new Platform({ position: [11, 5, -1], width: 3, depth: 3, ...stone }), // moves (below)
  new Platform({ position: [11, 6, 6], width: 6, depth: 6, ...grass }),
  new Platform({
    position: [11, 8, 12],
    width: 2,
    depth: 2,
    fill: "gold",
    fill2: "#f5c400",
    thickness: 0.3,
    sideFill: "#b8860b",
  }),
];
scene.add(...platforms);

const mover = platforms[5];
const moverStart = mover.position.clone();
const goal = platforms[platforms.length - 1];

let castle;
loadOBJ("assets/Castle.obj").then((m) => {
  castle = m;
  castle.position.set(100, 0, -5);
  scene.add(castle);
});

// ---- player -----------------------------------------------------------------
// The player is a small physics object. `model` is only how it looks: it
// starts as a box and becomes the horse once Horse.obj has loaded. (If the
// model can't load, e.g. no local server, you still get a playable box.)
// Models need a local server (see README): browsers block fetch() on file://.
const SPAWN = new Point(0, 0, 2); // where the player's FEET start

const player = {
  position: new Point(SPAWN.x, SPAWN.y + 0.5, SPAWN.z), // middle of the body
  halfHeight: 0.5, // distance from position down to the feet
  footRadius: 0.4, // how far past a platform edge you can still stand
  model: new Box({ width: 1, height: 1, depth: 1, fill: "#e74c3c", stroke: "rgba(0,0,0,0.35)" }),
  modelFacing: 0, // which way the model's nose points: 0 = +Z, 90 = +X
  heading: 0, // direction the player currently faces, in degrees (0 = +Z)
  targetHeading: 0, // direction it's turning toward
};
player.model.position = player.position; // same Point object → model follows
scene.add(player.model);

/** Swap in a new look for the player, scaled to `height` units tall. */
function setPlayerModel(mesh, { height, facing = 0 }) {
  mesh.recenter("center");
  const size = mesh.localBounds().size;
  const s = height / size.y;
  mesh.scale.set(s, s, s);

  const feet = player.position.y - player.halfHeight;
  player.halfHeight = height / 2;
  player.position.y = feet + player.halfHeight; // keep the feet where they were
  player.footRadius = (Math.min(size.x, size.z) * s) / 2;
  player.modelFacing = facing;

  scene.remove(player.model);
  mesh.position = player.position;
  mesh.rotation.y = player.model.rotation.y;
  player.model = mesh;
  scene.add(mesh);
}

loadOBJ("assets/Horse.obj", { stroke: false })
  .then((horse) => setPlayerModel(horse, { height: 2, facing: 90 })) // nose points +X in Blender
  .catch((e) =>
    console.warn("Could not load Horse.obj — are you using a local server?", e),
  );

const velocity = new Point(0, 0, 0);
let ground = null; // the platform we're standing on, or null in the air

// ---- camera -----------------------------------------------------------------
camera.focusPoint = player.position; // same object → follows automatically
camera.orbitDistance = 14;
camera.updownAngleDegrees = -25;
camera.orbitalControls(canvas);

// ---- input ------------------------------------------------------------------
const keys = new Set();
addEventListener("keydown", (e) => {
  keys.add(e.code);
  if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
  if (e.code === "KeyF" && !e.repeat) scene.toggleFullscreen(); // F = fullscreen on/off
});
addEventListener("keyup", (e) => keys.delete(e.code));
const down = (...codes) => codes.some((c) => keys.has(c));

// ---- game logic -------------------------------------------------------------
const SPEED = 6;
const JUMP = 14;
const GRAVITY = 28;
const TURN_SPEED = 12; // how quickly the player turns to face where it walks (higher = snappier)
let time = 0;
let won = false;

// Is the player's footprint over this platform?
function over(platform, x, z) {
  const b = platform.bounds,
    m = player.footRadius;
  return x > b.minX - m && x < b.maxX + m && z > b.minZ - m && z < b.maxZ + m;
}

function update(dt) {
  time += dt;
  const pos = player.position;

  // Moving platform; it carries the player if they're standing on it.
  const oldX = mover.position.x;
  mover.position.x = moverStart.x + Math.sin(time * 1.2) * 3;
  if (ground === mover) pos.x += mover.position.x - oldX;

  // Walk relative to where the camera is looking.
  const f = camera.flatForward,
    r = camera.flatRight;
  let mx = 0,
    mz = 0;
  if (down("KeyW", "ArrowUp")) {
    mx += f.x;
    mz += f.z;
  }
  if (down("KeyS", "ArrowDown")) {
    mx -= f.x;
    mz -= f.z;
  }
  if (down("KeyD", "ArrowRight")) {
    mx += r.x;
    mz += r.z;
  }
  if (down("KeyA", "ArrowLeft")) {
    mx -= r.x;
    mz -= r.z;
  }
  const len = Math.hypot(mx, mz);
  if (len > 0) {
    velocity.x = (mx / len) * SPEED;
    velocity.z = (mz / len) * SPEED;
    player.targetHeading = Math.atan2(mx, mz) / DEG;
  } else {
    velocity.x = velocity.z = 0;
  }

  // Turn smoothly toward the target heading, the short way around (-180..180).
  const diff = ((((player.targetHeading - player.heading) % 360) + 540) % 360) - 180;
  player.heading += diff * (1 - Math.exp(-TURN_SPEED * dt));
  // modelFacing corrects for which way the model points in Blender.
  player.model.rotation.y = player.heading - player.modelFacing;

  if (ground && down("Space")) velocity.y = JUMP;
  velocity.y -= GRAVITY * dt;

  const HALF = player.halfHeight;
  const oldFeet = pos.y - HALF;
  pos.x += velocity.x * dt;
  pos.y += velocity.y * dt;
  pos.z += velocity.z * dt;
  const feet = pos.y - HALF;

  // Land on a platform top when falling through it.
  ground = null;
  if (velocity.y <= 0) {
    for (const p of platforms) {
      const top = p.position.y;
      if (over(p, pos.x, pos.z) && oldFeet >= top - 0.01 && feet <= top) {
        pos.y = top + HALF;
        velocity.y = 0;
        ground = p;
        break;
      }
    }
  }

  if (ground === goal) won = true;

  if (pos.y < -25) {
    // fell off the world
    pos.set(SPAWN.x, SPAWN.y + player.halfHeight, SPAWN.z);
    velocity.set(0, 0, 0);
  }
}

// A simple blob shadow under the player, drawn with the pen API.
function drawShadow() {
  const pos = player.position,
    feet = pos.y - player.halfHeight;
  let below = null;
  for (const p of platforms) {
    if (
      over(p, pos.x, pos.z) &&
      p.position.y <= feet + 0.01 &&
      (!below || p.position.y > below.position.y)
    )
      below = p;
  }
  if (!below) return;
  const y = below.position.y + 0.01;
  const height = feet - below.position.y;
  const s = player.footRadius * 1.3 * Math.max(0.3, 1 - height / 10);

  scene.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    scene.lineTo(pos.x + Math.cos(a) * s, y, pos.z + Math.sin(a) * s);
  }
  scene.closePath();
  scene.fill({ fill: "rgba(0,0,0,0.3)", shade: false, depthBias: -0.4 });
}

function drawHud() {
  const ctx = scene.ctx;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.font = "14px system-ui, sans-serif";
  ctx.fillText(
    "WASD / arrows: move   Space: jump   Drag: orbit   Scroll: zoom",
    12,
    22,
  );

  // camera.project lets you pin 2D things to 3D positions.
  const label = camera.project(
    goal.position.add(new Point(0, 1.5, 0)),
    canvas.width,
    canvas.height,
  );
  if (label && !won) {
    ctx.fillStyle = "#333";
    ctx.font = "bold 16px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("GOAL", label.x, label.y);
    ctx.textAlign = "start";
  }
  if (won) {
    ctx.fillStyle = "#222";
    ctx.font = "bold 40px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("You made it!", canvas.width / 2, 80);
    ctx.textAlign = "start";
  }
}

// ---- main loop --------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(1 / 30, (now - last) / 1000)); // never negative
  last = now;

  update(dt);
  drawShadow();
  scene.drawFrom(camera);
  drawHud();

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
