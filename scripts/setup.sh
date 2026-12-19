#!/usr/bin/env bash
# Fills app/vendor and app/models from node_modules and the two public model hosts.
set -euo pipefail
cd "$(dirname "$0")/.."

V=app/vendor
mkdir -p "$V/three" "$V/ort" "$V/tasks-vision" "$V/fonts" app/models

cp node_modules/three/build/three.module.js "$V/three/"
rm -rf "$V/three/addons"
cp -r node_modules/three/examples/jsm "$V/three/addons"

cp node_modules/onnxruntime-web/dist/ort.all.min.js "$V/ort/"
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm "$V/ort/" 2>/dev/null || true
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm "$V/ort/" 2>/dev/null || true
cp node_modules/onnxruntime-web/dist/ort-wasm-simd.jsep.wasm "$V/ort/" 2>/dev/null || true
cp node_modules/onnxruntime-web/dist/ort-wasm-simd.wasm "$V/ort/" 2>/dev/null || true

cp node_modules/@mediapipe/tasks-vision/vision_bundle.mjs "$V/tasks-vision/"
rm -rf "$V/tasks-vision/wasm"
cp -r node_modules/@mediapipe/tasks-vision/wasm "$V/tasks-vision/wasm"

for f in inter-latin-400-normal inter-latin-500-normal inter-latin-600-normal; do
  cp "node_modules/@fontsource/inter/files/$f.woff2" "$V/fonts/"
done
for f in jetbrains-mono-latin-400-normal jetbrains-mono-latin-500-normal; do
  cp "node_modules/@fontsource/jetbrains-mono/files/$f.woff2" "$V/fonts/"
done

if [ ! -f app/models/rmbg_q.onnx ]; then
  curl -L -o app/models/rmbg_q.onnx \
    "https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model_quantized.onnx"
fi
if [ ! -f app/models/hand_landmarker.task ]; then
  curl -L -o app/models/hand_landmarker.task \
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
fi

echo "vendor and models ready"
