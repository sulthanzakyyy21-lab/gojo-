/**
 * 60FPS Canvas VFX Engine for Gojo Satoru's Red, Blue, and Hollow Purple.
 * Uses additive blending, outward repulsion (Red), inward attraction (Blue),
 * procedural midpoint-displacement lightning arcs, and shockwave cannon blasts.
 */
export class HollowPurpleVFX {
  constructor() {
    this.particles = [];
    this.shockwaves = [];
    this.time = 0;
    this.shake = 0;
    this.flash = 0;
    this.flashColor = "#e0a6ff";
    this.vignetteLevel = 0;
    this.kanjiAlpha = 0;
    this.kanjiText = "";
    this.kanjiSub = "";

    // Active projectile state
    this.blast = null;

    // Post-explosion "Full Gojo" after-effect state (~2.5s)
    this.afterEffect = null;
    this.smokePuffs = [];
    this.shards = [];
    this.rgbSplit = 0;
  }

  triggerMergeBurst(x, y) {
    this.shake = Math.max(this.shake, 14);
    this.flash = 0.45;
    this.flashColor = "#d98cff";
    this.kanjiText = "虚式「茈」";
    this.kanjiSub = "HOLLOW TECHNIQUE: PURPLE";
    this.kanjiAlpha = 1.0;

    this.shockwaves.push({
      x,
      y,
      r: 12,
      maxR: 260,
      speed: 780,
      color: "rgba(216, 130, 255, 1)",
      lineWidth: 6,
    });

    for (let i = 0; i < 65; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 120 + Math.random() * 440;
      const colors = ["#ff3366", "#00d0ff", "#c45cff", "#ffffff"];
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2 + Math.random() * 4.5,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        color: colors[i % colors.length],
        drag: 0.94,
      });
    }
  }

  triggerFire(x, y, canvasW, canvasH) {
    this.shake = 32;
    this.flash = 0.85;
    this.flashColor = "#f5d6ff";
    this.kanjiText = "虚式「茈」";
    this.kanjiSub = "KYOSHIKI : MURASAKI";
    this.kanjiAlpha = 1.35;

    const maxRadius = Math.hypot(canvasW, canvasH) * 0.72;
    this.blast = {
      x,
      y,
      age: 0,
      duration: 0.95,
      maxRadius,
    };

    // Initialize 2.55s "Full Gojo" Shatter + Void Darkness After-Effect
    this.rgbSplit = 1.0;
    const screenDiag = Math.hypot(canvasW, canvasH);
    const { cracks, webRings, holePts } = this._generateShatter(x, y, screenDiag * 0.58);
    this.afterEffect = {
      x,
      y,
      age: 0,
      duration: 2.65,
      cracks,
      webRings,
      holePts,
      handSparkTimer: 0,
    };

    // Flying & falling broken glass/reality shards (with gravity + 3D tumble)
    this.shards = [];
    for (let i = 0; i < 42; i++) {
      const isLarge = i < 26;
      const ang = Math.random() * Math.PI * 2;
      const dist = isLarge ? 18 + Math.random() * 170 : 10 + Math.random() * 90;
      const spd = isLarge ? 90 + Math.random() * 290 : 180 + Math.random() * 420;
      const size = isLarge ? 14 + Math.random() * 30 : 5 + Math.random() * 10;
      const sides = 3 + Math.floor(Math.random() * 3);
      const pts = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2 + (Math.random() - 0.5) * 0.65;
        const r = size * (0.45 + Math.random() * 0.75);
        pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      }
      this.shards.push({
        x: x + Math.cos(ang) * dist,
        y: y + Math.sin(ang) * dist,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (isLarge ? 95 : 150),
        gravity: isLarge ? 460 + Math.random() * 240 : 620 + Math.random() * 260,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 6.5,
        tilt: Math.random() * Math.PI * 2,
        vtilt: (Math.random() - 0.5) * 7.5,
        pts,
        isLarge,
        life: 1.85 + Math.random() * 0.85,
        maxLife: 2.7,
      });
    }

    // Billowing cursed purple smoke plumes at crater
    for (let i = 0; i < 20; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * 130;
      this.smokePuffs.push({
        x: x + Math.cos(ang) * (15 + Math.random() * 55),
        y: y + Math.sin(ang) * (15 + Math.random() * 55),
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (18 + Math.random() * 35),
        r: 28 + Math.random() * 48,
        grow: 32 + Math.random() * 42,
        life: 1.6 + Math.random() * 1.0,
        maxLife: 2.6,
        alpha: 0.34 + Math.random() * 0.2,
        hue: i % 3 === 0 ? "dark" : "violet",
      });
    }

    // Slow-drifting lingering embers across screen
    for (let i = 0; i < 42; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * canvasW * 0.85,
        y: y + (Math.random() - 0.5) * canvasH * 0.75,
        vx: (Math.random() - 0.5) * 40,
        vy: -20 - Math.random() * 45,
        size: 1.8 + Math.random() * 3.4,
        life: 1.5 + Math.random() * 1.15,
        maxLife: 2.65,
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

    for (let i = 0; i < 150; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 280 + Math.random() * 1150;
      const colors = ["#ffffff", "#e2aaff", "#b44cff", "#6f1bff", "#ff4d8d", "#33d6ff"];
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.5 + Math.random() * 6,
        life: 0.55 + Math.random() * 0.65,
        maxLife: 1.2,
        color: colors[Math.floor(Math.random() * colors.length)],
        drag: 0.965,
        streak: true,
      });
    }
  }

  spawnRedParticles(x, y, radius, intensity) {
    // Red = Repulsion (particles push outward)
    const count = Math.ceil(3 * intensity);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 65 + Math.random() * 140;
      const startR = radius * (0.25 + Math.random() * 0.5);
      this.particles.push({
        x: x + Math.cos(angle) * startR,
        y: y + Math.sin(angle) * startR,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.8 + Math.random() * 3.2,
        life: 0.28 + Math.random() * 0.28,
        maxLife: 0.56,
        color: Math.random() > 0.35 ? "#ff2a55" : "#ff9b71",
        drag: 0.94,
      });
    }
  }

  spawnBlueParticles(x, y, radius, intensity) {
    // Blue = Attraction (particles spiral inward)
    const count = Math.ceil(3 * intensity);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = radius * (1.8 + Math.random() * 1.9);
      const px = x + Math.cos(angle) * dist;
      const py = y + Math.sin(angle) * dist;
      const tangent = angle + Math.PI * 0.5;
      const pull = 120 + Math.random() * 110;
      const swirl = 70 + Math.random() * 80;
      this.particles.push({
        x: px,
        y: py,
        vx: -Math.cos(angle) * pull + Math.cos(tangent) * swirl,
        vy: -Math.sin(angle) * pull + Math.sin(tangent) * swirl,
        size: 1.6 + Math.random() * 2.8,
        life: 0.3 + Math.random() * 0.22,
        maxLife: 0.52,
        color: Math.random() > 0.35 ? "#00c8ff" : "#b8f2ff",
        drag: 0.96,
      });
    }
  }

  spawnPurpleParticles(x, y, radius, intensity) {
    const count = Math.ceil(5 * intensity);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = radius * (0.5 + Math.random() * 1.5);
      const tangent = angle + (Math.random() > 0.5 ? 1 : -1) * Math.PI * 0.5;
      const speed = 70 + Math.random() * 170;
      this.particles.push({
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        vx: Math.cos(tangent) * speed + Math.cos(angle) * 45,
        vy: Math.sin(tangent) * speed + Math.sin(angle) * 45,
        size: 2 + Math.random() * 3.8,
        life: 0.32 + Math.random() * 0.34,
        maxLife: 0.66,
        color: Math.random() > 0.4 ? "#c768ff" : "#ffffff",
        drag: 0.95,
      });
    }
  }

  _generateShatter(cx, cy, maxLen) {
    const cracks = [];
    const mainCount = 14;
    const steps = 6;

    // 1. Jagged central void-crater polygon ("lubang hancur hitam")
    const holePts = [];
    for (let i = 0; i < mainCount; i++) {
      const baseAngle = (i / mainCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
      const holeR = 46 + Math.random() * 44;
      holePts.push({
        x: cx + Math.cos(baseAngle) * holeR,
        y: cy + Math.sin(baseAngle) * holeR,
      });

      const len = maxLen * (0.62 + Math.random() * 0.45);
      const pts = [{ x: cx, y: cy }];
      let px = cx;
      let py = cy;
      let curAng = baseAngle;
      const branches = [];

      for (let s = 1; s <= steps; s++) {
        curAng += (Math.random() - 0.5) * 0.36;
        const stepLen = (len / steps) * (0.78 + Math.random() * 0.45);
        px += Math.cos(curAng) * stepLen;
        py += Math.sin(curAng) * stepLen;
        pts.push({ x: px, y: py });

        // Secondary branching fracture
        if (s >= 2 && s <= 5 && Math.random() > 0.36) {
          const bAng = curAng + (Math.random() > 0.5 ? 1 : -1) * (0.45 + Math.random() * 0.55);
          const bLen = stepLen * (0.75 + Math.random() * 0.85);
          const midX = px + Math.cos(bAng) * bLen * 0.5 + (Math.random() - 0.5) * 12;
          const midY = py + Math.sin(bAng) * bLen * 0.5 + (Math.random() - 0.5) * 12;
          const endX = px + Math.cos(bAng + (Math.random() - 0.5) * 0.35) * bLen;
          const endY = py + Math.sin(bAng + (Math.random() - 0.5) * 0.35) * bLen;
          branches.push([
            { x: px, y: py },
            { x: midX, y: midY },
            { x: endX, y: endY },
          ]);
        }
      }
      cracks.push({ pts, branches });
    }

    // 2. Concentric spiderweb glass-break rings connecting adjacent radial fractures
    const webRings = [];
    const ringSteps = [1, 2, 3];
    for (const st of ringSteps) {
      const segs = [];
      for (let i = 0; i < mainCount; i++) {
        if (Math.random() < 0.16) continue; // slight natural gaps
        const a = cracks[i].pts[st];
        const b = cracks[(i + 1) % mainCount].pts[st];
        const midX = (a.x + b.x) * 0.5 + (Math.random() - 0.5) * 14;
        const midY = (a.y + b.y) * 0.5 + (Math.random() - 0.5) * 14;
        segs.push([a, { x: midX, y: midY }, b]);
      }
      webRings.push(segs);
    }

    return { cracks, webRings, holePts };
  }

  update(dt, targetVignette, handAnchor = null) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 42);
    this.flash = Math.max(0, this.flash - dt * 1.9);
    this.kanjiAlpha = Math.max(0, this.kanjiAlpha - dt * 0.85);
    this.rgbSplit = Math.max(0, this.rgbSplit - dt * 1.65);

    const afterVignette = this.afterEffect
      ? Math.max(0, 1 - this.afterEffect.age / this.afterEffect.duration) * 0.55
      : 0;
    const effectiveVignette = Math.max(targetVignette, afterVignette);
    this.vignetteLevel += (effectiveVignette - this.vignetteLevel) * Math.min(1, dt * 6);

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.floaty) {
        p.x += (p.vx + Math.sin(this.time * 4 + p.phase) * 24) * dt;
        p.y += p.vy * dt;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      const dragPow = Math.pow(p.drag || 0.95, dt * 60);
      p.vx *= dragPow;
      p.vy *= dragPow;
    }

    // Cap particle count for guaranteed 60FPS smoothness
    if (this.particles.length > 460) {
      this.particles.splice(0, this.particles.length - 460);
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.r += s.speed * dt;
      if (s.r >= s.maxR) {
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

    // Update falling & tumbling shattered shards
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

    // Update blast
    if (this.blast) {
      this.blast.age += dt;
      if (this.blast.age >= this.blast.duration) {
        this.blast = null;
      }
    }

    // Update 2.5s Full Gojo After-Effect + hand residual wisps/sparks
    if (this.afterEffect) {
      this.afterEffect.age += dt;
      const remain = 1 - this.afterEffect.age / this.afterEffect.duration;
      if (remain <= 0) {
        this.afterEffect = null;
      } else if (handAnchor && this.afterEffect.age > 0.25) {
        this.afterEffect.handSparkTimer += dt;
        if (this.afterEffect.handSparkTimer >= 0.055) {
          this.afterEffect.handSparkTimer = 0;
          // Thin smoke wisp rising from user's hand ("tangan masih panas")
          this.smokePuffs.push({
            x: handAnchor.x + (Math.random() - 0.5) * 32,
            y: handAnchor.y + (Math.random() - 0.5) * 20,
            vx: (Math.random() - 0.5) * 18,
            vy: -38 - Math.random() * 32,
            r: 10 + Math.random() * 14,
            grow: 20 + Math.random() * 16,
            life: 0.65 + Math.random() * 0.35,
            maxLife: 1.0,
            alpha: 0.26 * remain,
            hue: "violet",
          });
          // Residual micro-ember
          this.particles.push({
            x: handAnchor.x + (Math.random() - 0.5) * 38,
            y: handAnchor.y + (Math.random() - 0.5) * 28,
            vx: (Math.random() - 0.5) * 55,
            vy: -45 - Math.random() * 60,
            size: 1.5 + Math.random() * 2.3,
            life: 0.35 + Math.random() * 0.3,
            maxLife: 0.65,
            color: Math.random() > 0.45 ? "#e0a6ff" : "#ffffff",
            drag: 0.96,
          });
        }
      }
    }
  }

  getShakeOffset() {
    if (this.shake <= 0.1) return { x: 0, y: 0 };
    return {
      x: (Math.random() - 0.5) * this.shake,
      y: (Math.random() - 0.5) * this.shake,
    };
  }

  drawCinematicVignette(ctx, w, h) {
    if (this.vignetteLevel <= 0.01) return;
    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.2,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72
    );
    grad.addColorStop(0, "rgba(18, 4, 34, 0)");
    grad.addColorStop(1, `rgba(14, 2, 28, ${0.72 * this.vignetteLevel})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  drawOrb(ctx, x, y, radius, type, alpha = 1) {
    if (alpha <= 0.01 || radius <= 1) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha;

    const pulse = 1 + Math.sin(this.time * 14 + (type === "blue" ? 2 : 0)) * 0.07;
    const r = radius * pulse;

    let inner, mid, outer, ringColor;
    if (type === "red") {
      inner = "#ffffff";
      mid = "#ff244c";
      outer = "rgba(190, 0, 35, 0)";
      ringColor = "rgba(255, 90, 120, 0.75)";
    } else if (type === "blue") {
      inner = "#ffffff";
      mid = "#00bfff";
      outer = "rgba(0, 50, 210, 0)";
      ringColor = "rgba(100, 225, 255, 0.75)";
    } else {
      // Hollow Purple
      inner = "#ffffff";
      mid = "#c052ff";
      outer = "rgba(75, 0, 160, 0)";
      ringColor = "rgba(225, 160, 255, 0.9)";
    }

    // 1. Wide ambient aura
    const aura = ctx.createRadialGradient(x, y, r * 0.1, x, y, r * 2.65);
    aura.addColorStop(0, inner);
    aura.addColorStop(0.28, mid);
    aura.addColorStop(0.65, type === "purple" ? "rgba(128, 20, 255, 0.35)" : "rgba(0,0,0,0)");
    aura.addColorStop(1, outer);
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.65, 0, Math.PI * 2);
    ctx.fill();

    // 2. Dense plasma core
    const core = ctx.createRadialGradient(x, y, 0, x, y, r * 1.15);
    core.addColorStop(0, "#ffffff");
    core.addColorStop(0.42, type === "purple" ? "#f1d4ff" : "#fff2f5");
    core.addColorStop(0.7, mid);
    core.addColorStop(1, outer);
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.15, 0, Math.PI * 2);
    ctx.fill();

    // 3. Rotating cursed energy orbital rings
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = type === "purple" ? 2.4 : 1.7;
    const ringCount = type === "purple" ? 3 : 2;
    for (let i = 0; i < ringCount; i++) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(this.time * (2.6 + i * 1.4) * (i % 2 === 0 ? 1 : -1));
      ctx.scale(1, 0.42 + i * 0.14);
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.28 + i * 0.22), 0, Math.PI * 1.55);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Hollow Purple crackling tendrils around orb
    if (type === "purple") {
      const bolts = 5;
      for (let b = 0; b < bolts; b++) {
        const ang = (this.time * 4 + b * ((Math.PI * 2) / bolts)) + Math.sin(this.time * 9 + b) * 0.5;
        const dist = r * (1.7 + Math.random() * 0.95);
        this.drawLightning(
          ctx,
          x + Math.cos(ang) * r * 0.4,
          y + Math.sin(ang) * r * 0.4,
          x + Math.cos(ang) * dist,
          y + Math.sin(ang) * dist,
          "#e5b3ff",
          1.8,
          14
        );
      }
    }

    ctx.restore();
  }

  drawLightning(ctx, x1, y1, x2, y2, color = "#e0a6ff", width = 2.2, displace = 24) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.lineCap = "round";

    const segments = 6;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const mx = x1 + (x2 - x1) * t + (Math.random() - 0.5) * displace;
      const my = y1 + (y2 - y1) * t + (Math.random() - 0.5) * displace;
      ctx.lineTo(mx, my);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  drawMagneticLink(ctx, rx, ry, bx, by, closeness) {
    // closeness in [0..1]
    if (closeness <= 0.05) return;
    const count = 1 + Math.floor(closeness * 3);
    for (let i = 0; i < count; i++) {
      const col = i === 0 ? "#e29cff" : i === 1 ? "#ff4d79" : "#40d4ff";
      this.drawLightning(ctx, rx, ry, bx, by, col, 1.4 + closeness * 2.4, 18 + closeness * 28);
    }
  }

  drawParticlesAndShockwaves(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // Shockwave rings
    for (const s of this.shockwaves) {
      const progress = s.r / s.maxR;
      const alpha = Math.max(0, 1 - progress);
      ctx.globalAlpha = alpha * 0.9;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1, s.lineWidth * (1 - progress * 0.7));
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Particles
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;

      if (p.streak) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * 0.65;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.032, p.y - p.vy * 0.032);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.45 + alpha * 0.55), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Active Hollow Purple Cannon Blast (expanding toward camera!)
    if (this.blast) {
      const t = this.blast.age / this.blast.duration;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const radius = 55 + easeOut * this.blast.maxRadius;
      const fade = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.45);

      const { x, y } = this.blast;
      const grad = ctx.createRadialGradient(x, y, radius * 0.08, x, y, radius);
      grad.addColorStop(0, `rgba(255, 255, 255, ${fade})`);
      grad.addColorStop(0.28, `rgba(235, 180, 255, ${fade * 0.95})`);
      grad.addColorStop(0.58, `rgba(162, 48, 255, ${fade * 0.8})`);
      grad.addColorStop(0.85, `rgba(74, 0, 155, ${fade * 0.35})`);
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");

      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();

      // Void distortion ring
      ctx.strokeStyle = `rgba(255, 255, 255, ${fade * 0.9})`;
      ctx.lineWidth = Math.max(2, 16 * fade);
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.78, 0, Math.PI * 2);
      ctx.stroke();

      // Radiating blast lightning
      if (fade > 0.25) {
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2 + this.time * 8;
          this.drawLightning(
            ctx,
            x + Math.cos(ang) * radius * 0.2,
            y + Math.sin(ang) * radius * 0.2,
            x + Math.cos(ang) * radius * 0.95,
            y + Math.sin(ang) * radius * 0.95,
            "#f0ccff",
            3 * fade,
            34
          );
        }
      }
    }

    ctx.restore();
  }

  drawAfterEffects(ctx, w, h, handAnchor = null) {
    // 0. Deep Void Blackout / Darkness Eclipse when shot fires
    if (this.afterEffect) {
      const { x, y, age, duration } = this.afterEffect;
      const t = age / duration;
      // Fast snap to pitch darkness right on impact, hold dark ~1.1s, then smoothly lift
      const snapIn = Math.min(1, age / 0.12);
      const liftOut = t < 0.44 ? 1 : Math.max(0, 1 - Math.pow((t - 0.44) / 0.56, 1.35));
      const darkStrength = snapIn * liftOut;

      if (darkStrength > 0.01) {
        ctx.save();
        // Full-screen abyssal darkness overlay (camera visibly plunges into dark void)
        const darkGrad = ctx.createRadialGradient(
          x,
          y,
          30,
          x,
          y,
          Math.hypot(w, h) * 0.72
        );
        darkGrad.addColorStop(0, `rgba(6, 1, 14, ${0.84 * darkStrength})`);
        darkGrad.addColorStop(0.45, `rgba(4, 1, 10, ${0.74 * darkStrength})`);
        darkGrad.addColorStop(1, `rgba(0, 0, 4, ${0.88 * darkStrength})`);
        ctx.fillStyle = darkGrad;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }

    // 1. Billowing cursed purple smoke plumes (normal blending so dark smoke reads cleanly)
    if (this.smokePuffs.length > 0) {
      ctx.save();
      for (const sm of this.smokePuffs) {
        const t = sm.life / sm.maxLife;
        const fade = Math.sin(Math.min(1, (1 - t) * 4) * Math.PI * 0.5) * t;
        const a = sm.alpha * fade;
        if (a <= 0.008) continue;

        const g = ctx.createRadialGradient(sm.x, sm.y, sm.r * 0.1, sm.x, sm.y, sm.r);
        if (sm.hue === "dark") {
          g.addColorStop(0, `rgba(10, 2, 22, ${a * 1.35})`);
          g.addColorStop(0.55, `rgba(45, 8, 86, ${a * 0.7})`);
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
        } else {
          g.addColorStop(0, `rgba(148, 52, 235, ${a})`);
          g.addColorStop(0.5, `rgba(82, 16, 150, ${a * 0.55})`);
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sm.x, sm.y, sm.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Jagged Black Destruction Crater + Full-Screen Shatter Web
    if (this.afterEffect) {
      const { x, y, age, duration, cracks, webRings, holePts } = this.afterEffect;
      const t = age / duration;
      const easeIn = Math.min(1, age / 0.14);
      const fadeOut = t < 0.48 ? 1 : Math.max(0, 1 - (t - 0.48) / 0.52);
      const alpha = easeIn * fadeOut;

      if (alpha > 0.01) {
        // 2a. Abyssal black destroyed hole at impact point
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(holePts[0].x, holePts[0].y);
        for (let i = 1; i < holePts.length; i++) {
          ctx.lineTo(holePts[i].x, holePts[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(2, 0, 6, ${0.92 * alpha})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(210, 130, 255, ${0.9 * alpha})`;
        ctx.lineWidth = 3.2;
        ctx.shadowColor = "#b44cff";
        ctx.shadowBlur = 18;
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
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i].x, pts[i].y);
          }
          ctx.stroke();
        };

        // Pass A: wide violet fracture glow
        ctx.strokeStyle = `rgba(175, 65, 255, ${0.58 * alpha})`;
        ctx.lineWidth = 7;
        for (const c of cracks) {
          strokePath(c.pts);
          for (const b of c.branches) strokePath(b);
        }
        ctx.lineWidth = 4;
        for (const ring of webRings) {
          for (const seg of ring) strokePath(seg);
        }

        // Pass B: razor-sharp white-lavender glass cracks
        ctx.strokeStyle = `rgba(250, 232, 255, ${0.94 * alpha})`;
        ctx.lineWidth = 2.0;
        for (const c of cracks) {
          strokePath(c.pts);
          for (const b of c.branches) strokePath(b);
        }
        ctx.lineWidth = 1.4;
        for (const ring of webRings) {
          for (const seg of ring) strokePath(seg);
        }

        // Residual electric crackles snapping along random shatter lines
        if (fadeOut > 0.18 && Math.random() > 0.42) {
          const pick = cracks[Math.floor(Math.random() * cracks.length)];
          const pA = pick.pts[1];
          const pB = pick.pts[pick.pts.length - 1];
          this.drawLightning(ctx, pA.x, pA.y, pB.x, pB.y, "#edd0ff", 1.9 * fadeOut, 18);
        }

        ctx.restore();
      }

      // 3. Residual micro-lightning dancing on user's hand ("tangan masih panas")
      if (handAnchor && age > 0.25 && fadeOut > 0.12 && Math.random() > 0.62) {
        const ang = Math.random() * Math.PI * 2;
        const len = 28 + Math.random() * 44;
        this.drawLightning(
          ctx,
          handAnchor.x + (Math.random() - 0.5) * 18,
          handAnchor.y + (Math.random() - 0.5) * 18,
          handAnchor.x + Math.cos(ang) * len,
          handAnchor.y + Math.sin(ang) * len,
          "#dca0ff",
          1.5 * fadeOut,
          14
        );
      }
    }

    // 4. Falling & tumbling dark shattered glass shards + rubble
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
        for (let i = 1; i < sh.pts.length; i++) {
          ctx.lineTo(sh.pts[i].x, sh.pts[i].y);
        }
        ctx.closePath();

        // Dark broken void interior + sharp glowing fractured rim
        ctx.fillStyle = sh.isLarge
          ? `rgba(14, 4, 28, ${0.86 * a})`
          : `rgba(24, 6, 44, ${0.92 * a})`;
        ctx.fill();

        ctx.strokeStyle = sh.isLarge
          ? `rgba(235, 195, 255, ${0.92 * a})`
          : `rgba(185, 95, 255, ${0.8 * a})`;
        ctx.lineWidth = sh.isLarge ? 1.6 : 1.1;
        ctx.stroke();

        // Subtle glass specular glint on large shards
        if (sh.isLarge && sh.pts.length >= 3) {
          ctx.beginPath();
          ctx.moveTo(sh.pts[0].x * 0.7, sh.pts[0].y * 0.7);
          ctx.lineTo(sh.pts[1].x * 0.7, sh.pts[1].y * 0.7);
          ctx.strokeStyle = `rgba(255, 255, 255, ${0.55 * a})`;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    }
  }

  drawOverlayEffects(ctx, w, h) {
    // Chromatic RGB split edge glaze (crimson left + electric cyan right) during initial aftershock
    if (this.rgbSplit > 0.02) {
      const s = this.rgbSplit;
      ctx.save();
      ctx.globalCompositeOperation = "screen";

      const redEdge = ctx.createLinearGradient(0, 0, w * 0.45, 0);
      redEdge.addColorStop(0, `rgba(255, 35, 85, ${0.32 * s})`);
      redEdge.addColorStop(1, "rgba(255, 35, 85, 0)");
      ctx.fillStyle = redEdge;
      ctx.fillRect(0, 0, w * 0.45, h);

      const blueEdge = ctx.createLinearGradient(w, 0, w * 0.55, 0);
      blueEdge.addColorStop(0, `rgba(0, 195, 255, ${0.32 * s})`);
      blueEdge.addColorStop(1, "rgba(0, 195, 255, 0)");
      ctx.fillStyle = blueEdge;
      ctx.fillRect(w * 0.55, 0, w * 0.45, h);
      ctx.restore();
    }

    // Chromatic flash
    if (this.flash > 0.01) {
      ctx.save();
      ctx.globalAlpha = this.flash * 0.55;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Dramatic Japanese Kanji Callout
    if (this.kanjiAlpha > 0.02 && this.kanjiText) {
      const a = Math.min(1, this.kanjiAlpha);
      ctx.save();
      ctx.textAlign = "center";
      ctx.globalAlpha = a;

      ctx.font = `900 ${Math.min(72, Math.max(38, w * 0.055))}px "Yu Mincho", "Hiragino Mincho ProN", serif`;
      ctx.shadowColor = "#b44cff";
      ctx.shadowBlur = 28;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(this.kanjiText, w * 0.5, h * 0.24);

      ctx.font = `700 ${Math.min(16, Math.max(12, w * 0.014))}px "Segoe UI", sans-serif`;
      ctx.fillStyle = "#e6b8ff";
      ctx.shadowBlur = 12;
      ctx.fillText(this.kanjiSub, w * 0.5, h * 0.24 + 28);
      ctx.restore();
    }
  }
}
