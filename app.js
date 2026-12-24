import { CursedAudio } from "./audio.js";
import { HollowPurpleVFX } from "./vfx.js";
import { GestureController } from "./gesture.js";

const video = document.getElementById("webcam");
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d", { alpha: false });

const startOverlay = document.getElementById("start-overlay");
const loadingStatus = document.getElementById("loading-status");
const btnStartCam = document.getElementById("btn-start-cam");
const btnStartDemo = document.getElementById("btn-start-demo");
const btnSkeleton = document.getElementById("btn-skeleton");
const btnSound = document.getElementById("btn-sound");
const btnFire = document.getElementById("btn-fire");
const fpsBadge = document.getElementById("fps-badge");
const statePill = document.getElementById("state-pill");
const stateText = document.getElementById("state-text");
const modeButtons = document.querySelectorAll(".mode-btn");

const trackRed = document.getElementById("track-red");
const trackBlue = document.getElementById("track-blue");
const trackPurple = document.getElementById("track-purple");
const trackFire = document.getElementById("track-fire");

const labelRed = document.getElementById("label-red");
const labelBlue = document.getElementById("label-blue");
const labelPurple = document.getElementById("label-purple");
const labelFire = document.getElementById("label-fire");

const audio = new CursedAudio();
const vfx = new HollowPurpleVFX();
const gesture = new GestureController();

let handLandmarker = null;
let cameraReady = false;
let showSkeleton = false;
let lastVideoTime = -1;
let latestHands = [];
let running = false;

let canvasW = window.innerWidth;
let canvasH = window.innerHeight;

// Wire one-shot VFX + SFX callbacks
gesture.onMerge = (x, y) => {
  vfx.triggerMergeBurst(x, y);
  audio.playMerge();
};

gesture.onFire = (x, y) => {
  vfx.triggerFire(x, y, canvasW, canvasH);
  audio.playFire();
};

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvasW = window.innerWidth;
  canvasH = window.innerHeight;
  canvas.width = Math.floor(canvasW * dpr);
  canvas.height = Math.floor(canvasH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

function updateModeLabels(mode) {
  if (mode === "one-hand") {
    labelRed.textContent = "1. Telunjuk = Merah";
    labelBlue.textContent = "2. +Jari Tengah (V) = Biru";
    labelPurple.textContent = "3. Rapatkan 2 Jari = Ungu";
    labelFire.textContent = "4. Buka 5 Jari = Tembak!";
  } else if (mode === "two-hand") {
    labelRed.textContent = "1. Telunjuk Tangan 1 = Merah";
    labelBlue.textContent = "2. Telunjuk Tangan 2 = Biru";
    labelPurple.textContent = "3. Dekatkan Tangan = Ungu";
    labelFire.textContent = "4. Buka Telapak = Tembak!";
  } else {
    labelRed.textContent = "1. Gerakkan Mouse = Merah";
    labelBlue.textContent = "2. Klik = Muncul Biru";
    labelPurple.textContent = "3. Klik/Tahan = Gabung Ungu";
    labelFire.textContent = "4. Klik / Spasi = Tembak!";
  }
}

function setModeUI(mode) {
  gesture.setMode(mode);
  modeButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  updateModeLabels(mode);
}

async function initMediaPipe() {
  if (handLandmarker) return handLandmarker;
  loadingStatus.textContent = "Memuat model pelacakan tangan MediaPipe...";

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
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  } catch {
    // Fallback to CPU delegate if WebGL GPU delegate unavailable
    handLandmarker = await HandLandmarker.createFromOptions(filesetResolver, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  return handLandmarker;
}

async function startCamera() {
  audio.unlock();
  btnStartCam.disabled = true;
  try {
    loadingStatus.textContent = "Meminta izin kamera...";
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60, min: 30 },
        facingMode: "user",
      },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    cameraReady = true;

    await initMediaPipe();
    loadingStatus.textContent = "Siap!";
    startOverlay.classList.add("hidden");
    if (!running) startLoop();
  } catch (err) {
    console.error(err);
    loadingStatus.textContent =
      "Gagal membuka kamera (" + (err.message || err.name) + "). Kamu bisa coba Mode Demo Mouse dulu.";
    btnStartCam.disabled = false;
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

function drawMirroredVideoCover(rect) {
  if (!cameraReady || video.readyState < 2) {
    // Stylized dark domain background when camera is off (Demo Mode)
    const grad = ctx.createRadialGradient(
      canvasW * 0.5,
      canvasH * 0.5,
      40,
      canvasW * 0.5,
      canvasH * 0.5,
      Math.max(canvasW, canvasH) * 0.8
    );
    grad.addColorStop(0, "#141226");
    grad.addColorStop(1, "#05050a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Subtle grid lines for spatial depth
    ctx.save();
    ctx.strokeStyle = "rgba(180, 120, 255, 0.06)";
    ctx.lineWidth = 1;
    const step = 48;
    for (let x = 0; x < canvasW; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvasH);
      ctx.stroke();
    }
    for (let y = 0; y < canvasH; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvasW, y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const { offsetX, offsetY, drawW, drawH } = rect;
  ctx.save();
  ctx.translate(canvasW, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, offsetX, offsetY, drawW, drawH);

  // Hardware-accelerated chromatic RGB split ghosting right after Hollow Purple blast
  if (vfx.rgbSplit > 0.02) {
    const shift = vfx.rgbSplit * 16;
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.24 * vfx.rgbSplit;
    ctx.drawImage(video, offsetX - shift, offsetY, drawW, drawH);
    ctx.drawImage(video, offsetX + shift, offsetY - shift * 0.25, drawW, drawH);
  }

  ctx.restore();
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

  statePill.className = "state-pill state-" + state.toLowerCase();
  trackRed.classList.toggle("active", state === "RED");
  trackBlue.classList.toggle("active", state === "BLUE" || state === "DUAL");
  trackPurple.classList.toggle("active", state === "MERGING" || state === "PURPLE");
  trackFire.classList.toggle("active", state === "FIRE");

  if (state === "IDLE") {
    stateText.textContent =
      gesture.mode === "two-hand"
        ? "SIAP — Angkat Jari Tangan 1 (Merah)"
        : "SIAP — Angkat Telunjuk (Merah) atau Jari Tengah (Biru)";
  } else if (state === "RED") {
    stateText.textContent = "術式反転「赫」 RED AKTIF — Tambah Jari Tengah (Biru)";
  } else if (state === "BLUE") {
    stateText.textContent = "術式順転「蒼」 BLUE AKTIF — Tambah Telunjuk (Merah)";
  } else if (state === "DUAL") {
    stateText.textContent = "RED + BLUE — Rapatkan untuk Gabung jadi UNGU!";
  } else if (state === "MERGING") {
    stateText.textContent = "MENYATU... 虚式「茈」";
  } else if (state === "PURPLE") {
    stateText.textContent = "虚式「茈」 HOLLOW PURPLE — Buka 5 Jari untuk TEMBAK!";
  } else if (state === "FIRE") {
    stateText.textContent = "💥 KYOSHIKI: MURASAKI!!";
  }
}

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

    // Run MediaPipe inference when a new video frame is available
    if (
      gesture.mode !== "demo" &&
      cameraReady &&
      handLandmarker &&
      video.readyState >= 2 &&
      video.currentTime !== lastVideoTime
    ) {
      lastVideoTime = video.currentTime;
      const result = handLandmarker.detectForVideo(video, now);
      latestHands = result.landmarks || [];
    }

    const videoRect = getVideoCoverRect();

    // Update gesture state machine
    const { analyzedHands, state } = gesture.update(dt, latestHands, canvasW, canvasH, videoRect);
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

    // Update ambient audio levels
    audio.updateAmbient(gesture.red.alpha, gesture.blue.alpha, gesture.purple.alpha);

    // Active hand anchor for post-blast residual smoke & sparks ("tangan masih panas")
    const handAnchor = analyzedHands.length
      ? analyzedHands[0].palmCenter
      : gesture.mode === "demo"
      ? { x: gesture.demo.x, y: gesture.demo.y }
      : null;

    // Update VFX simulation
    const targetVignette = state === "PURPLE" || state === "MERGING" ? 0.9 : state === "DUAL" ? 0.35 : 0;
    vfx.update(dt, targetVignette, handAnchor);

    // Render pass
    const shake = vfx.getShakeOffset();
    ctx.save();
    ctx.translate(shake.x, shake.y);

    drawMirroredVideoCover(videoRect);
    vfx.drawCinematicVignette(ctx, canvasW, canvasH);
    vfx.drawAfterEffects(ctx, canvasW, canvasH, handAnchor);
    drawHandSkeleton(analyzedHands);

    // Draw Red & Blue magnetic lightning when approaching
    if (gesture.red.alpha > 0.2 && gesture.blue.alpha > 0.2) {
      vfx.drawMagneticLink(
        ctx,
        gesture.red.x,
        gesture.red.y,
        gesture.blue.x,
        gesture.blue.y,
        gesture.closeness
      );
    }

    // Draw energy orbs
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

    // Particles, shockwaves & Hollow Purple Blast
    vfx.drawParticlesAndShockwaves(ctx);

    ctx.restore();

    // Screen-space flash + Kanji overlay
    vfx.drawOverlayEffects(ctx, canvasW, canvasH);
  }

  requestAnimationFrame(frame);
}

// UI Events
btnStartCam.addEventListener("click", startCamera);
btnStartDemo.addEventListener("click", startDemoMode);

modeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    audio.unlock();
    const targetMode = btn.dataset.mode;
    setModeUI(targetMode);
    if (targetMode !== "demo" && !cameraReady) {
      startCamera();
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
  btnSound.textContent = next ? "🔊 Audio" : "🔇 Mute";
});

btnFire.addEventListener("click", () => {
  audio.unlock();
  gesture.manualFire(canvasW, canvasH);
});

window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    audio.unlock();
    gesture.manualFire(canvasW, canvasH);
  }
});

// Mouse interactions for Demo Mode
canvas.addEventListener("pointermove", (e) => {
  gesture.demo.x = e.clientX;
  gesture.demo.y = e.clientY;
});

canvas.addEventListener("pointerdown", () => {
  audio.unlock();
  gesture.demoAdvanceClick(canvasW, canvasH);
});

canvas.addEventListener("pointerup", () => {
  gesture.demo.down = false;
});
