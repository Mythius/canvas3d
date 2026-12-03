# canvas3d

A tiny 3D renderer built on the plain Canvas 2D API. It has no dependencies and no build step: open `index.html` in a browser.

`3d.js` is the engine. `main.js` is a demo platformer that uses it.

## Quick start

```js
const scene = new Scene(document.querySelector("canvas"));
const camera = new Camera();

scene.add(new Platform({ position: [0, 0, 0], width: 10, depth: 10, fill: "#6b5", fill2: "#5a4", thickness: 0.5 }));
const player = scene.add(new Box({ position: [0, 0.5, 0], fill: "tomato" }));

camera.focusPoint = player.position; // the same object, so the camera follows the player
camera.orbitalControls(canvas);      // drag to orbit, scroll to zoom

function frame() {
  // move player.position here...
  scene.drawFrom(camera);
  requestAnimationFrame(frame);
}
frame();
```

## Coordinates

* **Y is up.** With `orbitAngle = 0` the camera sits on the +Z side, looking toward −Z.
* All angles are in **degrees**.

## Camera

| property | meaning |
|---|---|
| `focusPoint` | The point the camera orbits around and looks at |
| `orbitDistance` | Distance from the focus point |
| `orbitAngle` | Angle around the Y axis |
| `updownAngleDegrees` | `0` = level with the focus point, `-45` = looking down at it, `45` = looking up at it. Clamped to ±89.9 |
| `fov` | Vertical field of view |
| `rotation` | Roll. `180` turns the camera upside down |

* `camera.orbitalControls(canvas, { rotateSpeed, zoomSpeed, minDistance, maxDistance, button })` adds orbit controls and returns a function that removes them. `scene.orbitalControls(camera)` does the same with the scene's canvas.
* `camera.flatForward` and `camera.flatRight` give the camera's directions flattened onto the ground, for WASD movement relative to the camera.
* `camera.project(point, canvas.width, canvas.height)` returns `{x, y, depth}`, or `null` if the point is behind the camera. Use it to pin 2D text to 3D positions.

## Shapes (added once with `scene.add(...)`)

| shape | notes |
|---|---|
| `new Polygon(points, style)` | A flat face from world points, for example a 2D plane anywhere in space |
| `new Line(a, b, style)` | A line segment |
| `new Platform({ position, width, depth, fill, fill2, thickness, sideFill, tileSize })` | A horizontal rectangle with its top at `position.y`. Has `.bounds` and `.contains(x, z)` for collision |
| `new Box({ position, width, height, depth, ...style })` | A solid box centered on `position` |
| `new Mesh(faces, style)` | Any set of faces in local coordinates, with `position`, `rotation` and `scale` |

Points can be given as `new Point(x, y, z)`, `[x, y, z]` or `{x, y, z}`.

**Style options:** `fill`, `stroke`, `lineWidth`, `cull` (hide back faces), `shade` (`false` ignores lighting), `depthBias` (positive draws as if closer to the camera).

## Pen API (drawn on the next frame only, like `ctx`)

```js
scene.beginPath();
scene.moveTo(0, 0, 0);
scene.lineTo(2, 0, 0);
scene.lineTo(2, 2, 0);
scene.closePath();
scene.fill("orange");   // or scene.fill({ fill: "orange", stroke: "black" })
scene.stroke("black");
```

## Scene options

* `scene.background`: a color, or `null` for transparent.
* `scene.shading`: `false` gives completely flat colors. The default is simple directional light, so the sides of a box can be told apart.
* `scene.lightDirection` and `scene.ambient` set the light's direction and the minimum brightness.

## Limitations

The renderer uses the painter's algorithm: it sorts faces by depth and draws them back to front. There is no per-pixel depth buffer. Two things follow from this:

* Big faces can sort wrong. This is why platforms split into 1-unit tiles.
* Faces that cut through each other can't be drawn correctly.

For a simple platformer this works well.

## Loading .obj models from Blender

```js
loadOBJ("model.obj", { fill: "#999" }).then((model) => {
  model.position.set(0, 1, 0); // rotation and scale work too
  scene.add(model);
});
```

* **Export:** in Blender, use File ▸ Export ▸ Wavefront (.obj). The default Y-up axis setting matches this engine.
* **Colors:**
  * Give each part a material with a Base Color. The loader reads it from the `.mtl` file, including transparency. Blender writes these colors as linear values, so the loader converts them to sRGB to match Blender's color picker. Pass `linearColors: false` to turn this off.
  * Or paint vertex colors and tick Geometry ▸ Colors in the exporter.
  * Faces with neither use `options.fill`.
* **Options:** `fill`, `stroke`, `cull`, `shade`, and `flip: true`. Use `flip` for a model that exported inside-out. In Blender, Mesh ▸ Normals ▸ Recalculate Outside fixes it at the source.
* **Local server needed:** browsers block `fetch()` on `file://` pages, so serve the folder. Run `python3 -m http.server` and open http://localhost:8000, or use VS Code's Live Server extension.
* **No server:** `parseOBJ(text, parseMTL(mtlText), options)` works directly on file text, without fetching.
* `mesh.getBoundingBox()` returns the model's world-space `{min, max}`. Use it for collision or for placing the model on top of things.

## Phase 2 plan

* **3D files:** OBJ+MTL is done (see above). An STL loader could be added the same way.
* **Images on faces:** the OBJ loader already keeps each face's texture coordinates (`face.uvs`) and the material's `map_Kd` image name. add a `style.image`, drawn by splitting the face into triangles and using an affine `ctx.setTransform` + `ctx.clip()` + `ctx.drawImage` for each one. This is the standard Canvas 2D texture-mapping trick.
