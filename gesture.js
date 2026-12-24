/**
 * Gesture & State Machine Controller for Gojo's Red, Blue, and Hollow Purple.
 * Now supports throwing / firing RED 🔴 and BLUE 🔵 directly (via Open Palm,
 * fast Flick/Throw motion, or the ⚡ button), as well as merging into HOLLOW PURPLE 🟣!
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

  const isExtended = (tipIdx, pipIdx, margin = 1.1) => {
    const dTip = dist2D(wrist, pt(tipIdx));
    const dPip = dist2D(wrist, pt(pipIdx));
    return dTip > dPip * margin;
  };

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
    this.state = "IDLE"; // IDLE | RED | BLUE | DUAL | MERGING | PURPLE | FIRE

    this.red = { active: false, x: 0, y: 0, vx: 0, vy: 0, alpha: 0, radius: 26, hold: 0 };
    this.blue = { active: false, x: 0, y: 0, vx: 0, vy: 0, alpha: 0, radius: 26, hold: 0 };
    this.purple = { active: false, x: 0, y: 0, vx: 0, vy: 0, alpha: 0, radius: 52, charge: 0 };

    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lostHandTimer = 0;
    this.lastSingleType = null; // Remembers "red" or "blue" briefly so opening palm throws it!
    this.lastSingleTimer = 0;

    // Demo mouse state
    this.demo = {
      x: 400,
      y: 300,
      down: false,
      step: 0, // 0=red, 1=dual, 2=purple
      separation: 130,
    };

    // Callbacks
    this.onMerge = null;
    this.onThrow = null; // (type: "red" | "blue", x, y, vx, vy)
    this.onFire = null; // (x, y) Hollow Purple
  }

  setMode(newMode) {
    this.mode = newMode;
    this.reset();
  }

  reset() {
    this.state = "IDLE";
    this.red.active = false;
    this.red.hold = 0;
    this.blue.active = false;
    this.blue.hold = 0;
    this.purple.active = false;
    this.purple.charge = 0;
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lastSingleType = null;
    this.lastSingleTimer = 0;
  }

  /**
   * Fires whichever technique is currently active (RED, BLUE, or HOLLOW PURPLE)!
   */
  manualFire(w, h) {
    if (this.state === "RED" && this.red.alpha > 0.15) {
      this._triggerThrow("red", this.red.x, this.red.y, this.red.vx, this.red.vy);
      return;
    }
    if (this.state === "BLUE" && this.blue.alpha > 0.15) {
      this._triggerThrow("blue", this.blue.x, this.blue.y, this.blue.vx, this.blue.vy);
      return;
    }
    if (this.state === "DUAL" && this.red.alpha > 0.15 && this.blue.alpha > 0.15) {
      // Throw BOTH Red & Blue outward simultaneously!
      if (this.onThrow) {
        this.onThrow("red", this.red.x, this.red.y, -420, -180);
        this.onThrow("blue", this.blue.x, this.blue.y, 420, -180);
      }
      this.state = "FIRE";
      this.fireCooldown = 0.65;
      this.red.active = false;
      this.blue.active = false;
      this.red.alpha = 0;
      this.blue.alpha = 0;
      this.closeness = 0;
      return;
    }
    const fx = this.purple.alpha > 0.2 ? this.purple.x : w * 0.5;
    const fy = this.purple.alpha > 0.2 ? this.purple.y : h * 0.5;
    this._triggerFire(fx, fy);
  }

  _triggerThrow(type, x, y, vx = 0, vy = 0) {
    if (this.fireCooldown > 0.1) return;
    this.state = "FIRE";
    this.fireCooldown = 0.65; // Snappy cooldown so you can throw Red/Blue rapidly!
    this.red.active = false;
    this.blue.active = false;
    this.red.hold = 0;
    this.blue.hold = 0;
    if (type === "red") this.red.alpha = 0;
    if (type === "blue") this.blue.alpha = 0;
    this.closeness = 0;
    this.lastSingleType = null;
    this.lastSingleTimer = 0;
    if (this.onThrow) this.onThrow(type, x, y, vx, vy);
  }

  _triggerFire(x, y) {
    if (this.fireCooldown > 0.15) return;
    this.state = "FIRE";
    this.fireCooldown = 1.2;
    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.purple.alpha = 0;
    this.purple.charge = 0;
    this.closeness = 0;
    this.lastSingleType = null;
    this.lastSingleTimer = 0;
    if (this.onFire) this.onFire(x, y);
  }

  _smoothPos(orb, tx, ty, dt, speed = 18) {
    if (orb.alpha < 0.05) {
      orb.x = tx;
      orb.y = ty;
      orb.vx = 0;
      orb.vy = 0;
    } else {
      const prevX = orb.x;
      const prevY = orb.y;
      const k = 1 - Math.exp(-speed * dt);
      orb.x = lerp(orb.x, tx, k);
      orb.y = lerp(orb.y, ty, k);
      const safeDt = Math.max(0.008, dt);
      const instVx = (orb.x - prevX) / safeDt;
      const instVy = (orb.y - prevY) / safeDt;
      orb.vx = lerp(orb.vx, instVx, 0.45);
      orb.vy = lerp(orb.vy, instVy, 0.45);
    }
  }

  update(dt, rawHands, w, h, viewRect, mirrored = true) {
    const rect = viewRect || { offsetX: 0, offsetY: 0, drawW: w, drawH: h };
    const hands =
      this.mode === "demo" ? [] : (rawHands || []).map((lm) => analyzeHand(lm, rect, mirrored));

    if (this.lastSingleTimer > 0) {
      this.lastSingleTimer = Math.max(0, this.lastSingleTimer - dt);
      if (this.lastSingleTimer === 0) this.lastSingleType = null;
    }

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
        this.red.hold = 0;
        this.blue.hold = 0;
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
    const flickThreshold = hand.handScale * 11.5;

    // 1. If Hollow Purple is formed:
    if (this.state === "PURPLE") {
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

      const speed = Math.hypot(this.purple.vx, this.purple.vy);
      if ((hand.isOpenPalm || speed > flickThreshold * 1.15) && this.purple.charge >= 0.32) {
        this._triggerFire(this.purple.x, this.purple.y);
      }
      return;
    }

    // 2. Merging transition animation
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

    // 3. Open Palm while RED or BLUE was just held -> THROW RED or BLUE!
    if (hand.isOpenPalm && this.lastSingleType && this.lastSingleTimer > 0) {
      const type = this.lastSingleType;
      const orb = type === "red" ? this.red : this.blue;
      this._triggerThrow(type, orb.x || hand.palmCenter.x, orb.y || hand.palmCenter.y, orb.vx, orb.vy);
      return;
    }

    // 4. 2 fingers (Index + Middle) extended -> RED + BLUE
    if (hand.indexExt && hand.middleExt && !hand.ringExt && !hand.pinkyExt) {
      this.lastSingleType = null;
      this.lastSingleTimer = 0;
      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      this._smoothPos(this.red, hand.indexTip.x, hand.indexTip.y - orbScale * 0.5, dt, 20);
      this._smoothPos(this.blue, hand.middleTip.x, hand.middleTip.y - orbScale * 0.5, dt, 20);

      const norm = 1 - (fingerGap - mergeThreshold) / Math.max(15, spreadThreshold * 1.4 - mergeThreshold);
      this.closeness = Math.max(0, Math.min(1, norm));
      this.dualTimer += dt;

      if (fingerGap <= mergeThreshold && this.state === "DUAL" && this.dualTimer >= 0.3) {
        this.state = "MERGING";
        this.mergeTimer = 0;
        this.dualTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    // 5. 1 finger (Index only) extended -> RED (can be thrown via Flick or Open Palm!)
    if (hand.indexExt && !hand.middleExt && !hand.ringExt && !hand.pinkyExt) {
      this.dualTimer = 0;
      this.red.active = true;
      this.blue.active = false;
      this.blue.hold = 0;
      this.purple.active = false;
      this.closeness = 0;
      this.red.radius = orbScale * 1.08;
      this._smoothPos(this.red, hand.indexTip.x, hand.indexTip.y - orbScale * 0.55, dt, 20);
      this.red.hold += dt;
      this.state = "RED";

      if (this.red.hold >= 0.22) {
        this.lastSingleType = "red";
        this.lastSingleTimer = 0.45;
      }

      // Fast flick/throw motion launches RED along throw trajectory!
      if (this.red.hold >= 0.32 && Math.hypot(this.red.vx, this.red.vy) > flickThreshold) {
        this._triggerThrow("red", this.red.x, this.red.y, this.red.vx, this.red.vy);
      }
      return;
    }

    // 6. 1 finger (Middle only) extended -> BLUE (can be thrown via Flick or Open Palm!)
    if (hand.middleExt && !hand.indexExt && !hand.ringExt && !hand.pinkyExt) {
      this.dualTimer = 0;
      this.red.active = false;
      this.red.hold = 0;
      this.blue.active = true;
      this.purple.active = false;
      this.closeness = 0;
      this.blue.radius = orbScale * 1.08;
      this._smoothPos(this.blue, hand.middleTip.x, hand.middleTip.y - orbScale * 0.55, dt, 20);
      this.blue.hold += dt;
      this.state = "BLUE";

      if (this.blue.hold >= 0.22) {
        this.lastSingleType = "blue";
        this.lastSingleTimer = 0.45;
      }

      // Fast flick/throw motion launches BLUE along throw trajectory!
      if (this.blue.hold >= 0.32 && Math.hypot(this.blue.vx, this.blue.vy) > flickThreshold) {
        this._triggerThrow("blue", this.blue.x, this.blue.y, this.blue.vx, this.blue.vy);
      }
      return;
    }

    // Otherwise idle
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
    const orbScale = Math.max(22, Math.min(48, avgScale * 0.26));
    const flickThreshold = avgScale * 11.5;
    const getTip = (h) => (h.indexExt ? h.indexTip : h.middleExt ? h.middleTip : h.indexTip);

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
      if (anyOpenPalm && this.purple.charge >= 0.32) {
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
      this.red.hold += dt;
      this.blue.hold += dt;

      // Allow throwing individual Red or Blue by flicking or opening one hand!
      if (this.red.hold >= 0.35 && (h1.isOpenPalm || Math.hypot(this.red.vx, this.red.vy) > flickThreshold)) {
        this._triggerThrow("red", this.red.x, this.red.y, this.red.vx, this.red.vy);
        return;
      }
      if (this.blue.hold >= 0.35 && (h2.isOpenPalm || Math.hypot(this.blue.vx, this.blue.vy) > flickThreshold)) {
        this._triggerThrow("blue", this.blue.x, this.blue.y, this.blue.vx, this.blue.vy);
        return;
      }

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
      // Single hand in 2-hand mode: middle finger = Blue, otherwise = Red; can throw via Open Palm or Flick!
      const isBlueOnly = h1.middleExt && !h1.indexExt;
      const orb = isBlueOnly ? this.blue : this.red;
      const other = isBlueOnly ? this.red : this.blue;
      const type = isBlueOnly ? "blue" : "red";

      if (h1.isOpenPalm && this.lastSingleType && this.lastSingleTimer > 0) {
        const prevOrb = this.lastSingleType === "red" ? this.red : this.blue;
        this._triggerThrow(this.lastSingleType, prevOrb.x, prevOrb.y, prevOrb.vx, prevOrb.vy);
        return;
      }

      orb.active = true;
      other.active = false;
      other.hold = 0;
      this.purple.active = false;
      this.closeness = 0;
      orb.radius = orbScale * 1.1;
      const t1 = getTip(h1);
      this._smoothPos(orb, t1.x, t1.y - orbScale * 0.45, dt, 20);
      orb.hold += dt;
      this.state = isBlueOnly ? "BLUE" : "RED";

      if (orb.hold >= 0.22) {
        this.lastSingleType = type;
        this.lastSingleTimer = 0.45;
      }
      if (orb.hold >= 0.32 && Math.hypot(orb.vx, orb.vy) > flickThreshold) {
        this._triggerThrow(type, orb.x, orb.y, orb.vx, orb.vy);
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
      this._smoothPos(this.red, cx, cy, dt, 18);
    } else if (this.demo.step === 1) {
      this.state = "BLUE";
      this.red.active = false;
      this.blue.active = true;
      this.purple.active = false;
      this.closeness = 0;
      this.blue.radius = 34;
      this._smoothPos(this.blue, cx, cy, dt, 18);
    } else if (this.demo.step === 2) {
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
      this._smoothPos(this.purple, cx, cy, dt, 14);
    }
  }

  demoAdvanceClick(w, h) {
    if (this.mode !== "demo") return;
    if (this.demo.step === 0) {
      this.demo.step = 1;
    } else if (this.demo.step === 1) {
      this.demo.step = 2;
      this.demo.separation = 140;
    } else if (this.demo.step === 2) {
      this.demo.down = true;
    } else if (this.demo.step === 3) {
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
