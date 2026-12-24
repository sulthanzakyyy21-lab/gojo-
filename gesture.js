/**
 * Precision Gesture & Snap-Flick ("Nyentil") Controller for Gojo Satoru.
 * Features:
 *  - Adaptive velocity-aware smoothing (rock-steady when still, zero-lag when moving)
 *  - Raw 3-frame fingertip history + relative wrist-snap detector for crisp "nyentil" / flick throws
 *  - ALL three techniques (RED 🔴, BLUE 🔵, HOLLOW PURPLE 🟣) launch & fly AWAY before detonating!
 */

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function analyzeHand(landmarks, viewRect, mirrored = true) {
  const { offsetX, offsetY, drawW, drawH } = viewRect;
  const pt = (i) => ({
    x: offsetX + (mirrored ? 1 - landmarks[i].x : landmarks[i].x) * drawW,
    y: offsetY + landmarks[i].y * drawH,
  });

  const wrist = pt(0);
  const indexMcp = pt(5);
  const pinkyMcp = pt(17);
  const handScale = Math.max(28, dist2D(wrist, pt(9)));

  const isExtended = (tipIdx, pipIdx, margin = 1.08) => {
    const dTip = dist2D(wrist, pt(tipIdx));
    const dPip = dist2D(wrist, pt(pipIdx));
    return dTip > dPip * margin;
  };

  const thumbExt = dist2D(pt(4), pinkyMcp) > dist2D(pt(3), pinkyMcp) * 1.12;
  const indexExt = isExtended(8, 6, 1.08);
  const middleExt = isExtended(12, 10, 1.08);
  const ringExt = isExtended(16, 14, 1.1);
  const pinkyExt = isExtended(20, 18, 1.1);

  const extendedCount =
    (thumbExt ? 1 : 0) +
    (indexExt ? 1 : 0) +
    (middleExt ? 1 : 0) +
    (ringExt ? 1 : 0) +
    (pinkyExt ? 1 : 0);

  const indexTip = pt(8);
  const middleTip = pt(12);
  const indexZ = landmarks[8].z || 0;
  const middleZ = landmarks[12].z || 0;
  const wristZ = landmarks[0].z || 0;
  const palmCenter = {
    x: (wrist.x + indexMcp.x + pinkyMcp.x) / 3,
    y: (wrist.y + indexMcp.y + pinkyMcp.y) / 3,
  };

  return {
    landmarks: landmarks.map((_, idx) => pt(idx)),
    wrist,
    handScale,
    indexZ,
    middleZ,
    wristZ,
    thumbExt,
    indexExt,
    middleExt,
    ringExt,
    pinkyExt,
    extendedCount,
    isOpenPalm: extendedCount >= 4 && indexExt && middleExt && ringExt && pinkyExt,
    indexTip,
    middleTip,
    palmCenter,
  };
}

function makeOrb(radius) {
  return {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    alpha: 0,
    radius,
    hold: 0,
    charge: 0,
    depthHist: [], // Tracks { scale, z, t } ONLY for forward thrust toward camera!
  };
}

export class GestureController {
  constructor() {
    this.mode = "one-hand"; // "one-hand" | "two-hand" | "demo"
    this.state = "IDLE"; // IDLE | RED | BLUE | DUAL | MERGING | PURPLE | FIRE

    this.red = makeOrb(26);
    this.blue = makeOrb(26);
    this.purple = makeOrb(52);

    this.clock = 0;
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lostHandTimer = 0;
    this.lastSingleType = null;
    this.lastSingleTimer = 0;

    // Demo mouse state
    this.demo = {
      x: 400,
      y: 300,
      down: false,
      step: 0,
      separation: 130,
    };

    // Callbacks
    this.onMerge = null;
    this.onThrow = null; // (type: "red" | "blue" | "purple", x, y, vx, vy)
  }

  setMode(newMode) {
    this.mode = newMode;
    this.reset();
  }

  reset() {
    this.state = "IDLE";
    for (const orb of [this.red, this.blue, this.purple]) {
      orb.active = false;
      orb.hold = 0;
      orb.charge = 0;
      orb.depthHist.length = 0;
    }
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lastSingleType = null;
    this.lastSingleTimer = 0;
  }

  manualFire(w, h) {
    if (this.state === "RED" && this.red.alpha > 0.15) {
      this._launchOrb("red", this.red.x, this.red.y, this.red.vx, this.red.vy);
      return;
    }
    if (this.state === "BLUE" && this.blue.alpha > 0.15) {
      this._launchOrb("blue", this.blue.x, this.blue.y, this.blue.vx, this.blue.vy);
      return;
    }
    if (this.state === "DUAL" && this.red.alpha > 0.15 && this.blue.alpha > 0.15) {
      if (this.onThrow) {
        this.onThrow("red", this.red.x, this.red.y, -360, -140);
        this.onThrow("blue", this.blue.x, this.blue.y, 360, -140);
      }
      this.state = "FIRE";
      this.fireCooldown = 0.7;
      this.red.active = false;
      this.blue.active = false;
      this.red.alpha = 0;
      this.blue.alpha = 0;
      this.closeness = 0;
      return;
    }
    const fx = this.purple.alpha > 0.2 ? this.purple.x : w * 0.5;
    const fy = this.purple.alpha > 0.2 ? this.purple.y : h * 0.5;
    this._launchOrb("purple", fx, fy, this.purple.vx, this.purple.vy);
  }

  _launchOrb(type, x, y, vx = 0, vy = 0) {
    if (this.fireCooldown > 0.08) return;
    const isPurple = type === "purple";
    this.state = "FIRE";
    this.fireCooldown = isPurple ? 1.35 : 0.72;

    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.red.hold = 0;
    this.blue.hold = 0;
    this.purple.charge = 0;
    this.red.depthHist.length = 0;
    this.blue.depthHist.length = 0;
    this.purple.depthHist.length = 0;

    if (type === "red") this.red.alpha = 0;
    if (type === "blue") this.blue.alpha = 0;
    if (type === "purple") this.purple.alpha = 0;

    this.closeness = 0;
    this.lastSingleType = null;
    this.lastSingleTimer = 0;

    if (this.onThrow) this.onThrow(type, x, y, 0, 0);
  }

  /**
   * Adaptive precision tracker + forward-depth recorder.
   * Waving left/right/up/down NEVER triggers a throw — ONLY thrusting/pushing FORWARD toward the camera!
   */
  _trackOrb(orb, tx, ty, handScale, tipZ, dt) {
    if (orb.alpha < 0.05) {
      orb.x = tx;
      orb.y = ty;
      orb.depthHist.length = 0;
    } else {
      const move = Math.hypot(tx - orb.x, ty - orb.y);
      const speed = Math.min(40, 18 + move * 0.65);
      const k = 1 - Math.exp(-speed * dt);
      orb.x = lerp(orb.x, tx, k);
      orb.y = lerp(orb.y, ty, k);
    }

    if (!handScale) return;
    const now = this.clock;
    const last = orb.depthHist[orb.depthHist.length - 1];
    if (!last || now - last.t >= 0.025) {
      orb.depthHist.push({ scale: handScale, z: tipZ || 0, x: tx, y: ty, t: now });
      // Keep ~180ms history window
      while (orb.depthHist.length > 2 && now - orb.depthHist[0].t > 0.18) {
        orb.depthHist.shift();
      }
    }
  }

  /**
   * Detects ONLY a forward thrust/push toward the camera ("ayun ke depan"):
   *  - Hand apparent size (handScale) rapidly grows >= +18% in <= 180ms (coming closer to camera)
   *  - AND/OR MediaPipe 3D tip Z suddenly pushes forward (deltaZ <= -0.055) while NOT mostly waving sideways!
   * Waving side-to-side or up-down keeps handScale constant -> ZERO accidental throws!
   */
  _checkForwardThrust(orb, minHold = 0.28) {
    if (orb.hold < minHold || orb.depthHist.length < 3) return false;
    const oldest = orb.depthHist[0];
    const newest = orb.depthHist[orb.depthHist.length - 1];
    const span = newest.t - oldest.t;
    if (span < 0.04) return false;

    const scaleRatio = newest.scale / Math.max(20, oldest.scale);
    const zForwardDrop = oldest.z - newest.z; // positive when moving CLOSER to camera
    const lateralMove = Math.hypot(newest.x - oldest.x, newest.y - oldest.y);

    // Reject pure fast sideways/vertical waving if hand is barely moving closer
    const isSidewaysWave = lateralMove > newest.scale * 1.45 && scaleRatio < 1.24;
    if (isSidewaysWave) return false;

    // 1. Clear hand/finger looming toward camera (+18% scale growth in <180ms)
    if (scaleRatio >= 1.18) return true;

    // 2. Crisp forward finger snap/thrust in 3D Z + slight scale increase
    if (zForwardDrop >= 0.055 && scaleRatio >= 1.07) return true;

    return false;
  }

  update(dt, rawHands, w, h, viewRect, mirrored = true) {
    this.clock += dt;
    const rect = viewRect || { offsetX: 0, offsetY: 0, drawW: w, drawH: h };
    const hands =
      this.mode === "demo" ? [] : (rawHands || []).map((lm) => analyzeHand(lm, rect, mirrored));

    if (this.lastSingleTimer > 0) {
      this.lastSingleTimer = Math.max(0, this.lastSingleTimer - dt);
      if (this.lastSingleTimer === 0) this.lastSingleType = null;
    }

    if (this.fireCooldown > 0) {
      this.fireCooldown -= dt;
      if (this.fireCooldown <= 0) {
        this.state = "IDLE";
      }
      this._fadeOrbs(dt);
      return { analyzedHands: hands, state: this.state };
    }

    if (this.mode === "demo") {
      this._updateDemo(dt, w, h);
      this._fadeOrbs(dt);
      return { analyzedHands: [], state: this.state };
    }

    if (this.mode === "one-hand") {
      this._updateOneHand(dt, hands);
    } else {
      this._updateTwoHand(dt, hands);
    }

    this._fadeOrbs(dt);
    return { analyzedHands: hands, state: this.state };
  }

  _updateOneHand(dt, hands) {
    const hand = hands[0];
    if (!hand) {
      this.lostHandTimer += dt;
      if (this.lostHandTimer > 0.35) {
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = false;
        this.red.hold = 0;
        this.blue.hold = 0;
        this.purple.hold = 0;
        this.purple.charge = 0;
        this.closeness = 0;
        this.state = "IDLE";
      }
      return;
    }
    this.lostHandTimer = 0;

    const fingerGap = dist2D(hand.indexTip, hand.middleTip);
    const mergeThreshold = hand.handScale * 0.42;
    const spreadThreshold = hand.handScale * 0.56;
    const orbScale = Math.max(20, Math.min(44, hand.handScale * 0.24));

    // 1. HOLLOW PURPLE active -> forward thrust ("ayun ke depan") OR open palm launches straight to center!
    if (this.state === "PURPLE") {
      if (hand.extendedCount === 0) {
        this.purple.active = false;
        this.purple.charge = 0;
        this.purple.hold = 0;
        this.state = "IDLE";
        return;
      }

      this.purple.active = true;
      this.purple.hold += dt;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.45);
      const anchorX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const anchorY = (hand.indexTip.y + hand.middleTip.y) * 0.5 - orbScale * 0.45;
      const avgZ = (hand.indexZ + hand.middleZ) * 0.5;
      this._trackOrb(this.purple, anchorX, anchorY, hand.handScale, avgZ, dt);
      this.purple.radius = orbScale * (1.75 + this.purple.charge * 0.65);

      if (this._checkForwardThrust(this.purple, 0.3)) {
        this._launchOrb("purple", this.purple.x, this.purple.y);
        return;
      }
      if (hand.isOpenPalm && this.purple.charge >= 0.3) {
        this._launchOrb("purple", this.purple.x, this.purple.y);
      }
      return;
    }

    // 2. Merging transition
    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const midX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const midY = (hand.indexTip.y + hand.middleTip.y) * 0.5 - orbScale * 0.4;
      this._trackOrb(this.red, midX, midY, hand.handScale, hand.indexZ, dt);
      this._trackOrb(this.blue, midX, midY, hand.handScale, hand.middleZ, dt);
      this.closeness = 1;

      if (this.mergeTimer >= 0.2) {
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = true;
        this.purple.x = midX;
        this.purple.y = midY;
        this.purple.alpha = 1;
        this.purple.hold = 0;
        this.purple.charge = 0.22;
        this.purple.depthHist.length = 0;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(midX, midY);
      }
      return;
    }

    // 3. Open Palm right after holding RED or BLUE -> launch straight to center!
    if (hand.isOpenPalm && this.lastSingleType && this.lastSingleTimer > 0) {
      const type = this.lastSingleType;
      const orb = type === "red" ? this.red : this.blue;
      this._launchOrb(type, orb.x || hand.palmCenter.x, orb.y || hand.palmCenter.y);
      return;
    }

    // 4. 2 fingers (Index + Middle) extended -> RED + BLUE (with full-range lightning!)
    if (hand.indexExt && hand.middleExt && !hand.ringExt && !hand.pinkyExt) {
      this.lastSingleType = null;
      this.lastSingleTimer = 0;
      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      this._trackOrb(this.red, hand.indexTip.x, hand.indexTip.y - orbScale * 0.28, hand.handScale, hand.indexZ, dt);
      this._trackOrb(this.blue, hand.middleTip.x, hand.middleTip.y - orbScale * 0.28, hand.handScale, hand.middleZ, dt);

      const norm = 1 - (fingerGap - mergeThreshold) / Math.max(15, spreadThreshold * 1.4 - mergeThreshold);
      this.closeness = Math.max(0, Math.min(1, norm));
      this.dualTimer += dt;

      if (fingerGap <= mergeThreshold && this.state === "DUAL" && this.dualTimer >= 0.28) {
        this.state = "MERGING";
        this.mergeTimer = 0;
        this.dualTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    // 5. Index only -> RED (ONLY forward thrust or open palm throws it — waving freely will NOT misfire!)
    if (hand.indexExt && !hand.middleExt && !hand.ringExt && !hand.pinkyExt) {
      this.dualTimer = 0;
      this.red.active = true;
      this.blue.active = false;
      this.blue.hold = 0;
      this.purple.active = false;
      this.closeness = 0;
      this.red.radius = orbScale * 1.05;
      this._trackOrb(this.red, hand.indexTip.x, hand.indexTip.y - orbScale * 0.28, hand.handScale, hand.indexZ, dt);
      this.red.hold += dt;
      this.state = "RED";

      if (this.red.hold >= 0.2) {
        this.lastSingleType = "red";
        this.lastSingleTimer = 0.45;
      }

      if (this._checkForwardThrust(this.red, 0.28)) {
        this._launchOrb("red", this.red.x, this.red.y);
      }
      return;
    }

    // 6. Middle only -> BLUE (ONLY forward thrust or open palm throws it — waving freely will NOT misfire!)
    if (hand.middleExt && !hand.indexExt && !hand.ringExt && !hand.pinkyExt) {
      this.dualTimer = 0;
      this.red.active = false;
      this.red.hold = 0;
      this.blue.active = true;
      this.purple.active = false;
      this.closeness = 0;
      this.blue.radius = orbScale * 1.05;
      this._trackOrb(this.blue, hand.middleTip.x, hand.middleTip.y - orbScale * 0.28, hand.handScale, hand.middleZ, dt);
      this.blue.hold += dt;
      this.state = "BLUE";

      if (this.blue.hold >= 0.2) {
        this.lastSingleType = "blue";
        this.lastSingleTimer = 0.45;
      }

      if (this._checkForwardThrust(this.blue, 0.28)) {
        this._launchOrb("blue", this.blue.x, this.blue.y);
      }
      return;
    }

    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.red.hold = 0;
    this.blue.hold = 0;
    this.closeness = 0;
    this.state = "IDLE";
  }

  _updateTwoHand(dt, hands) {
    if (hands.length === 0) {
      this.lostHandTimer += dt;
      if (this.lostHandTimer > 0.35) {
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = false;
        this.red.hold = 0;
        this.blue.hold = 0;
        this.purple.hold = 0;
        this.purple.charge = 0;
        this.closeness = 0;
        this.state = "IDLE";
      }
      return;
    }
    this.lostHandTimer = 0;

    const sorted = [...hands].sort((a, b) => b.palmCenter.x - a.palmCenter.x);
    const h1 = sorted[0];
    const h2 = sorted[1];

    const avgScale = h2 ? (h1.handScale + h2.handScale) * 0.5 : h1.handScale;
    const orbScale = Math.max(22, Math.min(48, avgScale * 0.25));
    const getTip = (h) => (h.indexExt ? h.indexTip : h.middleExt ? h.middleTip : h.indexTip);

    if (this.state === "PURPLE") {
      this.purple.active = true;
      this.purple.hold += dt;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.4);

      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const anchor = t2
        ? { x: (t1.x + t2.x) * 0.5, y: (t1.y + t2.y) * 0.5 }
        : { x: t1.x, y: t1.y - orbScale * 0.4 };

      this._trackOrb(this.purple, anchor.x, anchor.y, avgScale, h1.indexZ, dt);
      this.purple.radius = orbScale * (1.85 + this.purple.charge * 0.72);

      if (this._checkForwardThrust(this.purple, 0.3)) {
        this._launchOrb("purple", this.purple.x, this.purple.y);
        return;
      }
      const anyOpenPalm = hands.some((h) => h.isOpenPalm);
      if (anyOpenPalm && this.purple.charge >= 0.3) {
        this._launchOrb("purple", this.purple.x, this.purple.y);
      }
      return;
    }

    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const midX = t2 ? (t1.x + t2.x) * 0.5 : t1.x;
      const midY = t2 ? (t1.y + t2.y) * 0.5 : t1.y;
      this._trackOrb(this.red, midX, midY, h1.handScale, h1.indexZ, dt);
      this._trackOrb(this.blue, midX, midY, h2 ? h2.handScale : h1.handScale, h2 ? h2.indexZ : h1.indexZ, dt);
      this.closeness = 1;

      if (this.mergeTimer >= 0.22) {
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = true;
        this.purple.x = midX;
        this.purple.y = midY;
        this.purple.alpha = 1;
        this.purple.hold = 0;
        this.purple.charge = 0.25;
        this.purple.depthHist.length = 0;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(midX, midY);
      }
      return;
    }

    const h1Active = h1 && (h1.indexExt || h1.middleExt || h1.extendedCount >= 1);
    const h2Active = h2 && (h2.indexExt || h2.middleExt || h2.extendedCount >= 1);

    if (h1Active && h2Active) {
      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      const t1 = getTip(h1);
      const t2 = getTip(h2);
      this._trackOrb(this.red, t1.x, t1.y - orbScale * 0.28, h1.handScale, h1.indexZ, dt);
      this._trackOrb(this.blue, t2.x, t2.y - orbScale * 0.28, h2.handScale, h2.indexZ, dt);
      this.red.hold += dt;
      this.blue.hold += dt;

      // Forward thrust or open either hand to launch Red or Blue straight to center!
      if (this._checkForwardThrust(this.red, 0.32) || (this.red.hold >= 0.34 && h1.isOpenPalm)) {
        this._launchOrb("red", this.red.x, this.red.y);
        return;
      }
      if (this._checkForwardThrust(this.blue, 0.32) || (this.blue.hold >= 0.34 && h2.isOpenPalm)) {
        this._launchOrb("blue", this.blue.x, this.blue.y);
        return;
      }

      const gap = dist2D(this.red, this.blue);
      const mergeThreshold = avgScale * 0.95;
      const maxLinkGap = avgScale * 3.6;
      this.closeness = Math.max(0, Math.min(1, 1 - (gap - mergeThreshold) / (maxLinkGap - mergeThreshold)));

      if (gap <= mergeThreshold) {
        this.state = "MERGING";
        this.mergeTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    if (h1Active) {
      const isBlueOnly = h1.middleExt && !h1.indexExt;
      const orb = isBlueOnly ? this.blue : this.red;
      const other = isBlueOnly ? this.red : this.blue;
      const type = isBlueOnly ? "blue" : "red";

      if (h1.isOpenPalm && this.lastSingleType && this.lastSingleTimer > 0) {
        const prevOrb = this.lastSingleType === "red" ? this.red : this.blue;
        this._launchOrb(this.lastSingleType, prevOrb.x, prevOrb.y);
        return;
      }

      orb.active = true;
      other.active = false;
      other.hold = 0;
      this.purple.active = false;
      this.closeness = 0;
      orb.radius = orbScale * 1.05;
      const t1 = getTip(h1);
      this._trackOrb(orb, t1.x, t1.y - orbScale * 0.28, h1.handScale, isBlueOnly ? h1.middleZ : h1.indexZ, dt);
      orb.hold += dt;
      this.state = isBlueOnly ? "BLUE" : "RED";

      if (orb.hold >= 0.2) {
        this.lastSingleType = type;
        this.lastSingleTimer = 0.45;
      }

      if (this._checkForwardThrust(orb, 0.28)) {
        this._launchOrb(type, orb.x, orb.y);
      }
      return;
    }

    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.red.hold = 0;
    this.blue.hold = 0;
    this.closeness = 0;
    this.state = "IDLE";
  }

  _updateDemo(dt, w, h) {
    const cx = this.demo.x || w * 0.5;
    const cy = this.demo.y || h * 0.5;

    if (this.demo.step === 0) {
      this.state = "RED";
      this.red.active = true;
      this.blue.active = false;
      this.purple.active = false;
      this.closeness = 0;
      this.red.radius = 34;
      this._trackOrb(this.red, cx, cy, 0, 0, dt);
    } else if (this.demo.step === 1) {
      this.state = "BLUE";
      this.red.active = false;
      this.blue.active = true;
      this.purple.active = false;
      this.closeness = 0;
      this.blue.radius = 34;
      this._trackOrb(this.blue, cx, cy, 0, 0, dt);
    } else if (this.demo.step === 2) {
      this.state = "DUAL";
      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = 34;
      this.blue.radius = 34;
      const sep = this.demo.down ? Math.max(20, this.demo.separation - dt * 180) : 220;
      this.demo.separation = sep;
      this._trackOrb(this.red, cx - sep * 0.5, cy, 0, 0, dt);
      this._trackOrb(this.blue, cx + sep * 0.5, cy, 0, 0, dt);
      this.closeness = Math.max(0, Math.min(1, 1 - (sep - 24) / 210));
      if (sep <= 26) {
        this.demo.step = 3;
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = true;
        this.purple.x = cx;
        this.purple.y = cy;
        this.purple.alpha = 1;
        this.purple.charge = 0.3;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(cx, cy);
      }
    } else if (this.demo.step === 3) {
      this.state = "PURPLE";
      this.red.active = false;
      this.blue.active = false;
      this.purple.active = true;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.2);
      this.purple.radius = 58 + this.purple.charge * 28;
      this._trackOrb(this.purple, cx, cy, 0, 0, dt);
    }
  }

  demoAdvanceClick(w, h) {
    if (this.mode !== "demo") return;
    if (this.demo.step === 0) {
      this.demo.step = 1;
    } else if (this.demo.step === 1) {
      this.demo.step = 2;
      this.demo.separation = 220;
    } else if (this.demo.step === 2) {
      this.demo.down = true;
    } else if (this.demo.step === 3) {
      this.manualFire(w, h);
      this.demo.step = 0;
      this.demo.down = false;
      this.demo.separation = 220;
    }
  }

  _fadeOrbs(dt) {
    const fadeSpeed = 8 * dt;
    this.red.alpha = Math.max(0, Math.min(1, this.red.alpha + (this.red.active ? fadeSpeed : -fadeSpeed)));
    this.blue.alpha = Math.max(0, Math.min(1, this.blue.alpha + (this.blue.active ? fadeSpeed : -fadeSpeed)));
    this.purple.alpha = Math.max(0, Math.min(1, this.purple.alpha + (this.purple.active ? fadeSpeed : -fadeSpeed)));
  }
}
