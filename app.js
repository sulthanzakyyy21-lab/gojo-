import { CursedAudio } from "./audio.js?v=13";
import { HollowPurpleVFX } from "./vfx.js?v=13";
import { GestureController } from "./gesture.js?v=13";

const viewport = document.getElementById("viewport");
const video = document.getElementById("webcam");
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d", { alpha: true });

const startOverlay = document.getElementById("start-overlay");
const loadingStatus = document.getElementById("loading-status");
const btnStartCam = document.getElementById("btn-start-cam");
const btnStartDemo = document.getElementById("btn-start-demo");
const btnFlip = document.getElementById("btn-flip");
const btnMenu = document.getElementById("btn-menu");
const settingsDrawer = document.getElementById("settings-drawer");
const btnSkeleton = document.getElementById("btn-skeleton");
const btnSound = document.getElementById("btn-sound");
const btnFire = document.getElementById("btn-fire");
const fpsBadge = document.getElementById("fps-badge");
const camBadge = document.getElementById("cam-badge");
const aiBadge = document.getElementById("ai-badge");
const drawerGuide = document.getElementById("drawer-guide");
const statePill = document.getElementById("state-pill");
const stateText = document.getElementById("state-text");
const modeButtons = document.querySelectorAll(".mode-btn");

const trackRed = document.getElementById("track-red");
const trackBlue = document.getElementById("track-blue");
const trackPurple = document.getElementById("track-purple");
const trackFire = document.getElementById("track-fire");

const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

const audio = new CursedAudio();
const vfx = new HollowPurpleVFX(isMobile);
const gesture = new GestureController();

// Reusable offscreen canvas to feed sharp 480px frames to MediaPipe AI in the background
const aiCanvas = document.createElement("canvas");
aiCanvas.width = 480;
aiCanvas.height = 360;
const aiCtx = aiCanvas.getContext("2d", { alpha: false, desynchronized: true });

// Background Web Worker state (keeps main render thread 100% locked at 60 FPS!)
let worker = null;
let workerReady = false;
let workerBusy = false;
let useFallbackMainThread = false;
let fallbackLandmarker = null;
let lastFallbackDetectTs = 0;

let currentStream = null;
let facingMode = "user"; // "user" (front) | "environment" (rear)
let cameraReady = false;
let switchingCam = false;
let showSkeleton = false;
let lastVideoTime = -1;
let latestHands = [];
let latestWorldHands = [];
let latestHandedness = [];
let running = false;

let canvasW = window.innerWidth;
let canvasH = window.innerHeight;

// Wire one-shot VFX + SFX callbacks
gesture.onMerge = (x, y) => {
  vfx.triggerMergeBurst(x, y);
  audio.playMerge();
};

gesture.onThrow = (type, x, y, receding) => {
  vfx.triggerThrow(type, x, y, receding, canvasW, canvasH);
  audio.playLaunch(type);
};

vfx.onProjectileDetonate = (type) => {
  if (type === "purple") {
    audio.playFire();
  } else {
    audio.playThrow(type);
  }
};

function resizeCanvas() {
  const maxDpr = isMobile ? 1 : 1.25;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  canvasW = window.innerWidth;
  canvasH = window.innerHeight;
  canvas.width = Math.floor(canvasW * dpr);
  canvas.height = Math.floor(canvasH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

function getDesiredNumHands() {
  // Auto and 2-hand modes track 2 hands; explicit 1-hand mode tracks 1 hand
  return gesture.mode === "one-hand" ? 1 : 2;
}

function syncNumHands() {
  const numHands = getDesiredNumHands();
  if (worker && workerReady) {
    worker.postMessage({ type: "setNumHands", numHands });
  } else if (fallbackLandmarker && typeof fallbackLandmarker.setOptions === "function") {
    fallbackLandmarker.setOptions({ numHands }).catch(() => {});
  }
}

function updateModeLabels(mode) {
  if (mode === "auto") {
    drawerGuide.textContent =
      "Auto: 1 Tangan (Kanan Telunjuk=Merah, Kiri Telunjuk=Biru) • 2 Tangan Pisah=Manual • Rapatkan=Gojo Seal!";
  } else if (mode === "one-hand") {
    drawerGuide.textContent =
      "Tangan Kanan: Telunjuk=Merah, Tengah=Biru • Tangan Kiri: Telunjuk=Biru, Tengah=Merah • Rapatkan=Ungu";
  } else if (mode === "two-hand") {
    drawerGuide.textContent =
      "Rapatkan 2 Tangan di Tengah = Auto Gojo Seal (2 Bola Besar → Ungu → Meledak!) • Pisah Tangan = Manual";
  } else {
    drawerGuide.textContent =
      "Tap=Ganti Merah/Biru/Dual • Tahan=Ungu • Tombol ⚡=Lempar Penuh Layar!";
  }
}

function setModeUI(mode) {
  gesture.setMode(mode);
  modeButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  updateModeLabels(mode);
  video.classList.toggle("hidden-cam", mode === "demo" || !cameraReady);
  syncNumHands();
}

async function initMainThreadFallback() {
  if (fallbackLandmarker) return;
  useFallbackMainThread = true;
  loadingStatus.textContent = "Memuat AI deteksi jari...";

  const visionPkg = await import(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs"
  );
  const { FilesetResolver, HandLandmarker } = visionPkg;

  const filesetResolver = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );

  const modelUrl =
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task";
  const numHands = getDesiredNumHands();

  try {
    fallbackLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: 0.58,
      minHandPresenceConfidence: 0.56,
      minTrackingConfidence: 0.56,
    });
    aiBadge.textContent = "⚡ Direct GPU";
  } catch {
    fallbackLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: 0.58,
      minHandPresenceConfidence: 0.56,
      minTrackingConfidence: 0.56,
    });
    aiBadge.textContent = "⚡ Direct CPU";
  }
}

async function initAI() {
  if (workerReady || fallbackLandmarker) return;
  loadingStatus.textContent = "Memuat pelacakan tangan (Background Thread)...";

  // Try classic Web Worker first -> ZERO main thread blocking = 60 FPS locked!
  const workerOk = await new Promise((resolve) => {
    if (typeof Worker === "undefined" || typeof createImageBitmap === "undefined") {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(ok);
    };

    const timeoutId = setTimeout(() => {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      finish(false);
    }, 12000);

    try {
      worker = new Worker("./hand-worker.js?v=13");
      worker.onmessage = (e) => {
        const msg = e.data;
        if (!msg) return;
        if (msg.type === "ready") {
          workerReady = true;
          aiBadge.textContent = `🧵 Worker ${msg.delegate}`;
          finish(true);
        } else if (msg.type === "error") {
          console.warn("Worker MediaPipe fallback:", msg.message);
          worker.terminate();
          worker = null;
          finish(false);
        } else if (msg.type === "result") {
          latestHands = msg.landmarks || [];
          latestWorldHands = msg.worldLandmarks || [];
          latestHandedness = msg.handedness || [];
          workerBusy = false;
        }
      };
      worker.onerror = (err) => {
        console.warn("Worker error, using direct fallback:", err);
        if (worker) {
          worker.terminate();
          worker = null;
        }
        finish(false);
      };
      worker.postMessage({ type: "init", numHands: getDesiredNumHands() });
    } catch {
      finish(false);
    }
  });

  if (!workerOk) {
    await initMainThreadFallback();
  }
}

function stopCurrentStream() {
  if (currentStream) {
    for (const track of currentStream.getTracks()) {
      track.stop();
    }
    currentStream = null;
  }
  video.srcObject = null;
  video.classList.add("hidden-cam");
  cameraReady = false;
  latestHands = [];
  latestWorldHands = [];
  latestHandedness = [];
  lastVideoTime = -1;
}

function syncAICanvasAspect() {
  if (!video.videoWidth || !video.videoHeight) return;
  const maxEdge = 480;
  const isPortrait = video.videoHeight > video.videoWidth;
  const targetW = isPortrait
    ? Math.max(240, Math.round(maxEdge * (video.videoWidth / video.videoHeight)))
    : maxEdge;
  const targetH = isPortrait
    ? maxEdge
    : Math.max(240, Math.round(maxEdge * (video.videoHeight / video.videoWidth)));
  if (aiCanvas.width !== targetW || aiCanvas.height !== targetH) {
    aiCanvas.width = targetW;
    aiCanvas.height = targetH;
  }
}

async function openCameraStream(targetFacing) {
  stopCurrentStream();

  // Crisp native GPU video while AI only processes tiny 320px frames in background!
  const baseVideo = {
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { ideal: 30 },
  };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { ...baseVideo, facingMode: { exact: targetFacing } },
      audio: false,
    });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { ...baseVideo, facingMode: { ideal: targetFacing } },
        audio: false,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }
  }

  currentStream = stream;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.srcObject = stream;
  await video.play();
  syncAICanvasAspect();

  const trackSettings = stream.getVideoTracks()[0]?.getSettings?.();
  if (trackSettings && trackSettings.facingMode) {
    facingMode = trackSettings.facingMode === "environment" ? "environment" : "user";
  } else {
    facingMode = targetFacing;
  }

  video.classList.toggle("mirrored", facingMode === "user");
  video.classList.toggle("hidden-cam", gesture.mode === "demo");
  camBadge.textContent = facingMode === "environment" ? "📷 Belakang" : "📷 Depan";
  cameraReady = true;
}

async function startCamera(targetFacing = facingMode) {
  audio.unlock();
  btnStartCam.disabled = true;
  try {
    loadingStatus.textContent = "Membuka kamera...";
    await openCameraStream(targetFacing);
    await initAI();
    loadingStatus.textContent = "Siap!";
    startOverlay.classList.add("hidden");
    if (!running) startLoop();
  } catch (err) {
    console.error(err);
    loadingStatus.textContent =
      "Gagal membuka kamera (" + (err.message || err.name) + "). Coba Mode Demo dulu.";
    btnStartCam.disabled = false;
  }
}

async function flipCamera() {
  if (switchingCam) return;
  audio.unlock();
  switchingCam = true;
  btnFlip.disabled = true;
  stateText.textContent = "Ganti kamera...";

  const nextFacing = facingMode === "user" ? "environment" : "user";
  try {
    if (gesture.mode === "demo") {
      setModeUI("auto");
    }
    await openCameraStream(nextFacing);
    await initAI();
    gesture.reset();
    lastHudState = "";
    startOverlay.classList.add("hidden");
    if (!running) startLoop();
  } catch (err) {
    console.error("Gagal ganti kamera:", err);
    try {
      await openCameraStream(facingMode);
    } catch {}
    lastHudState = "";
  } finally {
    switchingCam = false;
    btnFlip.disabled = false;
  }
}

function startDemoMode() {
  audio.unlock();
  setModeUI("demo");
  startOverlay.classList.add("hidden");
  if (!running) startLoop();
}

function getVideoCoverRect() {
  if (!cameraReady || video.readyState < 2 || !video.videoWidth) {
    return { offsetX: 0, offsetY: 0, drawW: canvasW, drawH: canvasH };
  }
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const scale = Math.max(canvasW / vw, canvasH / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const offsetX = (canvasW - drawW) * 0.5;
  const offsetY = (canvasH - drawH) * 0.5;
  return { offsetX, offsetY, drawW, drawH };
}

function dispatchHandDetection(now) {
  if (gesture.mode === "demo" || !cameraReady || video.readyState < 2) return;
  if (video.currentTime === lastVideoTime) return;

  // Path A: Background Web Worker (non-blocking — 60 FPS main thread!)
  if (worker && workerReady) {
    if (workerBusy) return;
    lastVideoTime = video.currentTime;
    workerBusy = true;
    syncAICanvasAspect();
    aiCtx.drawImage(video, 0, 0, aiCanvas.width, aiCanvas.height);

    createImageBitmap(aiCanvas)
      .then((bitmap) => {
        if (!worker || !workerReady) {
          bitmap.close();
          workerBusy = false;
          return;
        }
        worker.postMessage({ type: "detect", bitmap, timestamp: now }, [bitmap]);
      })
      .catch(() => {
        workerBusy = false;
      });
    return;
  }

  // Path B: Main-thread fallback (still uses 480px canvas + throttled cadence)
  if (useFallbackMainThread && fallbackLandmarker && now - lastFallbackDetectTs >= 50) {
    lastVideoTime = video.currentTime;
    lastFallbackDetectTs = now;
    syncAICanvasAspect();
    aiCtx.drawImage(video, 0, 0, aiCanvas.width, aiCanvas.height);
    const result = fallbackLandmarker.detectForVideo(aiCanvas, now);
    latestHands = result.landmarks || [];
    latestWorldHands = result.worldLandmarks || [];
    latestHandedness = (result.handedness || []).map((h) => ({
      label: (h && h[0] && h[0].categoryName) || "Left",
      score: (h && h[0] && h[0].score) || 0.5,
    }));
  }
}

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

function drawHandSkeleton(analyzedHands) {
  if (!showSkeleton || !analyzedHands.length) return;
  ctx.save();
  ctx.strokeStyle = "rgba(170, 235, 255, 0.55)";
  ctx.lineWidth = 2;
  for (const h of analyzedHands) {
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.beginPath();
      ctx.moveTo(h.landmarks[a].x, h.landmarks[a].y);
      ctx.lineTo(h.landmarks[b].x, h.landmarks[b].y);
      ctx.stroke();
    }
    for (let i = 0; i < h.landmarks.length; i++) {
      const p = h.landmarks[i];
      ctx.fillStyle = i === 8 ? "#ff2a55" : i === 12 ? "#00c8ff" : "#ffffff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, i === 8 || i === 12 ? 5 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

let lastHudState = "";
function updateHUD(state) {
  if (state === lastHudState) return;
  lastHudState = state;

  const pillClass = state === "SEAL_SUMMON" ? "dual" : state.toLowerCase();
  statePill.className = "state-pill state-" + pillClass;
  trackRed.classList.toggle("active", state === "RED" || state === "DUAL" || state === "SEAL_SUMMON");
  trackBlue.classList.toggle("active", state === "BLUE" || state === "DUAL" || state === "SEAL_SUMMON");
  trackPurple.classList.toggle("active", state === "MERGING" || state === "PURPLE");
  trackFire.classList.toggle("active", state === "FIRE");

  const isRear = facingMode === "environment";
  const isTwoHandView =
    gesture.mode === "two-hand" ||
    (gesture.mode === "auto" && (gesture.seal || gesture.wasWideDual || gesture.purpleFromTwoHand));
  if (state === "IDLE") {
    stateText.textContent =
      gesture.mode === "two-hand"
        ? "Rapatkan 2 Tangan (Seal) / Pisah"
        : gesture.mode === "auto"
        ? "Auto • 1 atau 2 Tangan"
        : gesture.mode === "demo"
        ? "Sentuh Layar"
        : "Angkat Telunjuk / Tengah";
  } else if (state === "SEAL_SUMMON") {
    stateText.textContent = "⚡ GOJO SEAL — Red & Blue!";
  } else if (state === "RED") {
    stateText.textContent = isTwoHandView
      ? "RED 赫 • Angkat Tangan 2 (Biru)"
      : isRear
      ? "RED 赫 • Tunjuk ke Depan = Lempar Jauh"
      : "RED 赫 • Arahkan ke Kamera = Lempar";
  } else if (state === "BLUE") {
    stateText.textContent = isTwoHandView
      ? "BLUE 蒼 • Angkat Tangan 2 (Merah)"
      : isRear
      ? "BLUE 蒼 • Tunjuk ke Depan = Lempar Jauh"
      : "BLUE 蒼 • Arahkan ke Kamera = Lempar";
  } else if (state === "DUAL") {
    stateText.textContent = "RED ⚡ BLUE • Dekatkan / Rapatkan!";
  } else if (state === "MERGING") {
    stateText.textContent = "Menyatu 虚式「茈」";
  } else if (state === "PURPLE") {
    stateText.textContent =
      isRear && !isTwoHandView
        ? "PURPLE 茈 • Tunjuk Depan / Buka!"
        : "PURPLE 茈 • Bidik / Buka 5 Jari!";
  } else if (state === "FIRE") {
    stateText.textContent = "💥 MELUNCUR!";
  }
}

let wasShaking = false;
function startLoop() {
  running = true;
  let lastTs = performance.now();
  let fpsFrames = 0;
  let fpsTimer = lastTs;

  function frame(now) {
    requestAnimationFrame(frame);

    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;

    // FPS counter
    fpsFrames++;
    if (now - fpsTimer >= 500) {
      const fps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
      fpsBadge.textContent = `${fps} FPS`;
      fpsFrames = 0;
      fpsTimer = now;
    }

    // Dispatch non-blocking background AI detection (zero main-thread stall!)
    dispatchHandDetection(now);

    const mirrored = facingMode === "user";
    const rearCam = facingMode === "environment";
    const videoRect = getVideoCoverRect();

    // Update gesture state machine (with true 3D worldLandmarks + handedness scores!)
    const { analyzedHands, state } = gesture.update(
      dt,
      latestHands,
      canvasW,
      canvasH,
      videoRect,
      mirrored,
      rearCam,
      latestHandedness,
      latestWorldHands
    );
    updateHUD(state);

    // Spawn continuous VFX particles for active orbs
    if (gesture.red.alpha > 0.25) {
      vfx.spawnRedParticles(gesture.red.x, gesture.red.y, gesture.red.radius, gesture.red.alpha);
    }
    if (gesture.blue.alpha > 0.25) {
      vfx.spawnBlueParticles(gesture.blue.x, gesture.blue.y, gesture.blue.radius, gesture.blue.alpha);
    }
    if (gesture.purple.alpha > 0.25) {
      vfx.spawnPurpleParticles(
        gesture.purple.x,
        gesture.purple.y,
        gesture.purple.radius,
        gesture.purple.alpha
      );
    }

    audio.updateAmbient(gesture.red.alpha, gesture.blue.alpha, gesture.purple.alpha);

    const handAnchor = analyzedHands.length
      ? analyzedHands[0].palmCenter
      : gesture.mode === "demo"
      ? { x: gesture.demo.x, y: gesture.demo.y }
      : null;

    const targetVignette =
      state === "PURPLE" || state === "MERGING"
        ? 0.9
        : state === "SEAL_SUMMON"
        ? 0.65
        : state === "DUAL"
        ? 0.35
        : 0;
    vfx.update(dt, targetVignette, handAnchor);

    // Hardware-accelerated GPU screen shake on BOTH native <video> & VFX <canvas>!
    const shake = vfx.getShakeOffset();
    if (shake.x !== 0 || shake.y !== 0) {
      viewport.style.transform = `translate3d(${shake.x.toFixed(1)}px, ${shake.y.toFixed(1)}px, 0) scale(1.03)`;
      wasShaking = true;
    } else if (wasShaking) {
      viewport.style.transform = "";
      wasShaking = false;
    }

    // Clear transparent VFX layer (native <video> renders underneath at full hardware FPS!)
    ctx.clearRect(0, 0, canvasW, canvasH);

    vfx.drawCinematicVignette(ctx, canvasW, canvasH);
    vfx.drawAfterEffects(ctx, canvasW, canvasH, handAnchor);
    drawHandSkeleton(analyzedHands);

    // ALWAYS draw crackling Red <-> Blue lightning bridge whenever BOTH orbs are active (even far apart!)
    if (gesture.red.alpha > 0.15 && gesture.blue.alpha > 0.15) {
      vfx.drawMagneticLink(
        ctx,
        gesture.red.x,
        gesture.red.y,
        gesture.blue.x,
        gesture.blue.y,
        gesture.closeness
      );
    }

    if (gesture.red.alpha > 0.01) {
      vfx.drawOrb(ctx, gesture.red.x, gesture.red.y, gesture.red.radius, "red", gesture.red.alpha);
    }
    if (gesture.blue.alpha > 0.01) {
      vfx.drawOrb(ctx, gesture.blue.x, gesture.blue.y, gesture.blue.radius, "blue", gesture.blue.alpha);
    }
    if (gesture.purple.alpha > 0.01) {
      vfx.drawOrb(
        ctx,
        gesture.purple.x,
        gesture.purple.y,
        gesture.purple.radius,
        "purple",
        gesture.purple.alpha
      );
    }

    vfx.drawProjectiles(ctx);
    vfx.drawParticlesAndShockwaves(ctx);
    vfx.drawOverlayEffects(ctx, canvasW, canvasH);
  }

  requestAnimationFrame(frame);
}

// UI Events
btnStartCam.addEventListener("click", () => startCamera("user"));
btnStartDemo.addEventListener("click", startDemoMode);
btnFlip.addEventListener("click", flipCamera);

btnMenu.addEventListener("click", (e) => {
  e.stopPropagation();
  const isHidden = settingsDrawer.classList.toggle("hidden");
  btnMenu.classList.toggle("active", !isHidden);
});

document.addEventListener("click", (e) => {
  if (!settingsDrawer.classList.contains("hidden")) {
    if (!settingsDrawer.contains(e.target) && !btnMenu.contains(e.target)) {
      settingsDrawer.classList.add("hidden");
      btnMenu.classList.remove("active");
    }
  }
});

modeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    audio.unlock();
    const targetMode = btn.dataset.mode;
    setModeUI(targetMode);
    if (targetMode !== "demo" && !cameraReady) {
      startCamera(facingMode);
    }
  });
});

btnSkeleton.addEventListener("click", () => {
  showSkeleton = !showSkeleton;
  btnSkeleton.classList.toggle("active", showSkeleton);
});

btnSound.addEventListener("click", () => {
  audio.unlock();
  const next = !audio.enabled;
  audio.setEnabled(next);
  btnSound.classList.toggle("active", next);
  btnSound.textContent = next ? "🔊" : "🔇";
});

btnFire.addEventListener("click", () => {
  audio.unlock();
  gesture.manualFire(canvasW, canvasH, facingMode === "environment");
});

window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    audio.unlock();
    gesture.manualFire(canvasW, canvasH, facingMode === "environment");
  }
});

canvas.addEventListener("pointermove", (e) => {
  gesture.demo.x = e.clientX;
  gesture.demo.y = e.clientY;
});

canvas.addEventListener("pointerdown", (e) => {
  if (gesture.mode !== "demo") return;
  audio.unlock();
  gesture.demo.x = e.clientX;
  gesture.demo.y = e.clientY;
  gesture.demoAdvanceClick(canvasW, canvasH);
});

canvas.addEventListener("pointerup", () => {
  gesture.demo.down = false;
});
