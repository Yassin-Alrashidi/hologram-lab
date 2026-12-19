# Hologram Lab

A Windows desktop app that looks at whatever you are holding, cuts it out of the frame, and turns it into a hologram floating in a black lab room. You can rotate it, scale it, and open it into layers like a scan stack. Images, GLB/GLTF/OBJ models and hand tracking all feed the same room.

It is a personal tool for one person, not a product: no installer, no accounts, no telemetry or cloud service. Nothing about your session is sent anywhere. While using the app, the only network activity is the optional camera stream, which connects to the address you type in yourself. The setup script downloads the RMBG-1.4 quantized matting model and MediaPipe Hand Landmarker model once; both models are included in the zip.

## Run the built version

1. Download `HologramLab-1.1.0-win-x64.zip` from the release.
2. Unzip it anywhere.
3. Run `HologramLab.exe`. Windows will say "Windows protected your PC" because the build is unsigned: click **More info**, then **Run anyway**.

Controls: `SPACE` scan, `U` upload, `C` camera, `S` stream URL, `H` hand tracking, `F` explode, `R` reset, `F11` fullscreen. Drag rotates, wheel scales.

## Rebuild it

Requires Node 20+ and 7-Zip.

```bash
npm install                 # runtime deps: three, @mediapipe/tasks-vision, onnxruntime-web
bash scripts/setup.sh       # copies vendor files into app/vendor and fetches the two models
bash scripts/build-win.sh   # downloads the Electron 33 win32-x64 runtime and produces the zip
```

`scripts/setup.sh` needs network access twice: once for the matting model (RMBG-1.4, quantized, 44 MB from huggingface.co) and once for the hand landmarker (7.8 MB from storage.googleapis.com). After that the app runs offline; both models are inside the zip.

## What is in here

```
app/                the application that ships
  index.html        the UI shell (HUD, capture overlay, analyse overlay)
  main.js           Electron main process: window, local server, matte worker, file dialogs, subject store
  preload.js        the bridge the UI is allowed to use
  matte.html        hidden window that owns the ONNX session
  matte-preload.js  bridge for that window
  icon.png          app icon
  css/style.css     the whole look
  js/gl.js          renderer, the room, the beam, particles, post-processing
  js/holo.js        the hologram: point cloud, slice stack, explode, model slabs
  js/segment.js     matting pipeline (composite, connected-component cleanup, crop)
  js/capture.js     camera devices and network MJPEG streams
  js/hands.js       MediaPipe hand tracking and gesture states
  js/main.js        app state, input, UI wiring
  vendor/           three.js, onnxruntime-web, MediaPipe tasks-vision, fonts (filled by setup.sh)
  models/           rmbg_q.onnx and hand_landmarker.task (filled by setup.sh)
scripts/            setup and packaging
```

The UI is served over loopback HTTP from inside the app so the matting runtime and its WebAssembly modules load with cross-origin isolation on, exactly as they do in a browser.

## How the matte stays out of the way

The ONNX session lives in a separate hidden window. The UI renderer never touches onnxruntime, so a slow or failing engine can never freeze the window: the top bar shows `LOADING`, then `LOADING WASM` or `LOADING WEBGPU`, then the engine that came up. On a single-core machine the engine takes about ten seconds to load; with a GPU it should be much faster.

## Not tested

- **Hand tracking** has only seen a still image, never a live hand. The model loads in 1.4 s and detects landmarks and a palm position, but pinch, fist and open-palm gestures have not been exercised by a person.
- **The phone camera path** (DroidCam MJPEG over the stream URL field) is written and wired but has not met a real phone stream.
- **WebGPU** never came up in the build environment, so only the WASM path has actually run.
- The `.exe` still carries Electron's own file icon. The window and taskbar icon is the app's mark; the Explorer icon is not patched.
