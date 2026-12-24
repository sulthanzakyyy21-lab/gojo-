/**
 * High-Accuracy Classic Web Worker for MediaPipe HandLandmarker (v13).
 * Forwards 2D screen landmarks, true 3D worldLandmarks (in meters),
 * and handedness with confidence scores to the main thread with ZERO frame drops.
 */

let handLandmarker = null;
let lastTs = -1;

async function initLandmarker(numHands = 2) {
  const visionPkg = await import(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs"
  );
  const { FilesetResolver, HandLandmarker } = visionPkg;

  const filesetResolver = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );

  const modelUrl =
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task";

  const opts = {
    runningMode: "VIDEO",
    numHands,
    minHandDetectionConfidence: 0.58,
    minHandPresenceConfidence: 0.56,
    minTrackingConfidence: 0.56,
  };

  try {
    handLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "GPU" },
      ...opts,
    });
    return "GPU";
  } catch {
    handLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
      ...opts,
    });
    return "CPU";
  }
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg) return;

  if (msg.type === "init") {
    try {
      const delegate = await initLandmarker(msg.numHands || 2);
      self.postMessage({ type: "ready", delegate });
    } catch (err) {
      self.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
    }
    return;
  }

  if (msg.type === "setNumHands") {
    if (handLandmarker && typeof handLandmarker.setOptions === "function") {
      try {
        await handLandmarker.setOptions({ numHands: msg.numHands || 2 });
      } catch {}
    }
    return;
  }

  if (msg.type === "detect") {
    const bitmap = msg.bitmap;
    if (!handLandmarker || !bitmap) {
      if (bitmap && bitmap.close) bitmap.close();
      self.postMessage({ type: "result", landmarks: [], worldLandmarks: [], handedness: [] });
      return;
    }

    try {
      const ts = Math.max(msg.timestamp, lastTs + 1);
      lastTs = ts;
      const result = handLandmarker.detectForVideo(bitmap, ts);
      const handedness = (result.handedness || []).map((h) => ({
        label: (h && h[0] && h[0].categoryName) || "Left",
        score: (h && h[0] && h[0].score) || 0.5,
      }));
      self.postMessage({
        type: "result",
        landmarks: result.landmarks || [],
        worldLandmarks: result.worldLandmarks || [],
        handedness,
      });
    } catch {
      self.postMessage({ type: "result", landmarks: [], worldLandmarks: [], handedness: [] });
    } finally {
      if (bitmap && bitmap.close) bitmap.close();
    }
  }
};
