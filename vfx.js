/**
 * High-Performance 60FPS Mobile-Friendly VFX Engine for Gojo Satoru.
 * Key optimizations for smooth mobile FPS:
 *  - ZERO ctx.shadowBlur calls (eliminates CPU Gaussian blur stalls on iOS/Android)
 *  - Pre-baked offscreen canvas glow/smoke sprites (GPU quad blits instead of per-frame gradients)
 *  - Supports thrown/fired RED (Repulsion), BLUE (Gravity Vortex Implosion), and HOLLOW PURPLE (Void Shatter & Blackout)
 */
export class HollowPurpleVFX {
  constructor(isMobile = false) {
    this.isMobile = isMobile;
    this.maxParticles = isMobile ? 160 : 340;
    this.particles = [];
    this.shockwaves = [];
    this.projectiles = []; // Thrown Red / Blue energy projectiles
    this.time = 0;
    this.shake = 0;
    this.flash = 0;
    this.flashColor = "#e0a6ff";
    this.vignetteLevel = 0;
    this.kanjiAlpha = 0;
    this.kanjiText = "";
    this.kanjiSub = "";
    this.kanjiColor = "#b44cff";

    this.blast = null;
    this.afterEffect = null;
    this.smokePuffs = [];
    this.shards = [];
    this.rgbSplit = 0;

    // Optional callback fired at the exact moment a thrown orb detonates in the distance
    this.onProjectileDetonate = null;

    // Pre-bake glow & smoke sprites ONCE for ultra-fast GPU blitting
    this.sprites = {
      red: this._bakeOrbSprite(128, "#ffffff", "#ff2a55", "rgba(210,0,40,0.32)"),
      blue: this._bakeOrbSprite(128, "#ffffff", "#00c8ff", "rgba(0,75,230,0.34)"),
      purple: this._bakeOrbSprite(160, "#ffffff", "#c452ff", "rgba(115,15,240,0.42)"),
      smokeViolet: this._bakeSmokeSprite(96, "rgba(148,52,235,0.65)", "rgba(75,16,140,0.28)"),
      smokeDark: this._bakeSmokeSprite(96, "rgba(12,2,24,0.8)", "rgba(45,8,86,0.35)"),
      smokeRed: this._bakeSmokeSprite(96, "rgba(255,40,80,0.55)", "rgba(120,0,28,0.22)"),
      smokeBlue: this._bakeSmokeSprite(96, "rgba(0,185,255,0.55)", "rgba(0,45,140,0.22)"),
    };
  }

  _bakeOrbSprite(size, coreColor, midColor, haloColor) {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    const half = size * 0.5;

    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, coreColor);
    grad.addColorStop(0.18, coreColor);
    grad.addColorStop(0.38, midColor);
    grad.addColorStop(0.68, haloColor);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  _bakeSmokeSprite(size, inner, mid) {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    const half = size * 0.5;
    const grad = g.createRadialGradient(half, half, half * 0.08, half, half, half);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.55, mid);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  triggerMergeBurst(x, y) {
    this.shake = Math.max(this.shake, 13);
    this.flash = 0.4;
    this.flashColor = "#d98cff";
    this.kanjiText = "虚式「茈」";
    this.kanjiSub = "HOLLOW PURPLE";
    this.kanjiColor = "#b44cff";
    this.kanjiAlpha = 0.95;

    this.shockwaves.push({
      x,
      y,
      r: 14,
      maxR: 240,
      speed: 760,
      color: "rgba(216, 130, 255, 1)",
      lineWidth: 5,
    });

    const n = this.isMobile ? 28 : 50;
    const colors = ["#ff3366", "#00d0ff", "#c45cff", "#ffffff"];
    for (let i = 0; i < n; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 110 + Math.random() * 380;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2 + Math.random() * 4,
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
        color: colors[i & 3],
        drag: 0.94,
      });
    }
  }

  /**
   * Launch RED, BLUE, or HOLLOW PURPLE:
   *  - receding = false (Front Cam & Mode 2 Tangan):
   *      SMALL -> 100% FULL SCREEN at center -> Anime Impact Frame -> DETONATE!
   *  - receding = true (Rear Cam + Mode 1 Tangan — POV Gojo):
   *      BIG at hand -> ROCKETS FAST & FAR into distant horizon (shrinking to a tiny dot!) -> DETONATE IN DISTANCE!
   */
  triggerThrow(type, x, y, receding, canvasW, canvasH) {
    const isPurple = type === "purple";
    const fullScreenRadius = Math.hypot(canvasW, canvasH) * (isPurple ? 0.74 : 0.68);

    this.shake = Math.max(this.shake, isPurple ? 10 : 7);
    this.flash = receding ? (isPurple ? 0.14 : 0.1) : isPurple ? 0.18 : 0.12;
    this.flashColor = "#ffffff";

    if (receding) {
      // Rear-camera POV: starts BIG near hand, rockets FAST & FAR into the distance before detonating!
      const startR = isPurple ? 62 : 42;
      const endR = isPurple ? 11 : 7;
      this.projectiles.push({
        type,
        receding: true,
        startX: x,
        startY: y,
        targetX: canvasW * 0.5,
        targetY: canvasH * 0.44,
        x,
        y,
        age: 0,
        flyDuration: isPurple ? 0.54 : 0.48,
        impactDuration: 0.055,
        phase: "fly",
        impactAge: 0,
        startRadius: startR,
        endRadius: endR,
        radius: startR,
        progress: 0,
        ringTimer: 0,
        trail: [{ x, y, r: startR }],
        canvasW,
        canvasH,
      });
    } else {
      // Front-camera & Mode 2 Tangan: SMALL -> 100% FULL SCREEN engulfment -> Impact Frame -> DETONATE!
      this.projectiles.push({
        type,
        receding: false,
        startX: x,
        startY: y,
        targetX: canvasW * 0.5,
        targetY: canvasH * 0.5,
        x,
        y,
        age: 0,
        flyDuration: isPurple ? 0.72 : 0.62,
        impactDuration: isPurple ? 0.09 : 0.07,
        phase: "fly",
        impactAge: 0,
        startRadius: isPurple ? 26 : 16,
        endRadius: fullScreenRadius,
        radius: isPurple ? 26 : 16,
        progress: 0,
        ringTimer: 0,
        trail: [{ x, y, r: isPurple ? 26 : 16 }],
        canvasW,
        canvasH,
      });
    }

    // Crisp white-tinted anime launch ring at finger release
    this.shockwaves.push({
      x,
      y,
      r: 8,
      maxR: isPurple ? 160 : 120,
      speed: 740,
      color: "rgba(255, 255, 255, 0.9)",
      lineWidth: 3.5,
    });
  }

  _detonateProjectile(proj) {
    const { type, x, y, canvasW, canvasH } = proj;

    if (this.onProjectileDetonate) {
      this.onProjectileDetonate(type, x, y);
    }

    // HOLLOW PURPLE detonates into the full Void Shatter + Blackout destruction!
    if (type === "purple") {
      this.triggerFire(x, y, canvasW, canvasH);
      return;
    }

    const isRed = type === "red";
    const maxR = Math.min(canvasW, canvasH) * (isRed ? 0.62 : 0.56);

    this.shake = Math.max(this.shake, isRed ? 24 : 20);
    this.flash = Math.max(this.flash, isRed ? 0.52 : 0.42);
    this.flashColor = isRed ? "#ff8ca3" : "#9be8ff";
    this.rgbSplit = Math.max(this.rgbSplit, 0.55);
    this.kanjiText = isRed ? "術式反転「赫」" : "術式順転「蒼」";
    this.kanjiSub = isRed ? "REVERSAL : RED" : "LAPSE : BLUE";
    this.kanjiColor = isRed ? "#ff2a55" : "#00b8ff";
    this.kanjiAlpha = 1.05;

    // Signature shockwaves
    for (let k = 0; k < 2; k++) {
      this.shockwaves.push({
        x,
        y,
        r: isRed ? 18 + k * 20 : maxR * (0.75 + k * 0.15),
        maxR: isRed ? maxR * (0.9 + k * 0.18) : 12,
        speed: isRed ? 1150 + k * 280 : -(950 + k * 240), // Blue IMPLODES inward!
        color: isRed
          ? k === 0
            ? "#ffffff"
            : "rgba(255, 48, 88, 0.95)"
          : k === 0
          ? "#ffffff"
          : "rgba(0, 200, 255, 0.95)",
        lineWidth: 8 - k * 2,
      });
    }

    const pCount = this.isMobile ? 42 : 85;
    for (let i = 0; i < pCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      if (isRed) {
        // RED: violent outward repulsion explosion
        const spd = 220 + Math.random() * 820;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: 2.2 + Math.random() * 4.8,
          life: 0.45 + Math.random() * 0.45,
          maxLife: 0.9,
          color: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#ff2a55" : "#ff8a5c",
          drag: 0.95,
          streak: true,
        });
      } else {
        // BLUE: intense gravitational vortex swirling INWARD toward core!
        const dist = 70 + Math.random() * maxR * 0.65;
        const px = x + Math.cos(ang) * dist;
        const py = y + Math.sin(ang) * dist;
        const tangent = ang + Math.PI * 0.5;
        const pull = 340 + Math.random() * 420;
        const swirl = 220 + Math.random() * 240;
        this.particles.push({
          x: px,
          y: py,
          vx: -Math.cos(ang) * pull + Math.cos(tangent) * swirl,
          vy: -Math.sin(ang) * pull + Math.sin(tangent) * swirl,
          size: 2 + Math.random() * 4.2,
          life: 0.42 + Math.random() * 0.4,
          maxLife: 0.82,
          color: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#00c8ff" : "#5e7bff",
          drag: 0.96,
          streak: true,
        });
      }
    }

    // Residual tinted smoke puffs (using pre-baked sprites)
    const smCount = this.isMobile ? 6 : 11;
    for (let i = 0; i < smCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 30 + Math.random() * 110;
      this.smokePuffs.push({
        x: x + Math.cos(ang) * 24,
        y: y + Math.sin(ang) * 24,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        r: 26 + Math.random() * 36,
        grow: 28 + Math.random() * 28,
        life: 0.9 + Math.random() * 0.55,
        maxLife: 1.45,
        alpha: 0.42,
        sprite: isRed ? this.sprites.smokeRed : this.sprites.smokeBlue,
      });
    }
  }

  triggerFire(x, y, canvasW, canvasH) {
    this.shake = 30;
    this.flash = 0.82;
    this.flashColor = "#f5d6ff";
    this.kanjiText = "虚式「茈」";
    this.kanjiSub = "KYOSHIKI : MURASAKI";
    this.kanjiColor = "#b44cff";
    this.kanjiAlpha = 1.3;

    const maxRadius = Math.hypot(canvasW, canvasH) * 0.72;
    this.blast = {
      x,
      y,
      age: 0,
      duration: 0.92,
      maxRadius,
    };

    // Initialize 2.55s "Full Gojo" Shatter + Void Darkness After-Effect
    this.rgbSplit = 1.0;
    const screenDiag = Math.hypot(canvasW, canvasH);
    const { cracks, webRings, holePts } = this._generateShatter(x, y, screenDiag * 0.56);
    this.afterEffect = {
      x,
      y,
      age: 0,
      duration: 2.55,
      cracks,
      webRings,
      holePts,
      handSparkTimer: 0,
    };

    // Flying & falling broken shards (tuned count for mobile smoothness)
    this.shards = [];
    const shardTotal = this.isMobile ? 22 : 38;
    const largeCut = Math.floor(shardTotal * 0.62);
    for (let i = 0; i < shardTotal; i++) {
      const isLarge = i < largeCut;
      const ang = Math.random() * Math.PI * 2;
      const dist = isLarge ? 18 + Math.random() * 150 : 10 + Math.random() * 85;
      const spd = isLarge ? 90 + Math.random() * 270 : 170 + Math.random() * 380;
      const size = isLarge ? 14 + Math.random() * 26 : 5 + Math.random() * 10;
      const sides = 3 + Math.floor(Math.random() * 3);
      const pts = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
        const r = size * (0.45 + Math.random() * 0.75);
        pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      }
      this.shards.push({
        x: x + Math.cos(ang) * dist,
        y: y + Math.sin(ang) * dist,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (isLarge ? 90 : 140),
        gravity: isLarge ? 460 + Math.random() * 220 : 600 + Math.random() * 240,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 6,
        tilt: Math.random() * Math.PI * 2,
        vtilt: (Math.random() - 0.5) * 7,
        pts,
        isLarge,
        life: 1.75 + Math.random() * 0.8,
        maxLife: 2.55,
      });
    }

    // Pre-baked smoke plumes
    const puffCount = this.isMobile ? 10 : 18;
    for (let i = 0; i < puffCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * 125;
      this.smokePuffs.push({
        x: x + Math.cos(ang) * (15 + Math.random() * 50),
        y: y + Math.sin(ang) * (15 + Math.random() * 50),
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (18 + Math.random() * 32),
        r: 30 + Math.random() * 44,
        grow: 30 + Math.random() * 36,
        life: 1.55 + Math.random() * 0.95,
        maxLife: 2.5,
        alpha: 0.42 + Math.random() * 0.22,
        sprite: i % 3 === 0 ? this.sprites.smokeDark : this.sprites.smokeViolet,
      });
    }

    // Lingering slow embers
    const emberCount = this.isMobile ? 18 : 34;
    for (let i = 0; i < emberCount; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * canvasW * 0.85,
        y: y + (Math.random() - 0.5) * canvasH * 0.75,
        vx: (Math.random() - 0.5) * 38,
        vy: -20 - Math.random() * 42,
        size: 1.8 + Math.random() * 3.2,
        life: 1.45 + Math.random() * 1.1,
        maxLife: 2.55,
        color: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#d580ff" : "#8f3bff",
        drag: 0.992,
        floaty: true,
        phase: Math.random() * Math.PI * 2,
      });
    }

    for (let k = 0; k < 3; k++) {
      this.shockwaves.push({
        x,
        y,
        r: 20 + k * 25,
        maxR: maxRadius * (0.9 + k * 0.18),
        speed: 1350 + k * 340,
        color: k === 0 ? "#ffffff" : "rgba(195, 95, 255, 0.95)",
        lineWidth: 10 - k * 2,
      });
    }

    const blastCount = this.isMobile ? 55 : 120;
    const colors = ["#ffffff", "#e2aaff", "#b44cff", "#6f1bff", "#ff4d8d", "#33d6ff"];
    for (let i = 0; i < blastCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 280 + Math.random() * 1050;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.4 + Math.random() * 5.2,
        life: 0.5 + Math.random() * 0.55,
        maxLife: 1.05,
        color: colors[i % colors.length],
        drag: 0.965,
        streak: true,
      });
    }
  }

  spawnRedParticles(x, y, radius, intensity) {
    const count = this.isMobile ? (Math.random() < 0.75 ? 1 : 2) : Math.ceil(2.5 * intensity);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 65 + Math.random() * 135;
      const startR = radius * (0.25 + Math.random() * 0.45);
      this.particles.push({
        x: x + Math.cos(angle) * startR,
        y: y + Math.sin(angle) * startR,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.8 + Math.random() * 3,
        life: 0.26 + Math.random() * 0.24,
        maxLife: 0.5,
        color: Math.random() > 0.35 ? "#ff2a55" : "#ff9b71",
        drag: 0.94,
      });
    }
  }

  spawnBlueParticles(x, y, radius, intensity) {
    const count = this.isMobile ? (Math.random() < 0.75 ? 1 : 2) : Math.ceil(2.5 * intensity);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = radius * (1.75 + Math.random() * 1.75);
      const px = x + Math.cos(angle) * dist;
      const py = y + Math.sin(angle) * dist;
      const tangent = angle + Math.PI * 0.5;
      const pull = 120 + Math.random() * 105;
      const swirl = 70 + Math.random() * 75;
      this.particles.push({
        x: px,
        y: py,
        vx: -Math.cos(angle) * pull + Math.cos(tangent) * swirl,
        vy: -Math.sin(angle) * pull + Math.sin(tangent) * swirl,
        size: 1.6 + Math.random() * 2.6,
        life: 0.28 + Math.random() * 0.2,
        maxLife: 0.48,
        color: Math.random() > 0.35 ? "#00c8ff" : "#b8f2ff",
        drag: 0.96,
      });
    }
  }

  spawnPurpleParticles(x, y, radius, intensity) {
    const count = this.isMobile ? 2 : Math.ceil(4 * intensity);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = radius * (0.5 + Math.random() * 1.4);
      const tangent = angle + (Math.random() > 0.5 ? 1 : -1) * Math.PI * 0.5;
      const speed = 70 + Math.random() * 160;
      this.particles.push({
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        vx: Math.cos(tangent) * speed + Math.cos(angle) * 42,
        vy: Math.sin(tangent) * speed + Math.sin(angle) * 42,
        size: 2 + Math.random() * 3.4,
        life: 0.3 + Math.random() * 0.3,
        maxLife: 0.6,
        color: Math.random() > 0.4 ? "#c768ff" : "#ffffff",
        drag: 0.95,
      });
    }
  }

  _generateShatter(cx, cy, maxLen) {
    const cracks = [];
    const mainCount = this.isMobile ? 10 : 14;
    const steps = 5;

    const holePts = [];
    for (let i = 0; i < mainCount; i++) {
      const baseAngle = (i / mainCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
      const holeR = 44 + Math.random() * 40;
      holePts.push({
        x: cx + Math.cos(baseAngle) * holeR,
        y: cy + Math.sin(baseAngle) * holeR,
      });

      const len = maxLen * (0.6 + Math.random() * 0.42);
      const pts = [{ x: cx, y: cy }];
      let px = cx;
      let py = cy;
      let curAng = baseAngle;
      const branches = [];

      for (let s = 1; s <= steps; s++) {
        curAng += (Math.random() - 0.5) * 0.36;
        const stepLen = (len / steps) * (0.78 + Math.random() * 0.44);
        px += Math.cos(curAng) * stepLen;
        py += Math.sin(curAng) * stepLen;
        pts.push({ x: px, y: py });

        if (s >= 2 && s <= 4 && Math.random() > 0.4) {
          const bAng = curAng + (Math.random() > 0.5 ? 1 : -1) * (0.45 + Math.random() * 0.55);
          const bLen = stepLen * (0.75 + Math.random() * 0.8);
          branches.push([
            { x: px, y: py },
            {
              x: px + Math.cos(bAng) * bLen * 0.5 + (Math.random() - 0.5) * 10,
              y: py + Math.sin(bAng) * bLen * 0.5 + (Math.random() - 0.5) * 10,
            },
            { x: px + Math.cos(bAng) * bLen, y: py + Math.sin(bAng) * bLen },
          ]);
        }
      }
      cracks.push({ pts, branches });
    }

    const webRings = [];
    for (const st of [1, 2, 3]) {
      const segs = [];
      for (let i = 0; i < mainCount; i++) {
        if (Math.random() < 0.18) continue;
        const a = cracks[i].pts[st];
        const b = cracks[(i + 1) % mainCount].pts[st];
        segs.push([
          a,
          { x: (a.x + b.x) * 0.5 + (Math.random() - 0.5) * 12, y: (a.y + b.y) * 0.5 + (Math.random() - 0.5) * 12 },
          b,
        ]);
      }
      webRings.push(segs);
    }

    return { cracks, webRings, holePts };
  }

  update(dt, targetVignette, handAnchor = null) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 42);
    this.flash = Math.max(0, this.flash - dt * 2.0);
    this.kanjiAlpha = Math.max(0, this.kanjiAlpha - dt * 0.9);
    this.rgbSplit = Math.max(0, this.rgbSplit - dt * 1.75);

    const afterVignette = this.afterEffect
      ? Math.max(0, 1 - this.afterEffect.age / this.afterEffect.duration) * 0.55
      : 0;
    const effectiveVignette = Math.max(targetVignette, afterVignette);
    this.vignetteLevel += (effectiveVignette - this.vignetteLevel) * Math.min(1, dt * 6);

    // Update thrown Red / Blue / Purple projectiles rushing STRAIGHT TO CENTER until 100% FULL SCREEN -> Impact Frame -> DETONATE!
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];

      if (pr.phase === "impact") {
        // Brief blinding anime impact frame right at 100% screen fill before shattering/exploding!
        pr.impactAge += dt;
        pr.x = pr.targetX;
        pr.y = pr.targetY;
        pr.radius = pr.endRadius;
        if (pr.impactAge >= pr.impactDuration) {
          this._detonateProjectile(pr);
          this.projectiles.splice(i, 1);
        }
        continue;
      }

      pr.age += dt;
      const p = Math.min(1, pr.age / pr.flyDuration);
      pr.progress = p;

      if (pr.receding) {
        // Rear-camera POV: explosive fast launch rocketing FAR away into the distance (BIG -> tiny dot!)
        const moveEase = 1 - Math.pow(1 - p, 3.1);
        pr.x = pr.startX + (pr.targetX - pr.startX) * moveEase;
        pr.y = pr.startY + (pr.targetY - pr.startY) * moveEase;
        // Rapid 3D perspective shrink (1 / depth feel)
        const shrinkEase = 1 - Math.pow(1 - p, 2.2);
        pr.radius = pr.startRadius + (pr.endRadius - pr.startRadius) * shrinkEase;

        pr.trail.push({ x: pr.x, y: pr.y, r: pr.radius });
        if (pr.trail.length > 16) pr.trail.shift();

        // Fast sonic-boom depth rings left behind along the flight tunnel
        pr.ringTimer += dt;
        if (pr.ringTimer >= 0.065) {
          pr.ringTimer = 0;
          const ringCol =
            pr.type === "purple"
              ? "rgba(225, 165, 255, 0.8)"
              : pr.type === "red"
              ? "rgba(255, 110, 140, 0.8)"
              : "rgba(95, 225, 255, 0.8)";
          this.shockwaves.push({
            x: pr.x,
            y: pr.y,
            r: pr.radius * 0.8,
            maxR: pr.radius * 3.0,
            speed: 260,
            color: ringCol,
            lineWidth: Math.max(1.5, pr.radius * 0.1),
          });
        }

        if (pr.type === "red") {
          this.spawnRedParticles(pr.x, pr.y, pr.radius, 1);
        } else if (pr.type === "blue") {
          this.spawnBlueParticles(pr.x, pr.y, pr.radius, 1);
        } else {
          this.spawnPurpleParticles(pr.x, pr.y, pr.radius, 1);
        }
      } else {
        // Front-camera & Mode 2 Tangan: SMALL -> 100% FULL SCREEN at center!
        const moveEase = 1 - Math.pow(1 - p, 2.8);
        pr.x = pr.startX + (pr.targetX - pr.startX) * moveEase;
        pr.y = pr.startY + (pr.targetY - pr.startY) * moveEase;

        const sizeEase = Math.pow(p, 2.35);
        pr.radius = pr.startRadius + (pr.endRadius - pr.startRadius) * sizeEase;

        if (p > 0.55) {
          this.shake = Math.max(this.shake, (p - 0.55) * (pr.type === "purple" ? 26 : 16));
        }

        pr.trail.push({ x: pr.x, y: pr.y, r: pr.radius });
        if (pr.trail.length > 10) pr.trail.shift();

        pr.ringTimer += dt;
        if (pr.ringTimer >= 0.095 && p < 0.88) {
          pr.ringTimer = 0;
          const ringCol =
            pr.type === "purple"
              ? "rgba(235, 195, 255, 0.82)"
              : pr.type === "red"
              ? "rgba(255, 165, 185, 0.82)"
              : "rgba(175, 240, 255, 0.82)";
          this.shockwaves.push({
            x: pr.x,
            y: pr.y,
            r: pr.radius * 0.72,
            maxR: pr.radius * 1.9,
            speed: 340,
            color: ringCol,
            lineWidth: 2.5,
          });
        }

        if (p < 0.85) {
          if (pr.type === "red") {
            this.spawnRedParticles(pr.x, pr.y, Math.min(pr.radius, 90), 1);
          } else if (pr.type === "blue") {
            this.spawnBlueParticles(pr.x, pr.y, Math.min(pr.radius, 90), 1);
          } else {
            this.spawnPurpleParticles(pr.x, pr.y, Math.min(pr.radius, 110), 1);
          }
        }
      }

      if (pr.age >= pr.flyDuration) {
        pr.phase = "impact";
        pr.impactAge = 0;
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.floaty) {
        p.x += (p.vx + Math.sin(this.time * 4 + p.phase) * 22) * dt;
        p.y += p.vy * dt;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      const dragPow = Math.pow(p.drag || 0.95, dt * 60);
      p.vx *= dragPow;
      p.vy *= dragPow;
    }

    if (this.particles.length > this.maxParticles) {
      this.particles.splice(0, this.particles.length - this.maxParticles);
    }

    // Update shockwaves (supports both expanding & Blue inward imploding rings!)
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.r += s.speed * dt;
      if ((s.speed > 0 && s.r >= s.maxR) || (s.speed < 0 && s.r <= s.maxR)) {
        this.shockwaves.splice(i, 1);
      }
    }

    // Update smoke plumes
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const sm = this.smokePuffs[i];
      sm.life -= dt;
      if (sm.life <= 0) {
        this.smokePuffs.splice(i, 1);
        continue;
      }
      sm.x += sm.vx * dt;
      sm.y += sm.vy * dt;
      sm.vx *= Math.pow(0.96, dt * 60);
      sm.vy *= Math.pow(0.97, dt * 60);
      sm.r += sm.grow * dt;
    }

    // Update falling shattered shards
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const sh = this.shards[i];
      sh.life -= dt;
      if (sh.life <= 0) {
        this.shards.splice(i, 1);
        continue;
      }
      sh.vy += sh.gravity * dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.vx *= Math.pow(0.985, dt * 60);
      sh.rot += sh.vrot * dt;
      sh.tilt += sh.vtilt * dt;
    }

    // Update Hollow Purple blast
    if (this.blast) {
      this.blast.age += dt;
      if (this.blast.age >= this.blast.duration) {
        this.blast = null;
      }
    }

    // Update 2.55s Full Gojo After-Effect + hand residual smoke/sparks
    if (this.afterEffect) {
      this.afterEffect.age += dt;
      const remain = 1 - this.afterEffect.age / this.afterEffect.duration;
      if (remain <= 0) {
        this.afterEffect = null;
      } else if (handAnchor && this.afterEffect.age > 0.25) {
        this.afterEffect.handSparkTimer += dt;
        const interval = this.isMobile ? 0.095 : 0.06;
        if (this.afterEffect.handSparkTimer >= interval) {
          this.afterEffect.handSparkTimer = 0;
          this.smokePuffs.push({
            x: handAnchor.x + (Math.random() - 0.5) * 28,
            y: handAnchor.y + (Math.random() - 0.5) * 18,
            vx: (Math.random() - 0.5) * 16,
            vy: -36 - Math.random() * 28,
            r: 12 + Math.random() * 14,
            grow: 18 + Math.random() * 14,
            life: 0.6 + Math.random() * 0.3,
            maxLife: 0.9,
            alpha: 0.34 * remain,
            sprite: this.sprites.smokeViolet,
          });
          this.particles.push({
            x: handAnchor.x + (Math.random() - 0.5) * 34,
            y: handAnchor.y + (Math.random() - 0.5) * 24,
            vx: (Math.random() - 0.5) * 50,
            vy: -42 - Math.random() * 55,
            size: 1.5 + Math.random() * 2.2,
            life: 0.32 + Math.random() * 0.25,
            maxLife: 0.57,
            color: Math.random() > 0.45 ? "#e0a6ff" : "#ffffff",
            drag: 0.96,
          });
        }
      }
    }
  }

  getShakeOffset() {
    if (this.shake <= 0.15) return { x: 0, y: 0 };
    return {
      x: (Math.random() - 0.5) * this.shake,
      y: (Math.random() - 0.5) * this.shake,
    };
  }

  drawCinematicVignette(ctx, w, h) {
    if (this.vignetteLevel <= 0.02) return;
    // Fast solid-edge dark tint on mobile (avoids full-screen radial gradient per frame)
    ctx.fillStyle = `rgba(14, 2, 28, ${0.42 * this.vignetteLevel})`;
    ctx.fillRect(0, 0, w, h);
  }

  drawOrb(ctx, x, y, radius, type, alpha = 1) {
    if (alpha <= 0.01 || radius <= 1) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha;

    const pulse = 1 + Math.sin(this.time * 14 + (type === "blue" ? 2 : 0)) * 0.07;
    const r = radius * pulse;

    // 1. Pre-baked high-luminosity GPU sprite blit (20x faster than radial gradients!)
    const sprite =
      type === "red" ? this.sprites.red : type === "blue" ? this.sprites.blue : this.sprites.purple;
    const drawR = r * 2.75;
    ctx.drawImage(sprite, x - drawR, y - drawR, drawR * 2, drawR * 2);

    // 2. Crisp white-hot center dot
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.arc(x, y, r * 0.36, 0, Math.PI * 2);
    ctx.fill();

    // 3. Rotating cursed energy orbital rings
    ctx.strokeStyle =
      type === "red"
        ? "rgba(255, 110, 135, 0.78)"
        : type === "blue"
        ? "rgba(110, 230, 255, 0.78)"
        : "rgba(225, 165, 255, 0.9)";
    ctx.lineWidth = type === "purple" ? 2.3 : 1.7;
    const ringCount = type === "purple" ? (this.isMobile ? 2 : 3) : 2;
    for (let i = 0; i < ringCount; i++) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(this.time * (2.6 + i * 1.4) * (i % 2 === 0 ? 1 : -1));
      ctx.scale(1, 0.42 + i * 0.14);
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.25 + i * 0.22), 0, Math.PI * 1.55);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Hollow Purple crackling tendrils (zero shadowBlur!)
    if (type === "purple") {
      const bolts = this.isMobile ? 3 : 5;
      for (let b = 0; b < bolts; b++) {
        const ang = this.time * 4 + b * ((Math.PI * 2) / bolts) + Math.sin(this.time * 9 + b) * 0.5;
        const dist = r * (1.65 + Math.random() * 0.85);
        this.drawLightning(
          ctx,
          x + Math.cos(ang) * r * 0.4,
          y + Math.sin(ang) * r * 0.4,
          x + Math.cos(ang) * dist,
          y + Math.sin(ang) * dist,
          "#d896ff",
          1.7,
          13
        );
      }
    }

    ctx.restore();
  }

  /**
   * Ultra-fast GPU lightning using 2-pass layered strokes (ZERO shadowBlur!).
   * Dynamically scales jagged segments with bolt distance so long full-screen arcs stay crisp.
   */
  drawLightning(ctx, x1, y1, x2, y2, color = "#e0a6ff", width = 2.2, displace = 22) {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const segments = Math.max(5, Math.min(12, Math.round(dist / 52)));
    const pts = [{ x: x1, y: y1 }];
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      // Taper displacement near endpoints so bolt stays tightly anchored to both orbs
      const envelope = Math.sin(t * Math.PI);
      pts.push({
        x: x1 + (x2 - x1) * t + (Math.random() - 0.5) * displace * (0.45 + envelope * 0.9),
        y: y1 + (y2 - y1) * t + (Math.random() - 0.5) * displace * (0.45 + envelope * 0.9),
      });
    }
    pts.push({ x: x2, y: y2 });

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Outer colored glow stroke
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.globalAlpha = 0.48;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * 3.2;
    ctx.stroke();

    // Crisp bright inner core stroke
    ctx.globalAlpha = 0.96;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * ALWAYS bridges Red and Blue with crackling lightning whenever BOTH are active,
   * even across the entire screen! Escalates in thickness & bolt count as they get closer.
   */
  drawMagneticLink(ctx, rx, ry, bx, by, closeness) {
    const c = Math.max(0, Math.min(1, closeness));
    const maxBolts = this.isMobile ? 3 : 4;
    // Always draw at least 2 crackling bolts (1 violet bridge + 1 crimson/cyan harmonic) even at max distance!
    const count = Math.min(maxBolts, 2 + Math.floor(c * 2));
    const dist = Math.hypot(bx - rx, by - ry);
    const disp = Math.min(54, 18 + dist * 0.08 + c * 16);

    for (let i = 0; i < count; i++) {
      const col = i === 0 ? "#d580ff" : i === 1 ? "#ff4d79" : i === 2 ? "#33d6ff" : "#ffffff";
      const w = (i === 0 ? 1.8 : 1.3) + c * 1.8;
      this.drawLightning(ctx, rx, ry, bx, by, col, w, disp);
    }
  }

  /**
   * Subtle MAPPA-style anime white star-flare & anamorphic white core sheen!
   */
  _drawAnimeWhiteFlare(ctx, x, y, radius, intensity = 1) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // 1. Crisp pure-white inner hot core bloom
    ctx.globalAlpha = 0.85 * intensity;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.46, 0, Math.PI * 2);
    ctx.fill();

    // 2. Subtle white outer halo ring
    ctx.globalAlpha = 0.52 * intensity;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.5, radius * 0.06);
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.88, 0, Math.PI * 2);
    ctx.stroke();

    // 3. Razor-sharp horizontal + vertical anime 4-point white light flare (tapered diamond rays)
    const drawRay = (len, thick, angle) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -thick, len, 0);
      ctx.quadraticCurveTo(0, thick, -len, 0);
      ctx.closePath();
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.restore();
    };

    ctx.globalAlpha = 0.78 * intensity;
    drawRay(radius * 2.55, Math.max(2, radius * 0.095), 0); // Wide horizontal anime lens gleam
    ctx.globalAlpha = 0.58 * intensity;
    drawRay(radius * 1.45, Math.max(1.5, radius * 0.075), Math.PI * 0.5); // Vertical cross-glint
    ctx.globalAlpha = 0.34 * intensity;
    drawRay(radius * 1.1, Math.max(1.2, radius * 0.045), Math.PI * 0.25); // Subtle diagonal glint
    drawRay(radius * 1.1, Math.max(1.2, radius * 0.045), -Math.PI * 0.25);

    ctx.restore();
  }

  drawProjectiles(ctx) {
    for (const pr of this.projectiles) {
      const p = pr.progress || 0;
      const w = pr.canvasW;
      const h = pr.canvasH;

      // Anime Impact Frame right before detonation!
      if (pr.phase === "impact") {
        ctx.save();
        if (pr.receding) {
          // Distant pinpoint blinding white star-flash right before distant boom!
          this._drawAnimeWhiteFlare(ctx, pr.x, pr.y, Math.min(w, h) * 0.28, 1.0);
        } else {
          const isFirstHalf = pr.impactAge < pr.impactDuration * 0.55;
          if (isFirstHalf) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
          } else {
            ctx.fillStyle =
              pr.type === "purple" ? "#190233" : pr.type === "red" ? "#33000d" : "#001933";
            ctx.fillRect(0, 0, w, h);
            this._drawAnimeWhiteFlare(ctx, pr.x, pr.y, Math.min(w, h) * 0.48, 1.0);
          }
        }
        ctx.restore();
        continue;
      }

      // Glowing trail
      if (pr.trail.length > 2 && (pr.receding || p < 0.75)) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        const trailFade = pr.receding ? 1 : 1 - p / 0.75;
        const trailCol =
          pr.type === "purple" ? "#c452ff" : pr.type === "red" ? "#ff2a55" : "#00c8ff";
        for (let i = 1; i < pr.trail.length; i++) {
          const p0 = pr.trail[i - 1];
          const p1 = pr.trail[i];
          const frac = (i / pr.trail.length) * trailFade;
          const segR = pr.receding ? p1.r || pr.radius : Math.min(pr.radius, 80);
          ctx.globalAlpha = frac * (pr.receding ? 0.65 : 0.42);
          ctx.strokeStyle = trailCol;
          ctx.lineWidth = Math.max(2, segR * 1.05 * frac);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();

          ctx.globalAlpha = frac * 0.8;
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = Math.max(1, segR * 0.34 * frac);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Smooth full-screen color-bloom veil ONLY for front-cam engulfment (NOT receding throws!)
      if (!pr.receding && p > 0.62) {
        const engulf = (p - 0.62) / 0.38;
        ctx.save();
        const veilCol =
          pr.type === "purple"
            ? `rgba(175, 70, 255, ${engulf * 0.85})`
            : pr.type === "red"
            ? `rgba(255, 42, 85, ${engulf * 0.85})`
            : `rgba(0, 190, 255, ${engulf * 0.85})`;
        ctx.fillStyle = veilCol;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // Main orb (growing toward lens OR shrinking fast into distance!)
      this.drawOrb(ctx, pr.x, pr.y, pr.radius, pr.type, 1);

      // Anime white flare
      const flareR = pr.receding
        ? Math.max(16, pr.radius * 1.45)
        : Math.min(pr.radius, Math.min(w, h) * 0.62);
      this._drawAnimeWhiteFlare(ctx, pr.x, pr.y, flareR, pr.receding ? 0.85 : 0.5 + p * 0.5);
    }
  }

  drawParticlesAndShockwaves(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // Shockwave rings
    for (const s of this.shockwaves) {
      const progress = s.speed > 0 ? s.r / s.maxR : 1 - s.r / Math.max(1, s.r + 300);
      const alpha = Math.max(0, Math.min(1, s.speed > 0 ? 1 - progress : 0.85));
      ctx.globalAlpha = alpha * 0.9;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1.5, s.lineWidth * (s.speed > 0 ? 1 - progress * 0.7 : 0.85));
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(1, s.r), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Particles
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;

      if (p.streak) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * 0.65;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        const r = p.size * (0.45 + alpha * 0.55);
        ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      }
    }

    // Active Hollow Purple Cannon Blast (using pre-baked purple sprite!)
    if (this.blast) {
      const t = this.blast.age / this.blast.duration;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const radius = 55 + easeOut * this.blast.maxRadius;
      const fade = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.45);
      const { x, y } = this.blast;

      ctx.globalAlpha = fade;
      ctx.drawImage(this.sprites.purple, x - radius, y - radius, radius * 2, radius * 2);

      // Void distortion ring
      ctx.strokeStyle = `rgba(255, 255, 255, ${fade * 0.9})`;
      ctx.lineWidth = Math.max(2, 14 * fade);
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.68, 0, Math.PI * 2);
      ctx.stroke();

      if (fade > 0.25) {
        const boltN = this.isMobile ? 4 : 6;
        for (let i = 0; i < boltN; i++) {
          const ang = (i / boltN) * Math.PI * 2 + this.time * 8;
          this.drawLightning(
            ctx,
            x + Math.cos(ang) * radius * 0.2,
            y + Math.sin(ang) * radius * 0.2,
            x + Math.cos(ang) * radius * 0.9,
            y + Math.sin(ang) * radius * 0.9,
            "#e5b3ff",
            2.6 * fade,
            30
          );
        }
      }
    }

    ctx.restore();
  }

  drawAfterEffects(ctx, w, h, handAnchor = null) {
    // 0. Deep Void Blackout / Darkness Eclipse (single fast fillRect — 60FPS!)
    if (this.afterEffect) {
      const { age, duration } = this.afterEffect;
      const t = age / duration;
      const snapIn = Math.min(1, age / 0.12);
      const liftOut = t < 0.44 ? 1 : Math.max(0, 1 - Math.pow((t - 0.44) / 0.56, 1.35));
      const darkStrength = snapIn * liftOut;

      if (darkStrength > 0.01) {
        ctx.fillStyle = `rgba(4, 1, 10, ${0.8 * darkStrength})`;
        ctx.fillRect(0, 0, w, h);
      }
    }

    // 1. Billowing smoke plumes (ultra-fast pre-baked sprite blits!)
    if (this.smokePuffs.length > 0) {
      ctx.save();
      for (const sm of this.smokePuffs) {
        const t = sm.life / sm.maxLife;
        const fade = Math.sin(Math.min(1, (1 - t) * 4) * Math.PI * 0.5) * t;
        const a = sm.alpha * fade;
        if (a <= 0.01) continue;
        ctx.globalAlpha = a;
        ctx.drawImage(sm.sprite, sm.x - sm.r, sm.y - sm.r, sm.r * 2, sm.r * 2);
      }
      ctx.restore();
    }

    // 2. Jagged Black Destruction Crater + Full-Screen Shatter Web (ZERO shadowBlur!)
    if (this.afterEffect) {
      const { age, duration, cracks, webRings, holePts } = this.afterEffect;
      const t = age / duration;
      const easeIn = Math.min(1, age / 0.14);
      const fadeOut = t < 0.48 ? 1 : Math.max(0, 1 - (t - 0.48) / 0.52);
      const alpha = easeIn * fadeOut;

      if (alpha > 0.01) {
        // 2a. Abyssal black destroyed hole at impact point (2-pass rim glow, zero shadowBlur)
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(holePts[0].x, holePts[0].y);
        for (let i = 1; i < holePts.length; i++) ctx.lineTo(holePts[i].x, holePts[i].y);
        ctx.closePath();
        ctx.fillStyle = `rgba(2, 0, 6, ${0.93 * alpha})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(175, 65, 255, ${0.55 * alpha})`;
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.strokeStyle = `rgba(240, 200, 255, ${0.92 * alpha})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();

        // 2b. Glowing shattered glass web across screen
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const strokePath = (pts) => {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.stroke();
        };

        ctx.strokeStyle = `rgba(175, 65, 255, ${0.55 * alpha})`;
        ctx.lineWidth = 6;
        for (const c of cracks) {
          strokePath(c.pts);
          for (const b of c.branches) strokePath(b);
        }
        ctx.lineWidth = 3.5;
        for (const ring of webRings) {
          for (const seg of ring) strokePath(seg);
        }

        ctx.strokeStyle = `rgba(250, 232, 255, ${0.92 * alpha})`;
        ctx.lineWidth = 1.8;
        for (const c of cracks) {
          strokePath(c.pts);
          for (const b of c.branches) strokePath(b);
        }
        ctx.lineWidth = 1.2;
        for (const ring of webRings) {
          for (const seg of ring) strokePath(seg);
        }

        if (fadeOut > 0.2 && Math.random() > 0.52) {
          const pick = cracks[Math.floor(Math.random() * cracks.length)];
          const pA = pick.pts[1];
          const pB = pick.pts[pick.pts.length - 1];
          this.drawLightning(ctx, pA.x, pA.y, pB.x, pB.y, "#edd0ff", 1.7 * fadeOut, 16);
        }

        ctx.restore();
      }

      // 3. Residual micro-lightning dancing on user's hand
      if (handAnchor && age > 0.25 && fadeOut > 0.14 && Math.random() > 0.68) {
        const ang = Math.random() * Math.PI * 2;
        const len = 26 + Math.random() * 40;
        this.drawLightning(
          ctx,
          handAnchor.x + (Math.random() - 0.5) * 16,
          handAnchor.y + (Math.random() - 0.5) * 16,
          handAnchor.x + Math.cos(ang) * len,
          handAnchor.y + Math.sin(ang) * len,
          "#dca0ff",
          1.4 * fadeOut,
          12
        );
      }
    }

    // 4. Falling & tumbling dark shattered glass shards
    if (this.shards.length > 0) {
      ctx.save();
      for (const sh of this.shards) {
        const a = Math.max(0, Math.min(1, (sh.life / sh.maxLife) * 1.35));
        ctx.save();
        ctx.translate(sh.x, sh.y);
        ctx.rotate(sh.rot);
        ctx.scale(Math.max(0.22, Math.abs(Math.cos(sh.tilt))), 1);
        ctx.beginPath();
        ctx.moveTo(sh.pts[0].x, sh.pts[0].y);
        for (let i = 1; i < sh.pts.length; i++) ctx.lineTo(sh.pts[i].x, sh.pts[i].y);
        ctx.closePath();

        ctx.fillStyle = sh.isLarge
          ? `rgba(14, 4, 28, ${0.86 * a})`
          : `rgba(24, 6, 44, ${0.92 * a})`;
        ctx.fill();

        ctx.strokeStyle = sh.isLarge
          ? `rgba(235, 195, 255, ${0.9 * a})`
          : `rgba(185, 95, 255, ${0.78 * a})`;
        ctx.lineWidth = sh.isLarge ? 1.5 : 1.0;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  drawOverlayEffects(ctx, w, h) {
    // Chromatic RGB edge glaze (simple flat bands — zero gradient allocs!)
    if (this.rgbSplit > 0.03) {
      const s = this.rgbSplit;
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = `rgba(255, 35, 85, ${0.22 * s})`;
      ctx.fillRect(0, 0, w * 0.25, h);
      ctx.fillStyle = `rgba(0, 195, 255, ${0.22 * s})`;
      ctx.fillRect(w * 0.75, 0, w * 0.25, h);
      ctx.restore();
    }

    // Chromatic flash
    if (this.flash > 0.015) {
      ctx.save();
      ctx.globalAlpha = this.flash * 0.52;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Dramatic Japanese Kanji Callout (ZERO shadowBlur — uses layered stroke glow!)
    if (this.kanjiAlpha > 0.02 && this.kanjiText) {
      const a = Math.min(1, this.kanjiAlpha);
      ctx.save();
      ctx.textAlign = "center";
      ctx.globalAlpha = a;

      const mainSize = Math.min(64, Math.max(32, w * 0.075));
      ctx.font = `900 ${mainSize}px "Yu Mincho", "Hiragino Mincho ProN", serif`;
      ctx.strokeStyle = this.kanjiColor;
      ctx.lineWidth = 7;
      ctx.lineJoin = "round";
      ctx.strokeText(this.kanjiText, w * 0.5, h * 0.24);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(this.kanjiText, w * 0.5, h * 0.24);

      ctx.font = `700 ${Math.min(15, Math.max(11, w * 0.028))}px -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = "#f2dcff";
      ctx.fillText(this.kanjiSub, w * 0.5, h * 0.24 + 26);
      ctx.restore();
    }
  }
}
