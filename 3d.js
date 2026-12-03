// =============================================================================
// canvas3d — a tiny 3D renderer on top of the plain Canvas 2D API.
//
// Coordinate system: right-handed, Y is UP.  +X is right, +Z points "toward"
// the camera when orbitAngle = 0.  All angles in the public API are DEGREES.
//
// How it draws: every shape is broken into flat faces (polygons) or line
// segments, projected to the screen, sorted back-to-front by depth
// ("painter's algorithm") and filled with ctx.fill().  No z-buffer, so very
// large polygons can sort wrong — that's why Platform splits itself into tiles.
// =============================================================================

const DEG = Math.PI / 180;

// -----------------------------------------------------------------------------
// Point — a 3D point / vector.
// Math helpers (add, sub, scale, ...) return NEW points; set/copy mutate.
// -----------------------------------------------------------------------------
class Point {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  /** Accepts a Point, {x,y,z}, [x,y,z] or (x, y, z) and returns a new Point. */
  static from(x, y, z) {
    if (Array.isArray(x)) return new Point(x[0], x[1], x[2]);
    if (x && typeof x === "object") return new Point(x.x, x.y, x.z);
    return new Point(x, y, z);
  }

  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(p) { this.x = p.x; this.y = p.y; this.z = p.z; return this; }
  clone() { return new Point(this.x, this.y, this.z); }

  add(p) { return new Point(this.x + p.x, this.y + p.y, this.z + p.z); }
  sub(p) { return new Point(this.x - p.x, this.y - p.y, this.z - p.z); }
  scale(s) { return new Point(this.x * s, this.y * s, this.z * s); }
  dot(p) { return this.x * p.x + this.y * p.y + this.z * p.z; }
  cross(p) {
    return new Point(
      this.y * p.z - this.z * p.y,
      this.z * p.x - this.x * p.z,
      this.x * p.y - this.y * p.x
    );
  }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() { const l = this.length() || 1; return this.scale(1 / l); }
  lerp(p, t) {
    return new Point(this.x + (p.x - this.x) * t, this.y + (p.y - this.y) * t, this.z + (p.z - this.z) * t);
  }
}

// -----------------------------------------------------------------------------
// Camera — orbits around focusPoint.
//
//   camera.focusPoint = player.position;   // follow the player (same object, so
//                                          // it tracks automatically)
//   camera.orbitalControls(canvas);        // drag to orbit, wheel to zoom
// -----------------------------------------------------------------------------
class Camera {
  constructor() {
    this.focusPoint = new Point(0, 0, 0);

    // 0 = level with the focus point (viewing it straight on), negative =
    // looking DOWN at it (camera above), positive = looking UP at it.
    // Clamped to ±89.9 so the camera never flips over the top.
    this.updownAngleDegrees = -30;

    this.fov = 60;            // vertical field of view in degrees
    this.orbitDistance = 15;  // radius of the orbit circle around focusPoint
    this.orbitAngle = 0;      // degrees around the Y axis; 0 = camera sits on the +Z side
    this.rotation = 0;        // roll in degrees (180 = upside down)
    this.near = 0.05;         // anything closer than this to the camera gets clipped

    // Computed by update(): world position + orientation vectors.
    this.position = new Point();
    this.forward = new Point(0, 0, -1);
    this.right = new Point(1, 0, 0);
    this.up = new Point(0, 1, 0);
    this.update();
  }

  /** Recomputes position/orientation from the orbit parameters. Called by Scene.drawFrom. */
  update() {
    const pitch = Math.max(-89.9, Math.min(89.9, this.updownAngleDegrees)) * DEG;
    const yaw = this.orbitAngle * DEG;
    const f = this.focusPoint;
    const d = this.orbitDistance;

    this.position.set(
      f.x + Math.sin(yaw) * Math.cos(pitch) * d,
      f.y - Math.sin(pitch) * d,
      f.z + Math.cos(yaw) * Math.cos(pitch) * d
    );

    const forward = new Point(f.x, f.y, f.z).sub(this.position).normalize();
    let right = forward.cross(new Point(0, 1, 0)).normalize();
    let up = right.cross(forward);

    if (this.rotation) {
      const r = this.rotation * DEG, c = Math.cos(r), s = Math.sin(r);
      const r2 = right.scale(c).add(up.scale(s));
      up = up.scale(c).sub(right.scale(s));
      right = r2;
    }
    this.forward = forward;
    this.right = right;
    this.up = up;
  }

  /** Focal length in pixels for a canvas of the given height. */
  focalLength(height) {
    return (height / 2) / Math.tan((this.fov * DEG) / 2);
  }

  /**
   * Projects a world point to screen pixels. Returns {x, y, depth} or null if
   * the point is behind the camera. Handy for drawing 2D labels over 3D things.
   */
  project(p, width, height) {
    const dx = p.x - this.position.x, dy = p.y - this.position.y, dz = p.z - this.position.z;
    const z = dx * this.forward.x + dy * this.forward.y + dz * this.forward.z;
    if (z < this.near) return null;
    const x = dx * this.right.x + dy * this.right.y + dz * this.right.z;
    const y = dx * this.up.x + dy * this.up.y + dz * this.up.z;
    const fl = this.focalLength(height);
    return { x: width / 2 + (x * fl) / z, y: height / 2 - (y * fl) / z, depth: z };
  }

  /** The camera's forward direction flattened onto the ground (for WASD movement). */
  get flatForward() {
    const yaw = this.orbitAngle * DEG;
    return new Point(-Math.sin(yaw), 0, -Math.cos(yaw));
  }

  /** The camera's right direction flattened onto the ground. */
  get flatRight() {
    const yaw = this.orbitAngle * DEG;
    return new Point(Math.cos(yaw), 0, -Math.sin(yaw));
  }

  /**
   * Mouse/touch orbit controls around the current focusPoint:
   *   drag left/right → orbitAngle, drag up/down → updownAngleDegrees,
   *   scroll → orbitDistance.
   * Returns a function that removes the controls. Calling again replaces them.
   */
  orbitalControls(canvas, options = {}) {
    const {
      rotateSpeed = 0.3,  // degrees per pixel dragged
      zoomSpeed = 0.001,
      minDistance = 2,
      maxDistance = 500,
      minAngle = -89,     // limits for updownAngleDegrees
      maxAngle = 89,
      button = 0,         // 0 = left, 1 = middle, 2 = right mouse button
    } = options;

    if (this._removeControls) this._removeControls();
    if (!canvas) canvas = document.querySelector("canvas");

    let dragging = false, lastX = 0, lastY = 0;

    const onDown = (e) => {
      if (e.pointerType === "mouse" && e.button !== button) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    };
    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.orbitAngle -= dx * rotateSpeed;
      this.updownAngleDegrees = Math.max(minAngle, Math.min(maxAngle, this.updownAngleDegrees - dy * rotateSpeed));
    };
    const onUp = (e) => {
      dragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor = "grab";
    };
    const onWheel = (e) => {
      e.preventDefault();
      this.orbitDistance = Math.max(minDistance, Math.min(maxDistance, this.orbitDistance * Math.exp(e.deltaY * zoomSpeed)));
    };
    const onContextMenu = (e) => { if (button === 2) e.preventDefault(); };

    canvas.style.cursor = "grab";
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);

    this._removeControls = () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.style.cursor = "";
      this._removeControls = null;
    };
    return this._removeControls;
  }
}

// -----------------------------------------------------------------------------
// Styles. Every shape accepts a style object (or just a fill color string):
//   fill        CSS color or null
//   stroke      CSS color or null (outline)
//   lineWidth   outline width in px
//   cull        true = hide the face when seen from behind (solid objects)
//   shade       false = ignore scene lighting for this shape
//   depthBias   draw as if this many units closer to the camera (decals, shadows)
// -----------------------------------------------------------------------------
function normalizeStyle(style, defaults = {}) {
  if (typeof style === "string") style = { fill: style };
  return Object.assign(
    { fill: null, stroke: null, lineWidth: 1, cull: false, shade: true, depthBias: 0 },
    defaults,
    style || {}
  );
}

// -----------------------------------------------------------------------------
// Polygon — a flat face given by world-space points (3 or more, coplanar).
// -----------------------------------------------------------------------------
class Polygon {
  constructor(points, style) {
    this.points = points.map((p) => Point.from(p));
    this.style = normalizeStyle(style, { fill: "#888" });
    this.visible = true;
  }
  getFaces() {
    return [{ points: this.points, style: this.style, closed: true }];
  }
}

// -----------------------------------------------------------------------------
// Line — a single 3D line segment.
// -----------------------------------------------------------------------------
class Line {
  constructor(a, b, style) {
    this.a = Point.from(a);
    this.b = Point.from(b);
    this.style = normalizeStyle(typeof style === "string" ? { stroke: style } : style, { stroke: "#000" });
    this.visible = true;
  }
  getFaces() {
    return [{ points: [this.a, this.b], style: this.style, closed: false }];
  }
}

// -----------------------------------------------------------------------------
// Mesh — a list of faces in LOCAL coordinates plus position/rotation/scale.
// Box and Platform are meshes; in phase 2 an STL/OBJ loader will produce one.
//
//   mesh.faces = [{ points: [Point...], style: {...} (optional per-face) }]
// -----------------------------------------------------------------------------
class Mesh {
  constructor(faces = [], style) {
    this.faces = faces;
    this.style = normalizeStyle(style, { fill: "#888" });
    this.position = new Point(0, 0, 0);
    this.rotation = new Point(0, 0, 0); // degrees around X, then Y, then Z
    this.scale = new Point(1, 1, 1);
    this.visible = true;
  }

  /** World-space axis-aligned bounding box: { min: Point, max: Point }. */
  getBoundingBox() {
    const min = new Point(Infinity, Infinity, Infinity), max = new Point(-Infinity, -Infinity, -Infinity);
    for (const f of this.getFaces()) {
      for (const p of f.points) {
        min.set(Math.min(min.x, p.x), Math.min(min.y, p.y), Math.min(min.z, p.z));
        max.set(Math.max(max.x, p.x), Math.max(max.y, p.y), Math.max(max.z, p.z));
      }
    }
    return { min, max };
  }

  /** Bounding box of the LOCAL geometry (before position/rotation/scale). */
  localBounds() {
    const min = new Point(Infinity, Infinity, Infinity), max = new Point(-Infinity, -Infinity, -Infinity);
    for (const f of this.faces) {
      for (const p of f.points) {
        min.set(Math.min(min.x, p.x), Math.min(min.y, p.y), Math.min(min.z, p.z));
        max.set(Math.max(max.x, p.x), Math.max(max.y, p.y), Math.max(max.z, p.z));
      }
    }
    return { min, max, size: max.sub(min) };
  }

  /**
   * Moves the local geometry so position becomes a sensible anchor:
   * centered in x/z, and at the "center" or "bottom" of the model in y.
   * Handy for models whose Blender origin is somewhere random. Returns this.
   */
  recenter(anchor = "center") {
    const { min, max } = this.localBounds();
    const off = new Point(
      (min.x + max.x) / 2,
      anchor === "bottom" ? min.y : (min.y + max.y) / 2,
      (min.z + max.z) / 2
    );
    const moved = new Set(); // points may be shared between faces
    for (const f of this.faces) {
      for (const p of f.points) {
        if (moved.has(p)) continue;
        moved.add(p);
        p.x -= off.x; p.y -= off.y; p.z -= off.z;
      }
    }
    return this;
  }

  /** Adds a face from local-space points. Returns the face so you can style it. */
  addFace(points, style) {
    const face = { points: points.map((p) => Point.from(p)) };
    if (style) face.style = normalizeStyle(style, this.style);
    this.faces.push(face);
    return face;
  }

  getFaces() {
    const { position: P, rotation: R, scale: S } = this;
    const cx = Math.cos(R.x * DEG), sx = Math.sin(R.x * DEG);
    const cy = Math.cos(R.y * DEG), sy = Math.sin(R.y * DEG);
    const cz = Math.cos(R.z * DEG), sz = Math.sin(R.z * DEG);
    const rotated = R.x || R.y || R.z;

    const toWorld = (p) => {
      let x = p.x * S.x, y = p.y * S.y, z = p.z * S.z;
      if (rotated) {
        let t;
        t = y * cx - z * sx; z = y * sx + z * cx; y = t;   // around X
        t = x * cy + z * sy; z = -x * sy + z * cy; x = t;  // around Y
        t = x * cz - y * sz; y = x * sz + y * cz; x = t;   // around Z
      }
      return new Point(x + P.x, y + P.y, z + P.z);
    };

    return this.faces.map((f) => ({
      points: f.points.map(toWorld),
      style: f.style || this.style,
      closed: f.points.length > 2,
    }));
  }
}

// Splits quad a-b-c-d (in order) into an nu × nv grid of smaller quads,
// keeping the same winding.
function subdivideQuad(a, b, c, d, nu, nv) {
  const out = [];
  const at = (u, v) => a.lerp(d, u).lerp(b.lerp(c, u), v);
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u0 = i / nu, u1 = (i + 1) / nu, v0 = j / nv, v1 = (j + 1) / nv;
      out.push({ points: [at(u0, v0), at(u0, v1), at(u1, v1), at(u1, v0)], i, j });
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Box — a solid box centered on its position.
//   new Box({ position: [0, 1, 0], width: 1, height: 1, depth: 1, fill: "tomato" })
// -----------------------------------------------------------------------------
class Box extends Mesh {
  constructor({ position = [0, 0, 0], width = 1, height = 1, depth = 1, ...style } = {}) {
    super([], normalizeStyle(style, { fill: "#e74c3c", cull: true }));
    this.position = Point.from(position);
    this.width = width;
    this.height = height;
    this.depth = depth;

    const x = width / 2, y = height / 2, z = depth / 2;
    // Each face is wound counter-clockwise when seen from outside (needed for culling).
    const q = (...pts) => this.faces.push({ points: pts.map((p) => new Point(p[0] * x, p[1] * y, p[2] * z)) });
    q([-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]);     // top
    q([-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]); // bottom
    q([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]);     // front (+z)
    q([1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]); // back (-z)
    q([1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]);     // right (+x)
    q([-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]); // left (-x)
  }
}

// -----------------------------------------------------------------------------
// Platform — a flat horizontal rectangle whose TOP surface is at position.y,
// centered on position.x / position.z. Split into tiles (tileSize) so depth
// sorting works.
//
//   new Platform({ position: [0, 0, 0], width: 10, depth: 6, fill: "#4a7",
//                  fill2: "#396", thickness: 0.5, sideFill: "#2a5" })
//
// fill2 → checkerboard. thickness > 0 → adds side walls so it looks like a slab
// (thickness 0 = a pure 2D plane floating in space).
// -----------------------------------------------------------------------------
class Platform extends Mesh {
  constructor({
    position = [0, 0, 0], width = 4, depth = 4, tileSize = 1,
    fill2 = null, thickness = 0, sideFill = null, ...style
  } = {}) {
    // depthBias -0.75: platforms sort slightly *behind* things standing on them,
    // which hides the classic painter's-algorithm glitch at the player's feet.
    super([], normalizeStyle(style, { fill: "#5a8", depthBias: -0.75 }));
    this.position = Point.from(position);
    this.width = width;
    this.depth = depth;

    const hx = width / 2, hz = depth / 2;
    const nx = Math.max(1, Math.round(width / tileSize));
    const nz = Math.max(1, Math.round(depth / tileSize));
    const altStyle = fill2 ? normalizeStyle({ ...this.style, fill: fill2 }) : null;

    // Top surface, counter-clockwise when seen from above.
    const top = subdivideQuad(
      new Point(-hx, 0, -hz), new Point(-hx, 0, hz), new Point(hx, 0, hz), new Point(hx, 0, -hz), nx, nz
    );
    for (const t of top) {
      const face = { points: t.points };
      if (altStyle && (t.i + t.j) % 2) face.style = altStyle;
      this.faces.push(face);
    }

    if (thickness > 0) {
      const sideStyle = normalizeStyle({ ...this.style, fill: sideFill || this.style.fill, cull: true });
      const b = -thickness;
      // Side wall from bottom edge a→c (seen from outside, a is bottom-left).
      const side = (ax, az, cx, cz, length) => {
        const n = Math.max(1, Math.round(length / tileSize));
        const quads = subdivideQuad(
          new Point(ax, b, az), new Point(cx, b, cz), new Point(cx, 0, cz), new Point(ax, 0, az), 1, n
        );
        for (const s of quads) this.faces.push({ points: s.points, style: sideStyle });
      };
      side(-hx, hz, hx, hz, width);    // front (+z)
      side(hx, -hz, -hx, -hz, width);  // back (-z)
      side(hx, hz, hx, -hz, depth);    // right (+x)
      side(-hx, -hz, -hx, hz, depth);  // left (-x)
      this.faces.push({ // bottom
        points: [new Point(-hx, b, -hz), new Point(hx, b, -hz), new Point(hx, b, hz), new Point(-hx, b, hz)],
        style: sideStyle,
      });
    }
  }

  /** Axis-aligned bounds of the top surface, for collision. (Ignores rotation.) */
  get bounds() {
    const p = this.position;
    return {
      minX: p.x - this.width / 2, maxX: p.x + this.width / 2,
      minZ: p.z - this.depth / 2, maxZ: p.z + this.depth / 2,
      top: p.y,
    };
  }

  /** True if (x, z) is directly above/below the platform's top surface. */
  contains(x, z) {
    const b = this.bounds;
    return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
  }
}

// -----------------------------------------------------------------------------
// Color helper (for shading). Any CSS color works.
// -----------------------------------------------------------------------------
const _colorCache = new Map();
let _colorCtx = null;
function parseColor(css) {
  let c = _colorCache.get(css);
  if (c) return c;
  if (!_colorCtx) _colorCtx = document.createElement("canvas").getContext("2d");
  _colorCtx.fillStyle = "#000";
  _colorCtx.fillStyle = css; // browser normalizes to "#rrggbb" or "rgba(r, g, b, a)"
  const s = _colorCtx.fillStyle;
  if (s[0] === "#") {
    c = { r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16), a: 1 };
  } else {
    const m = s.match(/[\d.]+/g).map(Number);
    c = { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 };
  }
  _colorCache.set(css, c);
  return c;
}

// -----------------------------------------------------------------------------
// Scene — holds shapes and draws them from a camera.
//
// Retained mode:  scene.add(new Platform({...}))   — drawn every frame
// Pen mode:       scene.beginPath(); scene.moveTo(0,0,0); scene.lineTo(1,0,0);
//                 scene.lineTo(1,1,0); scene.closePath(); scene.fill("red");
//                 — like ctx; drawn on the NEXT drawFrom() call, then forgotten,
//                 so call it every frame (good for things that change).
// -----------------------------------------------------------------------------
class Scene {
  constructor(canvas) {
    this.canvas = canvas || document.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.thingsToDraw = [];

    this.background = "#87ceeb";       // null = transparent
    this.shading = true;               // simple directional light; false = flat colors
    this.lightDirection = new Point(0.5, 1, 0.3).normalize(); // points TOWARD the light
    this.ambient = 0.5;                // brightness of faces facing away from the light
    this.fixSeams = true;              // hides hairline gaps between neighboring tiles

    this._frameFaces = [];  // pen-mode shapes for the next frame
    this._subpaths = [];
    this._current = null;
  }

  add(...things) { this.thingsToDraw.push(...things); return things[0]; }
  remove(thing) {
    const i = this.thingsToDraw.indexOf(thing);
    if (i >= 0) this.thingsToDraw.splice(i, 1);
  }
  clear() { this.thingsToDraw.length = 0; }

  /** Same as camera.orbitalControls(scene.canvas, options). */
  orbitalControls(camera, options) {
    return camera.orbitalControls(this.canvas, options);
  }

  // ---- pen API -------------------------------------------------------------
  beginPath() { this._subpaths = []; this._current = null; }
  moveTo(x, y, z) {
    this._current = [Point.from(x, y, z)];
    this._subpaths.push(this._current);
  }
  lineTo(x, y, z) {
    if (!this._current) return this.moveTo(x, y, z);
    this._current.push(Point.from(x, y, z));
  }
  closePath() { if (this._current) this._current.closed = true; }

  /** Fills every subpath (≥3 points) of the current path. style: color or style object. */
  fill(style) {
    const s = normalizeStyle(style);
    if (!s.fill) s.fill = "#000";
    for (const sp of this._subpaths) {
      if (sp.length >= 3) this._frameFaces.push({ points: sp.slice(), style: s, closed: true });
    }
  }

  /** Outlines every subpath of the current path. style: color or style object. */
  stroke(style) {
    const s = normalizeStyle(typeof style === "string" ? { stroke: style } : style, { stroke: "#000" });
    for (const sp of this._subpaths) {
      const n = sp.length;
      const segs = sp.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        this._frameFaces.push({ points: [sp[i], sp[(i + 1) % n]], style: s, closed: false });
      }
    }
  }

  // ---- rendering -----------------------------------------------------------
  drawFrom(camera) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    camera.update();

    if (this.background) {
      ctx.fillStyle = this.background;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.clearRect(0, 0, W, H);
    }

    const faces = [];
    for (const thing of this.thingsToDraw) {
      if (thing.visible === false) continue;
      for (const f of thing.getFaces()) faces.push(f);
    }
    for (const f of this._frameFaces) faces.push(f);
    this._frameFaces = [];

    const camPos = camera.position, R = camera.right, U = camera.up, F = camera.forward;
    const near = camera.near, fl = camera.focalLength(H), cx = W / 2, cy = H / 2;
    const L = this.lightDirection;
    const drawList = [];

    for (const face of faces) {
      const pts = face.points, style = face.style, n = pts.length;
      if (n < 2) continue;

      // Normal (Newell's method) — needed for culling and shading.
      let normal = null;
      if (face.closed && (style.cull || (this.shading && style.shade))) {
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < n; i++) {
          const a = pts[i], b = pts[(i + 1) % n];
          nx += (a.y - b.y) * (a.z + b.z);
          ny += (a.z - b.z) * (a.x + b.x);
          nz += (a.x - b.x) * (a.y + b.y);
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        normal = { x: nx / len, y: ny / len, z: nz / len };
        if (style.cull) {
          const p = pts[0];
          if ((camPos.x - p.x) * normal.x + (camPos.y - p.y) * normal.y + (camPos.z - p.z) * normal.z <= 0) continue;
        }
      }

      // World → camera space.
      let cam = new Array(n), zSum = 0, behind = 0;
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const dx = p.x - camPos.x, dy = p.y - camPos.y, dz = p.z - camPos.z;
        const z = dx * F.x + dy * F.y + dz * F.z;
        cam[i] = { x: dx * R.x + dy * R.y + dz * R.z, y: dx * U.x + dy * U.y + dz * U.z, z };
        zSum += z;
        if (z < near) behind++;
      }
      if (behind === n) continue;
      if (behind) cam = clipNear(cam, near, face.closed);
      if (cam.length < 2) continue;

      // Camera space → screen.
      const screen = new Array(cam.length);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < cam.length; i++) {
        const c = cam[i];
        const x = cx + (c.x * fl) / c.z, y = cy - (c.y * fl) / c.z;
        screen[i] = { x, y };
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (maxX < 0 || minX > W || maxY < 0 || minY > H) continue; // off screen

      let fill = style.fill;
      if (fill && normal && this.shading && style.shade) {
        const c = parseColor(fill);
        let d = normal.x * L.x + normal.y * L.y + normal.z * L.z;
        d = style.cull ? Math.max(0, d) : Math.abs(d);
        const k = this.ambient + (1 - this.ambient) * d;
        fill = `rgba(${(c.r * k) | 0},${(c.g * k) | 0},${(c.b * k) | 0},${c.a})`;
      }

      drawList.push({ screen, key: zSum / n - style.depthBias, fill, style, closed: face.closed });
    }

    // Painter's algorithm: draw far things first, near things on top.
    drawList.sort((a, b) => b.key - a.key);

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const d of drawList) {
      const s = d.screen;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
      if (d.closed) {
        ctx.closePath();
        if (d.fill) {
          ctx.fillStyle = d.fill;
          ctx.fill();
          if (this.fixSeams && !d.style.stroke && parseColor(d.style.fill).a === 1) {
            ctx.strokeStyle = d.fill;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
      if (d.style.stroke) {
        ctx.strokeStyle = d.style.stroke;
        ctx.lineWidth = d.style.lineWidth;
        ctx.stroke();
      }
    }
  }
}

// Clips camera-space points against the near plane (keeps z >= near).
function clipNear(pts, near, closed) {
  const cut = (a, b) => {
    const t = (near - a.z) / (b.z - a.z);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: near };
  };
  if (!closed) {
    let [a, b] = pts;
    if (a.z < near) a = cut(a, b);
    if (b.z < near) b = cut(b, a);
    return [a, b];
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const aIn = a.z >= near, bIn = b.z >= near;
    if (aIn) out.push(a);
    if (aIn !== bIn) out.push(cut(a, b));
  }
  return out;
}

// =============================================================================
// OBJ loading (+ MTL colors). Blender: File ▸ Export ▸ Wavefront (.obj).
//
//   const model = await loadOBJ("Test.obj");   // also loads the .mtl it names
//   model.position.set(0, 1, 0);
//   scene.add(model);
//
// Colors come from, in order: the material's Base Color (MTL "Kd"), Blender
// vertex colors ("v x y z r g b", export with Geometry ▸ Colors), or options.fill.
//
// NOTE: browsers block fetch() from file:// pages, so serve the folder:
//   python3 -m http.server   → open http://localhost:8000
// (or use VS Code's "Live Server" extension). parseOBJ() works without a server.
// =============================================================================

/**
 * Loads an .obj (and its .mtl) and returns a Mesh.
 * options: fill, stroke, lineWidth, cull, shade (default style for the model),
 *          flip (reverse face winding — for inside-out exports),
 *          loadMaterials (default true),
 *          linearColors (default true: treat MTL colors as Blender's linear values).
 */
async function loadOBJ(url, options = {}) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`loadOBJ: could not load ${url} (${res.status})`);
  const text = await res.text();

  let materials = {};
  const mtlName = (text.match(/^mtllib\s+(.+)$/m) || [])[1];
  if (mtlName && options.loadMaterials !== false) {
    const mtlUrl = new URL(mtlName.trim(), new URL(url, location.href)).href;
    try {
      const mtlRes = await fetch(mtlUrl);
      if (mtlRes.ok) materials = parseMTL(await mtlRes.text(), { linear: options.linearColors !== false });
    } catch (e) {
      console.warn(`loadOBJ: could not load material file ${mtlUrl}`, e);
    }
  }
  return parseOBJ(text, materials, options);
}

/**
 * Parses .mtl text into { materialName: { fill, image } }.
 * Blender writes Kd in *linear* color, so by default it's converted to sRGB to
 * match the color you picked in Blender. Pass { linear: false } to use it raw.
 */
function parseMTL(text, { linear = true } = {}) {
  const materials = {};
  let current = null;
  const toSRGB = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const to255 = (v) => {
    let c = Math.min(1, Math.max(0, Number(v)));
    if (linear) c = toSRGB(c);
    return Math.round(c * 255);
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const [key, ...rest] = line.split(/\s+/);
    if (key === "newmtl") {
      current = materials[rest.join(" ")] = { r: 200, g: 200, b: 200, a: 1, image: null };
    } else if (!current) {
      continue;
    } else if (key === "Kd") {
      [current.r, current.g, current.b] = rest.slice(0, 3).map(to255);
    } else if (key === "d") {
      current.a = Number(rest[0]);
    } else if (key === "Tr") {
      current.a = 1 - Number(rest[0]);
    } else if (key === "map_Kd") {
      current.image = rest[rest.length - 1]; // texture file name, for phase 2
    }
  }
  for (const m of Object.values(materials)) m.fill = `rgba(${m.r},${m.g},${m.b},${m.a})`;
  return materials;
}

/** Parses .obj text into a Mesh. materials comes from parseMTL (optional). */
function parseOBJ(text, materials = {}, options = {}) {
  const { flip = false, loadMaterials, linearColors, ...style } = options;
  const mesh = new Mesh([], normalizeStyle(style, { fill: "#aaa", cull: false }));
  const verts = [], colors = [], uvs = [];
  const styleCache = {};
  let material = null;

  const index = (i, length) => (i < 0 ? length + i : i - 1); // OBJ is 1-based; negatives count back

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const parts = line.split(/\s+/);
    const key = parts[0];

    if (key === "v") {
      verts.push(new Point(+parts[1], +parts[2], +parts[3]));
      colors.push(parts.length >= 7 ? [+parts[4], +parts[5], +parts[6]] : null);
    } else if (key === "vt") {
      uvs.push([+parts[1], +parts[2]]);
    } else if (key === "usemtl") {
      material = materials[parts.slice(1).join(" ")] || null;
    } else if (key === "f") {
      const corners = parts.slice(1).map((c) => c.split("/"));
      const vi = corners.map((c) => index(+c[0], verts.length));
      if (flip) vi.reverse();

      const face = { points: vi.map((i) => verts[i].clone()) };
      if (corners[0][1]) {
        const ti = corners.map((c) => index(+c[1], uvs.length));
        if (flip) ti.reverse();
        face.uvs = ti.map((i) => uvs[i]); // kept for image mapping later
      }

      let fill = null;
      if (material) {
        fill = material.fill;
      } else if (colors[vi[0]]) {
        // Average the vertex colors (they're 0..1 floats).
        const sum = [0, 0, 0];
        for (const i of vi) for (let k = 0; k < 3; k++) sum[k] += colors[i][k];
        const c = sum.map((s) => Math.round((s / vi.length) * 255));
        fill = `rgb(${c[0]},${c[1]},${c[2]})`;
      }
      if (fill) face.style = styleCache[fill] ||= normalizeStyle({ ...mesh.style, fill });
      mesh.faces.push(face);
    }
  }
  return mesh;
}
