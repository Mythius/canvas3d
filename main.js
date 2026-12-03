// =============================================================================
// Minimal scene: fly a point around the castle.
//   WASD          move (relative to the camera)
//   Space / Shift up / down
//   Mouse drag    orbit, scroll to zoom
//   Tab           switch between the follow camera and a fixed castle camera
//   F             fullscreen on/off
// (The platformer demo lives in horse_demo.js.)
// =============================================================================

const canvas = document.querySelector("canvas");
const scene = new Scene(canvas);
const camera = new Camera();

// Needs a local server (python3 -m http.server): browsers block fetch() on file://.
loadOBJ("assets/Castle.obj")
  .then((castle) => scene.add(castle))
  .catch((e) => console.warn("Could not load Castle.obj — are you using a local server?", e));

const point = new Point(0, 10, 60); // start in front of the castle
camera.focusPoint = point;
camera.orbitDistance = 25;
camera.orbitalControls(canvas);

// A second, stationary camera that just looks at the castle.
const castleCam = new Camera();
castleCam.focusPoint = new Point(0, 10, 0); // middle of the castle
castleCam.orbitDistance = 110;
castleCam.orbitAngle = 35;
castleCam.updownAngleDegrees = -20;

let activeCam = camera;
function switchCamera() {
  if (activeCam === camera) {
    activeCam = castleCam;
    if (camera._removeControls) camera._removeControls(); // fixed camera: no mouse orbit
  } else {
    activeCam = camera;
    camera.orbitalControls(canvas);
  }
}

const keys = new Set();
addEventListener("keydown", (e) => {
  keys.add(e.code);
  if (e.code === "Space" || e.code === "Tab") e.preventDefault();
  if (e.code === "Tab" && !e.repeat) switchCamera();
  if (e.code === "KeyF" && !e.repeat) scene.toggleFullscreen(); // F = fullscreen on/off
});
addEventListener("keyup", (e) => keys.delete(e.code));
const down = (...codes) => codes.some((c) => keys.has(c));

const SPEED = 20; // units per second

let last = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(1 / 30, (now - last) / 1000)); // never negative
  last = now;

  const f = camera.flatForward, r = camera.flatRight;
  let x = 0, y = 0, z = 0;
  if (down("KeyW")) { x += f.x; z += f.z; }
  if (down("KeyS")) { x -= f.x; z -= f.z; }
  if (down("KeyD")) { x += r.x; z += r.z; }
  if (down("KeyA")) { x -= r.x; z -= r.z; }
  if (down("Space")) y += 1;
  if (down("ShiftLeft", "ShiftRight")) y -= 1;
  const len = Math.hypot(x, y, z) || 1;
  point.x += (x / len) * SPEED * dt;
  point.y += (y / len) * SPEED * dt;
  point.z += (z / len) * SPEED * dt;

  scene.drawFrom(activeCam);

  // Draw the point itself as a dot on top.
  const p = activeCam.project(point, canvas.width, canvas.height);
  if (p) {
    scene.ctx.fillStyle = "#e74c3c";
    scene.ctx.beginPath();
    scene.ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    scene.ctx.fill();
  }

  scene.ctx.fillStyle = "rgba(0,0,0,0.6)";
  scene.ctx.font = "14px system-ui, sans-serif";
  scene.ctx.fillText(activeCam === camera ? "Follow camera (Tab to switch)" : "Castle camera (Tab to switch)", 12, 22);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
