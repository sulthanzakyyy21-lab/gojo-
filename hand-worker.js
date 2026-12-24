/**
 * Classic Web Worker for MediaPipe HandLandmarker.
 * Runs as a classic worker (NOT type:"module") so MediaPipe's internal WASM
 * importScripts() works cleanly, while loading the ESM bundle via dynamic import().
 * Keeps the main UI & Canvas render thread 100% unblocked at 60 FPS!
 */

let handLandmarker = null;
let lastTs = -1;

async function initLandmarker(numHands = 1) {
  const visionPkg = await import(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs"
  );
  const { FilesetResolver, HandLandmarker } = visionPkg;

  const filesetResolver = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );

  const modelUrl =
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task";

  try {
    handLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.48,
      minTrackingConfidence: 0.48,
    });
    return "GPU";
  } catch {
    handLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.48,
      minTrackingConfidence: 0.48,
    });
    return "CPU";
  }
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg) return;

  if (msg.type === "init") {
    try {
      const delegate = await initLandmarker(msg.numHands || 1);
      self.postMessage({ type: "ready", delegate });
    } catch (err) {
      self.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
    }
    return;
  }

  if (msg.type === "setNumHands") {
    if (handLandmarker && typeof handLandmarker.setOptions === "function") {
      try {
        await handLandmarker.setOptions({ numHands: msg.numHands || 1 });
      } catch {}
    }
    return;
  }

  if (msg.type === "detect") {
    const bitmap = msg.bitmap;
    if (!handLandmarker || !bitmap) {
      if (bitmap && bitmap.close) bitmap.close();
      self.postMessage({ type: "result", landmarks: [], handedness: [] });
      return;
    }

    try {
      // MediaPipe VIDEO mode requires strictly increasing timestamps
      const ts = Math.max(msg.timestamp, lastTs + 1);
      lastTs = ts;
      const result = handLandmarker.detectForVideo(bitmap, ts);
      const handedness = (result.handedness || []).map(
        (h) => (h && h[0] && h[0].categoryName) || "Left"
      );
      self.postMessage({
        type: "result",
        landmarks: result.landmarks || [],
        handedness,
      });
    } catch (err) {
      self.postMessage({ type: "result", landmarks: [], handedness: [] });
    } finally {
      if (bitmap && bitmap.close) bitmap.close();
    }
  }
};
