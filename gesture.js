/**
 * Gesture & State Machine Controller for Gojo's Red + Blue -> Hollow Purple -> Fire.
 * Supports:
 *  - "one-hand": 1 finger (Index) = Red, 2 fingers spread (Index+Middle) = Red+Blue,
 *                bring Index+Middle together = Hollow Purple, open 5 fingers = FIRE!
 *  - "two-hand": Hand 1 Index = Red, Hand 2 Index = Blue, bring hands close = Hollow Purple,
 *                open palm (5 fingers) = FIRE!
 *  - "demo": Mouse-controlled simulator (works without webcam).
 */

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Determine which fingers are extended using scale-invariant wrist distance ratios.
 * Landmarks:
 * 0: wrist
 * 4: thumb tip, 3: thumb IP, 2: thumb MCP
 * 8: index tip, 6: index PIP, 5: index MCP
 * 12: middle tip, 10: middle PIP
 * 16: ring tip, 14: ring PIP
 * 20: pinky tip, 18: pinky PIP
 */
function analyzeHand(landmarks, viewRect, mirrored = true) {
  // Exact match to cover-fit video projection (mirrored on front cam, direct on rear cam)
  const { offsetX, offsetY, drawW, drawH } = viewRect;
  const pt = (i) => ({
    x: offsetX + (mirrored ? 1 - landmarks[i].x : landmarks[i].x) * drawW,
    y: offsetY + landmarks[i].y * drawH,
  });

  const wrist = pt(0);
  const indexMcp = pt(5);
  const pinkyMcp = pt(17);
  const handScale = Math.max(30, dist2D(wrist, pt(9)));

  const isExtended = (tipIdx, pipIdx, margin = 1.12) => {
    const dTip = dist2D(wrist, pt(tipIdx));
    const dPip = dist2D(wrist, pt(pipIdx));
    return dTip > dPip * margin;
  };

  // Thumb check: compare distance from thumb tip to pinky MCP vs thumb IP to pinky MCP
  const thumbExt = dist2D(pt(4), pinkyMcp) > dist2D(pt(3), pinkyMcp) * 1.12;
  const indexExt = isExtended(8, 6, 1.1);
  const middleExt = isExtended(12, 10, 1.1);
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
  const palmCenter = {
    x: (wrist.x + indexMcp.x + pinkyMcp.x) / 3,
    y: (wrist.y + indexMcp.y + pinkyMcp.y) / 3,
  };

  return {
    landmarks: landmarks.map((_, idx) => pt(idx)),
    handScale,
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

export class GestureController {
  constructor() {
    this.mode = "one-hand"; // "one-hand" | "two-hand" | "demo"
    this.state = "IDLE"; // IDLE | RED | DUAL | MERGING | PURPLE | FIRE

    this.red = { active: false, x: 0, y: 0, alpha: 0, radius: 26 };
    this.blue = { active: false, x: 0, y: 0, alpha: 0, radius: 26 };
    this.purple = { active: false, x: 0, y: 0, alpha: 0, radius: 52, charge: 0 };

    this.closeness = 0; // 0..1 proximity between red & blue
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lostHandTimer = 0;

    // Demo mouse state
    this.demo = {
      x: 400,
      y: 300,
      down: false,
      step: 0, // 0=red, 1=dual, 2=purple
      separation: 130,
    };

    // Callbacks for one-shot VFX/SFX events
    this.onMerge = null;
    this.onFire = null;
  }

  setMode(newMode) {
    this.mode = newMode;
    this.reset();
  }

  reset() {
    this.state = "IDLE";
    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.purple.charge = 0;
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
  }

  manualFire(w, h) {
    const fx = this.purple.alpha > 0.2 ? this.purple.x : this.red.alpha > 0.2 ? this.red.x : w * 0.5;
    const fy = this.purple.alpha > 0.2 ? this.purple.y : this.red.alpha > 0.2 ? this.red.y : h * 0.5;
    this._triggerFire(fx, fy);
  }

  _triggerFire(x, y) {
    if (this.fireCooldown > 0.15) return;
    this.state = "FIRE";
    this.fireCooldown = 1.25;
    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.purple.alpha = 0;
    this.purple.charge = 0;
    this.closeness = 0;
    if (this.onFire) this.onFire(x, y);
  }

  _smoothPos(orb, tx, ty, dt, speed = 18) {
    if (orb.alpha < 0.05) {
      orb.x = tx;
      orb.y = ty;
    } else {
      const k = 1 - Math.exp(-speed * dt);
      orb.x = lerp(orb.x, tx, k);
      orb.y = lerp(orb.y, ty, k);
    }
  }

  update(dt, rawHands, w, h, viewRect, mirrored = true) {
    const rect = viewRect || { offsetX: 0, offsetY: 0, drawW: w, drawH: h };
    const hands =
      this.mode === "demo" ? [] : (rawHands || []).map((lm) => analyzeHand(lm, rect, mirrored));

    // Cooldown after firing (still return analyzedHands for residual hand afterglow!)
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

    // If Purple is already formed:
    if (this.state === "PURPLE") {
      // Closed fist cancels purple cleanly
      if (hand.extendedCount === 0) {
        this.purple.active = false;
        this.purple.charge = 0;
        this.state = "IDLE";
        return;
      }

      this.purple.active = true;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.4);
      const anchorX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const anchorY = (hand.indexTip.y + hand.middleTip.y) * 0.5 - orbScale * 0.7;
      this._smoothPos(this.purple, anchorX, anchorY, dt, 16);
      this.purple.radius = orbScale * (1.8 + this.purple.charge * 0.65);

      // Open palm (all 5 fingers) fires Hollow Purple!
      if (hand.isOpenPalm && this.purple.charge >= 0.35) {
        this._triggerFire(this.purple.x, this.purple.y);
      }
      return;
    }

    // Merging transition animation
    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const midX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const midY = (hand.indexTip.y + hand.middleTip.y) * 0.5 - orbScale * 0.6;
      this._smoothPos(this.red, midX, midY, dt, 22);
      this._smoothPos(this.blue, midX, midY, dt, 22);
      this.closeness = 1;

      if (this.mergeTimer >= 0.22) {
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = true;
        this.purple.x = midX;
        this.purple.y = midY;
        this.purple.alpha = 1;
        this.purple.charge = 0.2;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(midX, midY);
      }
      return;
    }

    // 2 fingers (Index + Middle) extended
    if (hand.indexExt && hand.middleExt && !hand.ringExt && !hand.pinkyExt) {
      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      this._smoothPos(this.red, hand.indexTip.x, hand.indexTip.y - orbScale * 0.5, dt, 20);
      this._smoothPos(this.blue, hand.middleTip.x, hand.middleTip.y - orbScale * 0.5, dt, 20);

      // Compute proximity between index and middle fingertips
      const norm = 1 - (fingerGap - mergeThreshold) / Math.max(15, spreadThreshold * 1.4 - mergeThreshold);
      this.closeness = Math.max(0, Math.min(1, norm));
      this.dualTimer += dt;

      if (fingerGap <= mergeThreshold && this.state === "DUAL" && this.dualTimer >= 0.32) {
        // Fingers brought together -> Merge into Hollow Purple!
        this.state = "MERGING";
        this.mergeTimer = 0;
        this.dualTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    // 1 finger (Index only) extended -> RED
    if (hand.indexExt && !hand.middleExt && !hand.ringExt && !hand.pinkyExt) {
      this.dualTimer = 0;
      this.red.active = true;
      this.blue.active = false;
      this.purple.active = false;
      this.closeness = 0;
      this.red.radius = orbScale * 1.08;
      this._smoothPos(this.red, hand.indexTip.x, hand.indexTip.y - orbScale * 0.55, dt, 20);
      this.state = "RED";
      return;
    }

    // 1 finger (Middle only) extended -> BLUE
    if (hand.middleExt && !hand.indexExt && !hand.ringExt && !hand.pinkyExt) {
      this.dualTimer = 0;
      this.red.active = false;
      this.blue.active = true;
      this.purple.active = false;
      this.closeness = 0;
      this.blue.radius = orbScale * 1.08;
      this._smoothPos(this.blue, hand.middleTip.x, hand.middleTip.y - orbScale * 0.55, dt, 20);
      this.state = "BLUE";
      return;
    }

    // Otherwise idle
    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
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
        this.purple.charge = 0;
        this.closeness = 0;
        this.state = "IDLE";
      }
      return;
    }
    this.lostHandTimer = 0;

    // Sort hands horizontally (left-to-right on mirrored screen) for stable Red/Blue assignment
    const sorted = [...hands].sort((a, b) => b.palmCenter.x - a.palmCenter.x);
    const h1 = sorted[0]; // Right side of screen -> Red
    const h2 = sorted[1]; // Left side of screen -> Blue

    const avgScale = h2 ? (h1.handScale + h2.handScale) * 0.5 : h1.handScale;
    const orbScale = Math.max(22, Math.min(48, avgScale * 0.26));

    const getTip = (h) => (h.indexExt ? h.indexTip : h.middleExt ? h.middleTip : h.indexTip);

    // If Purple is formed
    if (this.state === "PURPLE") {
      this.purple.active = true;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.35);

      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const anchor = t2
        ? { x: (t1.x + t2.x) * 0.5, y: (t1.y + t2.y) * 0.5 }
        : { x: t1.x, y: t1.y - orbScale * 0.6 };

      this._smoothPos(this.purple, anchor.x, anchor.y, dt, 16);
      this.purple.radius = orbScale * (1.9 + this.purple.charge * 0.75);

      const anyOpenPalm = hands.some((h) => h.isOpenPalm);
      if (anyOpenPalm && this.purple.charge >= 0.35) {
        this._triggerFire(this.purple.x, this.purple.y);
      }
      return;
    }

    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const midX = t2 ? (t1.x + t2.x) * 0.5 : t1.x;
      const midY = t2 ? (t1.y + t2.y) * 0.5 : t1.y;
      this._smoothPos(this.red, midX, midY, dt, 24);
      this._smoothPos(this.blue, midX, midY, dt, 24);
      this.closeness = 1;

      if (this.mergeTimer >= 0.24) {
        this.red.active = false;
        this.blue.active = false;
        this.purple.active = true;
        this.purple.x = midX;
        this.purple.y = midY;
        this.purple.alpha = 1;
        this.purple.charge = 0.25;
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
      this._smoothPos(this.red, t1.x, t1.y - orbScale * 0.4, dt, 20);
      this._smoothPos(this.blue, t2.x, t2.y - orbScale * 0.4, dt, 20);

      const gap = dist2D(this.red, this.blue);
      const mergeThreshold = avgScale * 0.95;
      const maxLinkGap = avgScale * 3.4;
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
      this.red.active = true;
      this.blue.active = false;
      this.purple.active = false;
      this.closeness = 0;
      this.red.radius = orbScale * 1.1;
      const t1 = getTip(h1);
      this._smoothPos(this.red, t1.x, t1.y - orbScale * 0.45, dt, 20);
      this.state = "RED";
      return;
    }

    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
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
      this._smoothPos(this.red, cx, cy, dt, 18);
    } else if (this.demo.step === 1) {
      this.state = "DUAL";
      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = 34;
      this.blue.radius = 34;
      const sep = this.demo.down ? Math.max(20, this.demo.separation - dt * 160) : 135;
      this.demo.separation = sep;
      this._smoothPos(this.red, cx - sep * 0.5, cy, dt, 18);
      this._smoothPos(this.blue, cx + sep * 0.5, cy, dt, 18);
      this.closeness = Math.max(0, Math.min(1, 1 - (sep - 24) / 130));
      if (sep <= 26) {
        this.demo.step = 2;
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
    } else if (this.demo.step === 2) {
      this.state = "PURPLE";
      this.red.active = false;
      this.blue.active = false;
      this.purple.active = true;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.2);
      this.purple.radius = 58 + this.purple.charge * 28;
      this._smoothPos(this.purple, cx, cy, dt, 14);
    }
  }

  demoAdvanceClick(w, h) {
    if (this.mode !== "demo") return;
    if (this.demo.step === 0) {
      this.demo.step = 1;
      this.demo.separation = 140;
    } else if (this.demo.step === 1) {
      this.demo.down = true;
    } else if (this.demo.step === 2) {
      this.manualFire(w, h);
      this.demo.step = 0;
      this.demo.down = false;
      this.demo.separation = 140;
    }
  }

  _fadeOrbs(dt) {
    const fadeSpeed = 8 * dt;
    this.red.alpha = Math.max(0, Math.min(1, this.red.alpha + (this.red.active ? fadeSpeed : -fadeSpeed)));
    this.blue.alpha = Math.max(0, Math.min(1, this.blue.alpha + (this.blue.active ? fadeSpeed : -fadeSpeed)));
    this.purple.alpha = Math.max(0, Math.min(1, this.purple.alpha + (this.purple.active ? fadeSpeed : -fadeSpeed)));
  }
}
