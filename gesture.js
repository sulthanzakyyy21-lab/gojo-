/**
 * Precision Gesture Controller v14 for Gojo Satoru.
 * Key improvements:
 *  - Universal STRICT 5-fingers-open (`isFiveFingersOpen`) throw trigger for RED, BLUE, and PURPLE
 *    (eliminates camera-pointing self-occlusion misses on mobile!)
 *  - Locked PURPLE state: closing fingers, clenching a fist (0 fingers), 1-4 fingers, or waving
 *    left/right NEVER resets or launches Purple — resets ONLY if hand disappears for >= 3.0s!
 *  - Floating mid-air orb offsets so RED, BLUE, and PURPLE hover cleanly above fingers/fist!
 *  - True 3D `worldLandmarks` joint-angle analysis + handedness lock + temporal debounce + Auto mode
 */

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function dist3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: x / len, y: y / len, z: z / len };
}

function dot3(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Computes cosine of angle between MCP->PIP and PIP->TIP in 2D (fallback when worldLandmarks absent).
 */
function fingerStraightness2D(mcp, pip, tip) {
  const v1x = pip.x - mcp.x;
  const v1y = pip.y - mcp.y;
  const v2x = tip.x - pip.x;
  const v2y = tip.y - pip.y;
  const l1 = Math.hypot(v1x, v1y);
  const l2 = Math.hypot(v2x, v2y);
  if (l1 < 2 || l2 < 2) return 0;
  return (v1x * v2x + v1y * v2y) / (l1 * l2);
}

function parseHandedInfo(rawInfo) {
  if (rawInfo && typeof rawInfo === "object") {
    return {
      label: rawInfo.label || "Left",
      score: typeof rawInfo.score === "number" ? rawInfo.score : 0.5,
    };
  }
  return {
    label: rawInfo || "Left",
    score: 0.65,
  };
}

function analyzeHand(landmarks, worldLandmarks, viewRect, mirrored = true, handedInfo = null) {
  const { offsetX, offsetY, drawW, drawH } = viewRect;
  const pt = (i) => ({
    x: offsetX + (mirrored ? 1 - landmarks[i].x : landmarks[i].x) * drawW,
    y: offsetY + landmarks[i].y * drawH,
    z: landmarks[i].z || 0,
  });

  const info = parseHandedInfo(handedInfo);
  // MediaPipe assumes mirrored input; since we pass raw unmirrored camera frames,
  // "Left" = user's physical Right hand, "Right" = user's physical Left hand.
  const physicalHand = info.label === "Right" ? "Left" : "Right";

  const lm = landmarks.map((_, idx) => pt(idx));
  const hasWorld = Array.isArray(worldLandmarks) && worldLandmarks.length === 21;
  const wLm = hasWorld ? worldLandmarks : null;

  const wrist = lm[0];
  const indexMcp = lm[5];
  const middleMcp = lm[9];
  const pinkyMcp = lm[17];
  const handScale = Math.max(28, dist2D(wrist, middleMcp));
  const palm3D = hasWorld ? Math.max(0.04, dist3D(wLm[9], wLm[0])) : 0.08;

  /**
   * True 3D curl-proof finger extension check (with per-finger anatomical ratios & 2D fallback).
   * Only genuinely straight, extended fingers count as extended.
   */
  const checkFinger = (
    mcpIdx,
    pipIdx,
    dipIdx,
    tipIdx,
    minRatio3D,
    minCosPip,
    minCosDip,
    minRatio2D
  ) => {
    const mcp = lm[mcpIdx];
    const pip = lm[pipIdx];
    const tip = lm[tipIdx];

    const dTip = dist2D(wrist, tip);
    const dPip = dist2D(wrist, pip);
    const dMcp = dist2D(wrist, mcp);
    const len2D = dist2D(mcp, tip);
    const straight2D = fingerStraightness2D(mcp, pip, tip);

    if (hasWorld) {
      const wMcp = wLm[mcpIdx];
      const wPip = wLm[pipIdx];
      const wDip = wLm[dipIdx];
      const wTip = wLm[tipIdx];

      const v1 = normalize3(wPip.x - wMcp.x, wPip.y - wMcp.y, wPip.z - wMcp.z);
      const v2 = normalize3(wDip.x - wPip.x, wDip.y - wPip.y, wDip.z - wPip.z);
      const v3 = normalize3(wTip.x - wDip.x, wTip.y - wDip.y, wTip.z - wDip.z);

      const cosPip = dot3(v1, v2);
      const cosDip = dot3(v2, v3);
      const len3D = dist3D(wMcp, wTip);
      const lenRatio3D = len3D / palm3D;
      const wWristDistOk =
        dist3D(wLm[0], wTip) > dist3D(wLm[0], wPip) * 1.06 &&
        dist3D(wLm[0], wTip) > dist3D(wLm[0], wMcp) * 1.18;

      const extended =
        wWristDistOk && cosPip > minCosPip && cosDip > minCosDip && lenRatio3D > minRatio3D;

      return {
        extended,
        len2D,
        lenRatio3D,
        cosPip,
        cosDip,
        tip,
        mcp,
      };
    }

    // Fallback: 2D joint straightness + per-finger anatomical distance ratios
    const extended =
      dTip > dPip * 1.14 &&
      dTip > dMcp * 1.28 &&
      len2D > handScale * minRatio2D &&
      straight2D > 0.42;

    return {
      extended,
      len2D,
      lenRatio3D: len2D / handScale,
      cosPip: straight2D,
      cosDip: straight2D,
      tip,
      mcp,
    };
  };

  let thumbExt;
  if (hasWorld) {
    // Check thumb abduction from index & middle knuckles + wrist/pinky distance
    // (allows natural outward-curved hitchhiker thumbs while rejecting tucked thumbs)
    thumbExt =
      dist3D(wLm[4], wLm[17]) > dist3D(wLm[3], wLm[17]) * 1.06 &&
      dist3D(wLm[4], wLm[5]) > palm3D * 0.33 &&
      dist3D(wLm[4], wLm[9]) > palm3D * 0.44;
  } else {
    thumbExt =
      dist2D(lm[4], pinkyMcp) > dist2D(lm[3], pinkyMcp) * 1.08 &&
      dist2D(lm[4], indexMcp) > handScale * 0.32;
  }

  const index = checkFinger(5, 6, 7, 8, 0.64, 0.58, 0.46, 0.54);
  const middle = checkFinger(9, 10, 11, 12, 0.64, 0.58, 0.46, 0.54);
  const ring = checkFinger(13, 14, 15, 16, 0.54, 0.48, 0.32, 0.45);
  const pinky = checkFinger(17, 18, 19, 20, 0.38, 0.44, 0.26, 0.33);

  // Anti-bleed guard between index and middle fingers
  let indexExt = index.extended;
  let middleExt = middle.extended;

  if (hasWorld) {
    if (index.cosPip > 0.72 && middle.cosPip < 0.45) middleExt = false;
    if (middle.cosPip > 0.72 && index.cosPip < 0.45) indexExt = false;
  } else {
    if (index.extended && middleExt && middle.len2D < index.len2D * 0.62) {
      middleExt = false;
    }
    if (middle.extended && indexExt && index.len2D < middle.len2D * 0.62) {
      indexExt = false;
    }
  }

  const extendedCount =
    (thumbExt ? 1 : 0) +
    (indexExt ? 1 : 0) +
    (middleExt ? 1 : 0) +
    (ring.extended ? 1 : 0) +
    (pinky.extended ? 1 : 0);

  const isFiveFingersOpen =
    extendedCount === 5 && thumbExt && indexExt && middleExt && ring.extended && pinky.extended;

  const palmCenter = {
    x: (wrist.x + indexMcp.x + pinkyMcp.x) / 3,
    y: (wrist.y + indexMcp.y + pinkyMcp.y) / 3,
  };

  let topY = lm[0].y;
  for (let i = 1; i < lm.length; i++) {
    if (lm[i].y < topY) topY = lm[i].y;
  }

  return {
    landmarks: lm,
    hasWorld,
    physicalHand, // Stabilized by _stabilizeHands()
    handedScore: info.score,
    wrist,
    handScale,
    thumbExt,
    index,
    middle,
    ring,
    pinky,
    indexExt,
    middleExt,
    ringExt: ring.extended,
    pinkyExt: pinky.extended,
    extendedCount,
    isFiveFingersOpen,
    isOpenPalm: isFiveFingersOpen,
    indexTip: lm[8],
    middleTip: lm[12],
    palmCenter,
    topY,
  };
}

function makeOrb(radius) {
  return {
    active: false,
    x: 0,
    y: 0,
    alpha: 0,
    radius,
    hold: 0,
    charge: 0,
  };
}

export class GestureController {
  constructor() {
    this.mode = "auto"; // "auto" | "one-hand" | "two-hand" | "demo"
    this.state = "IDLE"; // IDLE | RED | BLUE | DUAL | MERGING | PURPLE | SEAL_SUMMON | FIRE

    this.red = makeOrb(26);
    this.blue = makeOrb(26);
    this.purple = makeOrb(52);

    this.time = 0;
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lostHandTimer = 0;

    // Temporal debounce / hysteresis for 1-hand poses (kills 1-frame flicker!)
    this.poseCandidate = "IDLE";
    this.poseHoldTime = 0;

    // Strict 5-finger-open throw confirmation + armed single-orb transition buffer
    this.fiveFingerTimer = 0;
    this.armedSingleType = null;
    this.armedSingleTimer = 0;

    // Persistent handedness tracks (prevents Red <-> Blue swapping during camera-aim tilt!)
    this.handTracks = [];
    this.nextTrackId = 1;

    // Auto mode hand-count transition grace + origin tracking for Purple throws
    this.twoHandGrace = 0;
    this.purpleFromTwoHand = false;
    this.purpleMinRadius = 0;

    // Gojo 2-Hand Clasped Seal auto-sequence state & anti-spam guards
    this.wasWideDual = false;
    this.wideDualHoldTimer = 0;
    this.recentTwoHandsTimer = 0;
    this.requireTwoHandRelease = false;
    this.releaseSpreadTimer = 0;
    this.sealHoldTimer = 0;
    this.seal = null;

    // Demo mouse state
    this.demo = {
      x: 400,
      y: 300,
      down: false,
      step: 0,
      separation: 130,
    };

    this.onMerge = null;
    this.onThrow = null; // (type: "red" | "blue" | "purple", x, y, receding)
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
    }
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.lostHandTimer = 0;
    this.poseCandidate = "IDLE";
    this.poseHoldTime = 0;
    this.fiveFingerTimer = 0;
    this.armedSingleType = null;
    this.armedSingleTimer = 0;
    this.twoHandGrace = 0;
    this.purpleFromTwoHand = false;
    this.purpleMinRadius = 0;
    this.wasWideDual = false;
    this.wideDualHoldTimer = 0;
    this.recentTwoHandsTimer = 0;
    this.requireTwoHandRelease = false;
    this.releaseSpreadTimer = 0;
    this.sealHoldTimer = 0;
    this.seal = null;
    this.handTracks = [];
  }

  /**
   * Matches detected hands to spatial tracks and locks Right/Left handedness once confident.
   */
  _stabilizeHands(hands, w, h) {
    const now = this.time;
    const maxMatchDist = Math.max(w, h) * 0.24;

    // Expire tracks unseen for > 0.35s
    this.handTracks = this.handTracks.filter((tr) => now - tr.lastSeen <= 0.35);

    const usedTrackIds = new Set();
    const matched = [];

    for (const hand of hands) {
      let bestTrack = null;
      let bestDist = maxMatchDist;
      for (const tr of this.handTracks) {
        if (usedTrackIds.has(tr.id)) continue;
        const d = dist2D(hand.palmCenter, tr);
        if (d < bestDist) {
          bestDist = d;
          bestTrack = tr;
        }
      }

      if (!bestTrack) {
        bestTrack = {
          id: this.nextTrackId++,
          x: hand.palmCenter.x,
          y: hand.palmCenter.y,
          rightVotes: 0,
          leftVotes: 0,
          lockedHand: null,
          lastSeen: now,
        };
        this.handTracks.push(bestTrack);
      }

      usedTrackIds.add(bestTrack.id);
      bestTrack.x = hand.palmCenter.x;
      bestTrack.y = hand.palmCenter.y;
      bestTrack.lastSeen = now;

      if (!bestTrack.lockedHand) {
        if (hand.physicalHand === "Right") {
          bestTrack.rightVotes += hand.handedScore;
        } else {
          bestTrack.leftVotes += hand.handedScore;
        }
        if (Math.abs(bestTrack.rightVotes - bestTrack.leftVotes) >= 1.6) {
          bestTrack.lockedHand = bestTrack.rightVotes >= bestTrack.leftVotes ? "Right" : "Left";
        }
      }

      hand.physicalHand =
        bestTrack.lockedHand || (bestTrack.rightVotes >= bestTrack.leftVotes ? "Right" : "Left");
      matched.push({ hand, track: bestTrack });
    }

    // If two hands are visible and somehow carry the same label, resolve cleanly
    if (matched.length === 2 && matched[0].hand.physicalHand === matched[1].hand.physicalHand) {
      const m0 = matched[0];
      const m1 = matched[1];
      const margin0 = Math.abs(m0.track.rightVotes - m0.track.leftVotes);
      const margin1 = Math.abs(m1.track.rightVotes - m1.track.leftVotes);

      if (m0.track.lockedHand && !m1.track.lockedHand) {
        m1.hand.physicalHand = m0.hand.physicalHand === "Right" ? "Left" : "Right";
      } else if (m1.track.lockedHand && !m0.track.lockedHand) {
        m0.hand.physicalHand = m1.hand.physicalHand === "Right" ? "Left" : "Right";
      } else if (Math.abs(margin0 - margin1) > 0.6) {
        if (margin0 > margin1) {
          m1.hand.physicalHand = m0.hand.physicalHand === "Right" ? "Left" : "Right";
        } else {
          m0.hand.physicalHand = m1.hand.physicalHand === "Right" ? "Left" : "Right";
        }
      } else {
        // Horizontal tie-breaker: larger X on screen is Right hand
        if (m0.hand.palmCenter.x >= m1.hand.palmCenter.x) {
          m0.hand.physicalHand = "Right";
          m1.hand.physicalHand = "Left";
        } else {
          m0.hand.physicalHand = "Left";
          m1.hand.physicalHand = "Right";
        }
      }
    }

    return hands;
  }

  manualFire(w, h, rearCam = false) {
    // Mode 2 Tangan (or Auto mode currently holding 2-hand / Seal): only Hollow Purple, front-style full-screen!
    if (
      this.mode === "two-hand" ||
      (this.mode === "auto" && (this.seal || this.wasWideDual || this.purpleFromTwoHand))
    ) {
      if (this.state === "PURPLE" && this.purple.alpha > 0.15) {
        this._launchOrb("purple", this.purple.x, this.purple.y, false);
      } else if (this.state === "IDLE" || this.state === "SEAL_SUMMON") {
        this._launchOrb("purple", w * 0.5, h * 0.5, false);
      }
      return;
    }

    // Rear camera POV fast-receding throw applies to 1-hand mode (and Auto mode with 1 hand)
    const receding = rearCam && (this.mode === "one-hand" || this.mode === "auto");

    if (this.state === "RED" && this.red.alpha > 0.15) {
      this._launchOrb("red", this.red.x, this.red.y, receding);
      return;
    }
    if (this.state === "BLUE" && this.blue.alpha > 0.15) {
      this._launchOrb("blue", this.blue.x, this.blue.y, receding);
      return;
    }
    if (this.state === "DUAL" && this.red.alpha > 0.15 && this.blue.alpha > 0.15) {
      const mx = (this.red.x + this.blue.x) * 0.5;
      const my = (this.red.y + this.blue.y) * 0.5;
      this._launchOrb("purple", mx, my, receding);
      return;
    }
    const fx = this.purple.alpha > 0.2 ? this.purple.x : w * 0.5;
    const fy = this.purple.alpha > 0.2 ? this.purple.y : h * 0.5;
    this._launchOrb("purple", fx, fy, receding);
  }

  _launchOrb(type, x, y, receding = false) {
    if (this.fireCooldown > 0.08) return;
    const isPurple = type === "purple";
    this.state = "FIRE";
    this.fireCooldown = isPurple ? 1.45 : 0.95;

    for (const orb of [this.red, this.blue, this.purple]) {
      orb.active = false;
      orb.hold = 0;
      orb.charge = 0;
    }
    if (type === "red") this.red.alpha = 0;
    if (type === "blue") this.blue.alpha = 0;
    if (type === "purple") this.purple.alpha = 0;

    const wasTwoHandLaunch = Boolean(this.seal || this.purpleFromTwoHand || this.mode === "two-hand");
    if (wasTwoHandLaunch) {
      // Anti-spam latch: require user to separate or lower hands before another 2-hand Seal/merge!
      this.requireTwoHandRelease = true;
      this.releaseSpreadTimer = 0;
    }

    this.closeness = 0;
    this.lostHandTimer = 0;
    this.poseCandidate = "IDLE";
    this.poseHoldTime = 0;
    this.fiveFingerTimer = 0;
    this.armedSingleType = null;
    this.armedSingleTimer = 0;
    this.twoHandGrace = 0;
    this.purpleFromTwoHand = false;
    this.purpleMinRadius = 0;
    this.wasWideDual = false;
    this.wideDualHoldTimer = 0;
    this.sealHoldTimer = 0;
    this.seal = null;
    if (this.onThrow) this.onThrow(type, x, y, receding);
  }

  _trackOrb(orb, tx, ty, dt) {
    if (orb.alpha < 0.05) {
      orb.x = tx;
      orb.y = ty;
    } else {
      const move = Math.hypot(tx - orb.x, ty - orb.y);
      const speed = Math.min(40, 18 + move * 0.65);
      const k = 1 - Math.exp(-speed * dt);
      orb.x = lerp(orb.x, tx, k);
      orb.y = lerp(orb.y, ty, k);
    }
  }

  update(
    dt,
    rawHands,
    w,
    h,
    viewRect,
    mirrored = true,
    rearCam = false,
    rawHandedness = [],
    rawWorldHands = []
  ) {
    this.time += dt;
    if (this.armedSingleTimer > 0) {
      this.armedSingleTimer = Math.max(0, this.armedSingleTimer - dt);
      if (this.armedSingleTimer === 0) this.armedSingleType = null;
    }

    const rect = viewRect || { offsetX: 0, offsetY: 0, drawW: w, drawH: h };

    let hands =
      this.mode === "demo"
        ? []
        : (rawHands || []).map((lm, i) =>
            analyzeHand(
              lm,
              rawWorldHands && rawWorldHands[i],
              rect,
              mirrored,
              rawHandedness && rawHandedness[i]
            )
          );

    if (hands.length > 0) {
      hands = this._stabilizeHands(hands, w, h);
    } else {
      // Still expire old tracks when no hands are detected
      this.handTracks = this.handTracks.filter((tr) => this.time - tr.lastSeen <= 0.35);
    }

    if (hands.length >= 2) {
      this.recentTwoHandsTimer = 0.7;
    } else {
      this.recentTwoHandsTimer = Math.max(0, this.recentTwoHandsTimer - dt);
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
      this._updateOneHand(dt, hands, rearCam);
    } else if (this.mode === "two-hand") {
      this._updateTwoHand(dt, hands, w, h);
    } else {
      // Seamless AUTO mode!
      if (this.seal) {
        this._updateSealAuto(dt, hands, w, h);
      } else if (this.state === "PURPLE" && !this.purpleFromTwoHand && hands.length <= 1) {
        // Keep 1-hand locked Purple alive (with 3.0s lost-hand timeout!)
        this._updateOneHand(dt, hands, rearCam);
      } else if (hands.length >= 2) {
        this.twoHandGrace = 0.25;
        this._updateTwoHand(dt, hands, w, h);
      } else if (
        this.twoHandGrace > 0 &&
        (this.wasWideDual ||
          this.state === "DUAL" ||
          this.state === "MERGING" ||
          (this.state === "PURPLE" && this.purpleFromTwoHand))
      ) {
        this.twoHandGrace = Math.max(0, this.twoHandGrace - dt);
        this._updateTwoHand(dt, hands, w, h);
      } else {
        this.twoHandGrace = 0;
        this._updateOneHand(dt, hands, rearCam);
      }
    }

    this._fadeOrbs(dt);
    return { analyzedHands: hands, state: this.state };
  }

  _updateOneHand(dt, hands, awayAimMode = false) {
    const hand = hands[0];
    if (!hand) {
      this.lostHandTimer += dt;
      const resetTimeout = this.state === "PURPLE" ? 3.0 : 0.35;
      if (this.lostHandTimer >= resetTimeout) {
        this.reset();
      } else if (this.state === "PURPLE") {
        // Hover Purple in place until hand returns or 3.0s elapses
        this.purple.active = true;
      }
      return;
    }
    this.lostHandTimer = 0;

    // Guard in Auto mode: prevent 1-hand finger-merge from firing while 2 hands are clasping/transitioning!
    if (this.mode === "auto" && this.recentTwoHandsTimer > 0 && this.state !== "PURPLE") {
      this.red.active = false;
      this.blue.active = false;
      this.purple.active = false;
      this.closeness = 0;
      this.state = "IDLE";
      return;
    }

    const fingerGap = dist2D(hand.indexTip, hand.middleTip);
    const mergeThreshold = hand.handScale * 0.44;
    const spreadThreshold = hand.handScale * 0.56;
    const orbScale = Math.max(20, Math.min(44, hand.handScale * 0.24));

    // 1. LOCKED PURPLE: fist (0), 1-4 fingers, or waving NEVER resets or throws it!
    //    Follows 1 hand smoothly (including after Gojo Seal) and throws ONLY on strict 5 fingers open.
    if (this.state === "PURPLE") {
      this.purple.active = true;
      this.purple.hold += dt;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.45);
      this.purple.radius = Math.max(
        this.purpleMinRadius,
        orbScale * (1.75 + this.purple.charge * 0.65)
      );

      const anchorX =
        (hand.landmarks[5].x + hand.landmarks[9].x + hand.indexTip.x + hand.middleTip.x) * 0.25;
      const floatGap = this.purple.radius * 1.25 + hand.handScale * 0.26;
      const anchorY = Math.max(this.purple.radius * 0.85 + 44, hand.topY - floatGap);
      this._trackOrb(this.purple, anchorX, anchorY, dt);

      if (this.purple.hold >= 0.28 && hand.isFiveFingersOpen) {
        this.fiveFingerTimer += dt;
      } else {
        this.fiveFingerTimer = Math.max(0, this.fiveFingerTimer - dt * 2);
      }

      if (this.fiveFingerTimer >= 0.055 && this.purple.charge >= 0.25) {
        const shouldRecede = awayAimMode && !this.purpleFromTwoHand;
        this._launchOrb("purple", this.purple.x, this.purple.y, shouldRecede);
      }
      return;
    }

    // 2. Merging transition (never debounced)
    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const midX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const topFingerY = Math.min(hand.indexTip.y, hand.middleTip.y);
      const midY = topFingerY - (orbScale * 1.95 + hand.handScale * 0.24);
      this._trackOrb(this.red, midX, midY, dt);
      this._trackOrb(this.blue, midX, midY, dt);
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
        this.fiveFingerTimer = 0;
        this.armedSingleType = null;
        this.armedSingleTimer = 0;
        this.purpleFromTwoHand = false;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(midX, midY);
      }
      return;
    }

    // Determine raw candidate pose early so opening 1->3/4->5 fingers never drops the orb
    const isLeftHand = hand.physicalHand === "Left";
    const isDualPose = hand.indexExt && hand.middleExt && !hand.ringExt && !hand.pinkyExt;
    const singleIndex = hand.indexExt && !hand.middleExt && !hand.ringExt && !hand.pinkyExt;
    const singleMiddle = hand.middleExt && !hand.indexExt && !hand.ringExt && !hand.pinkyExt;

    // 3. Universal strict 5-finger-open throw & mid-open retention for armed single RED or BLUE
    if (this.armedSingleType && this.armedSingleTimer > 0) {
      if (hand.isFiveFingersOpen) {
        this.fiveFingerTimer += dt;
        this.armedSingleTimer = 0.5;

        const isBlue = this.armedSingleType === "blue";
        const orb = isBlue ? this.blue : this.red;
        const other = isBlue ? this.red : this.blue;
        orb.active = true;
        other.active = false;
        this.state = isBlue ? "BLUE" : "RED";
        const floatGap = orb.radius * 1.65 + hand.handScale * 0.24;
        this._trackOrb(orb, hand.palmCenter.x, hand.topY - floatGap, dt);

        if (this.fiveFingerTimer >= 0.045) {
          this._launchOrb(this.armedSingleType, orb.x, orb.y, awayAimMode);
        }
        return;
      }

      if (hand.extendedCount >= 3 && !isDualPose) {
        // Mid-motion opening hand from 1 finger toward 5 fingers: keep armed orb alive!
        this.fiveFingerTimer = 0;
        this.armedSingleTimer = Math.max(this.armedSingleTimer, 0.6);

        const isBlue = this.armedSingleType === "blue";
        const orb = isBlue ? this.blue : this.red;
        const other = isBlue ? this.red : this.blue;
        orb.active = true;
        other.active = false;
        this.state = isBlue ? "BLUE" : "RED";
        const floatGap = orb.radius * 1.65 + hand.handScale * 0.24;
        this._trackOrb(orb, hand.palmCenter.x, hand.topY - floatGap, dt);
        return;
      }

      this.fiveFingerTimer = 0;
    } else if (!hand.isFiveFingersOpen) {
      this.fiveFingerTimer = 0;
    }

    let candidate = "IDLE";
    if (isDualPose) {
      candidate = "DUAL";
    } else if (singleIndex || singleMiddle) {
      // Right hand: Index -> red, Middle -> blue | Left hand: Index -> blue, Middle -> red
      const isBlue = isLeftHand ? singleIndex : singleMiddle;
      candidate = isBlue ? "BLUE" : "RED";
    }

    // Temporal hysteresis: require incoming pose switch to persist for >= 0.065s
    let effectivePose = this.state;
    if (candidate === this.state) {
      this.poseCandidate = candidate;
      this.poseHoldTime = 0;
      effectivePose = candidate;
    } else {
      if (candidate === this.poseCandidate) {
        this.poseHoldTime += dt;
      } else {
        this.poseCandidate = candidate;
        this.poseHoldTime = dt;
      }
      if (this.poseHoldTime >= 0.065) {
        effectivePose = candidate;
        this.poseHoldTime = 0;
      }
    }

    // 4. DUAL pose (Index + Middle strictly extended, Ring & Pinky closed) -> RED + BLUE
    if (effectivePose === "DUAL") {
      const redTip = isLeftHand ? hand.middleTip : hand.indexTip;
      const blueTip = isLeftHand ? hand.indexTip : hand.middleTip;
      const floatOffset = orbScale * 1.85 + hand.handScale * 0.22;

      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      this._trackOrb(this.red, redTip.x, redTip.y - floatOffset, dt);
      this._trackOrb(this.blue, blueTip.x, blueTip.y - floatOffset, dt);

      const norm = 1 - (fingerGap - mergeThreshold) / Math.max(15, spreadThreshold * 1.4 - mergeThreshold);
      this.closeness = Math.max(0, Math.min(1, norm));
      this.dualTimer += dt;

      if (this.dualTimer >= 0.2) {
        this.armedSingleType = null;
        this.armedSingleTimer = 0;
      }

      if (isDualPose && fingerGap <= mergeThreshold && this.state === "DUAL" && this.dualTimer >= 0.28) {
        this.state = "MERGING";
        this.mergeTimer = 0;
        this.dualTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    // 5. Single-finger RED or BLUE (floating well above fingertip; throw via 5 fingers open!)
    if (effectivePose === "RED" || effectivePose === "BLUE") {
      this.dualTimer = 0;
      const isBlue = effectivePose === "BLUE";
      const type = isBlue ? "blue" : "red";
      const orb = isBlue ? this.blue : this.red;
      const other = isBlue ? this.red : this.blue;

      const useIndex = singleIndex || (!singleMiddle && (isLeftHand ? isBlue : !isBlue));
      const activeTip = useIndex ? hand.indexTip : hand.middleTip;

      orb.active = true;
      other.active = false;
      other.hold = 0;
      this.purple.active = false;
      this.closeness = 0;
      orb.radius = orbScale * 1.05;
      const floatOffset = orb.radius * 1.85 + hand.handScale * 0.24;
      this._trackOrb(orb, activeTip.x, activeTip.y - floatOffset, dt);
      orb.hold += dt;
      this.state = effectivePose;

      if (orb.hold >= 0.14) {
        this.armedSingleType = type;
        this.armedSingleTimer = 0.9;
      }
      return;
    }

    // Closed fist or unrecognized pose -> clean IDLE (only before Purple!)
    this.armedSingleType = null;
    this.armedSingleTimer = 0;
    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.red.hold = 0;
    this.blue.hold = 0;
    this.closeness = 0;
    this.state = "IDLE";
  }

  _updateSealAuto(dt, hands, w, h) {
    const s = this.seal;
    s.age += dt;

    // Follow clasped hands at exact shoulder/hand vertical level (no upward shift!)
    if (hands.length >= 2) {
      const tx = (hands[0].palmCenter.x + hands[1].palmCenter.x) * 0.5;
      const ty = (hands[0].palmCenter.y + hands[1].palmCenter.y) * 0.5;
      s.cx = lerp(s.cx, tx, Math.min(1, dt * 6));
      s.cy = lerp(s.cy, ty, Math.min(1, dt * 6));
    } else if (hands.length === 1) {
      const tx = hands[0].palmCenter.x;
      const ty = hands[0].palmCenter.y;
      s.cx = lerp(s.cx, tx, Math.min(1, dt * 4));
      s.cy = lerp(s.cy, ty, Math.min(1, dt * 4));
    }

    const summonDur = 0.95;
    const convergeDur = 1.25;
    const edgeMargin = s.orbR * 0.65;
    const leftX = Math.max(edgeMargin, s.cx - s.startSep);
    const rightX = Math.min(w - edgeMargin, s.cx + s.startSep);

    // Phase 1: Giant RED on LEFT, Giant BLUE on RIGHT flanking shoulders at hand level!
    if (s.phase === "summon") {
      const p = Math.min(1, s.age / summonDur);
      const ease = 1 - Math.pow(1 - p, 2.5);
      const r = s.orbR * (0.25 + 0.75 * ease);

      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = r;
      this.blue.radius = r;
      this.red.x = leftX;
      this.red.y = s.cy;
      this.blue.x = rightX;
      this.blue.y = s.cy;
      this.closeness = 0.15 + p * 0.25;
      this.state = "SEAL_SUMMON";

      if (s.age >= summonDur) {
        s.phase = "converge";
        s.age = 0;
      }
      return;
    }

    // Phase 2: Pull RED (from LEFT) & BLUE (from RIGHT) horizontally inward to clasped hands!
    if (s.phase === "converge") {
      const p = Math.min(1, s.age / convergeDur);
      const pullEase = Math.pow(p, 1.65);
      const subtleWave = Math.sin(p * Math.PI * 2) * s.orbR * 0.08 * (1 - p);

      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = s.orbR * (1 + p * 0.16);
      this.blue.radius = s.orbR * (1 + p * 0.16);
      this.red.x = lerp(leftX, s.cx, pullEase);
      this.red.y = s.cy - subtleWave;
      this.blue.x = lerp(rightX, s.cx, pullEase);
      this.blue.y = s.cy + subtleWave;
      this.closeness = 0.4 + p * 0.6;
      this.state = "MERGING";

      if (s.age >= convergeDur) {
        this.red.active = false;
        this.blue.active = false;
        this.red.alpha = 0;
        this.blue.alpha = 0;
        this.purple.active = true;
        this.purple.x = s.cx;
        this.purple.y = s.cy;
        this.purple.alpha = 1;
        this.purpleMinRadius = Math.max(52, s.orbR * 1.15);
        this.purple.radius = this.purpleMinRadius;
        this.purple.hold = 0;
        this.purple.charge = 0.35;
        this.fiveFingerTimer = 0;
        this.armedSingleType = null;
        this.armedSingleTimer = 0;
        this.purpleFromTwoHand = true;
        this.seal = null; // Hand control over to live 1- or 2-hand steering (wait for 5 fingers open!)
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(s.cx, s.cy);
      }
      return;
    }
  }

  _updateTwoHand(dt, hands, w, h) {
    if (this.seal) {
      this._updateSealAuto(dt, hands, w, h);
      return;
    }

    if (hands.length === 0) {
      this.lostHandTimer += dt;
      const resetTimeout = this.state === "PURPLE" ? 3.0 : this.requireTwoHandRelease ? 0.4 : 0.35;
      if (this.lostHandTimer >= resetTimeout) {
        this.reset();
      } else if (this.state === "PURPLE") {
        // Keep locked Purple hovering until hand returns or 3.0s elapses
        this.purple.active = true;
      }
      return;
    }
    this.lostHandTimer = 0;

    const sorted = [...hands].sort((a, b) => b.palmCenter.x - a.palmCenter.x);
    const h1 = sorted[0]; // right-side hand on screen (larger X)
    const h2 = sorted[1]; // left-side hand on screen (smaller X)

    const avgScale = h2 ? (h1.handScale + h2.handScale) * 0.5 : h1.handScale;
    const orbScale = Math.max(22, Math.min(48, avgScale * 0.25));
    const getTip = (h) => (h.indexExt ? h.indexTip : h.middleExt ? h.middleTip : h.indexTip);

    // Anti-spam latch: after a 2-hand/Seal blast, wait until hands clearly separate or leave frame!
    if (this.requireTwoHandRelease) {
      if (h1 && h2 && dist2D(h1.palmCenter, h2.palmCenter) > avgScale * 1.95) {
        this.releaseSpreadTimer += dt;
        if (this.releaseSpreadTimer >= 0.15) {
          this.requireTwoHandRelease = false;
          this.releaseSpreadTimer = 0;
        }
      } else {
        this.releaseSpreadTimer = 0;
      }
      this.red.active = false;
      this.blue.active = false;
      this.purple.active = false;
      this.closeness = 0;
      this.state = "IDLE";
      return;
    }

    // 0. Detect Gojo Clasped 2-Hand Seal pose (works even if interlocked fingers report extendedCount === 0!)
    if (h1 && h2 && this.state !== "PURPLE" && this.state !== "MERGING" && !this.wasWideDual) {
      const palmGap = dist2D(h1.palmCenter, h2.palmCenter);
      const wristGap = dist2D(h1.wrist, h2.wrist);
      const mcpGap = dist2D(h1.landmarks[5], h2.landmarks[5]);
      const handsTogether =
        palmGap <= avgScale * 1.75 || wristGap <= avgScale * 1.65 || mcpGap <= avgScale * 1.45;

      if (handsTogether) {
        // Hide any stray single-hand orb while confirming clasped Seal pose
        this.red.active = false;
        this.blue.active = false;
        this.closeness = 0;
        this.sealHoldTimer += dt;
        if (this.sealHoldTimer >= 0.22) {
          const minDim = Math.min(w, h);
          const cx = (h1.palmCenter.x + h2.palmCenter.x) * 0.5;
          const cy = Math.max(h * 0.25, Math.min(h * 0.72, (h1.palmCenter.y + h2.palmCenter.y) * 0.5));
          const orbR = Math.max(54, Math.min(108, minDim * 0.165));
          const startSep = Math.max(orbR * 2.1, Math.min(w * 0.34, w * 0.5 - orbR * 0.85));
          this.seal = {
            phase: "summon",
            age: 0,
            cx,
            cy,
            startSep,
            orbR,
          };
          this.sealHoldTimer = 0;
          this.wideDualHoldTimer = 0;
          this._updateSealAuto(dt, hands, w, h);
          return;
        }
        return;
      } else {
        this.sealHoldTimer = Math.max(0, this.sealHoldTimer - dt * 2);
      }
    } else {
      this.sealHoldTimer = 0;
    }

    // 1. LOCKED PURPLE in 2-hand mode: seamlessly steers with 2 hands or 1 hand, throws ONLY on strict 5 fingers open!
    if (this.state === "PURPLE") {
      this.purple.active = true;
      this.purple.hold += dt;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.4);
      this.purple.radius = Math.max(
        this.purpleMinRadius,
        orbScale * (1.85 + this.purple.charge * 0.72)
      );

      let anchorX;
      let anchorY;
      if (h2) {
        anchorX = (h1.palmCenter.x + h2.palmCenter.x) * 0.5;
        anchorY = Math.max(
          this.purple.radius * 0.85 + 44,
          Math.min(h1.topY, h2.topY) - (this.purple.radius * 1.15 + avgScale * 0.22)
        );
      } else {
        anchorX =
          (h1.landmarks[5].x + h1.landmarks[9].x + h1.indexTip.x + h1.middleTip.x) * 0.25;
        anchorY = Math.max(
          this.purple.radius * 0.85 + 44,
          h1.topY - (this.purple.radius * 1.25 + h1.handScale * 0.26)
        );
      }

      this._trackOrb(this.purple, anchorX, anchorY, dt);

      if (this.purple.hold >= 0.28 && hands.some((h) => h.isFiveFingersOpen)) {
        this.fiveFingerTimer += dt;
      } else {
        this.fiveFingerTimer = Math.max(0, this.fiveFingerTimer - dt * 2);
      }

      if (this.fiveFingerTimer >= 0.055 && this.purple.charge >= 0.25) {
        this._launchOrb("purple", this.purple.x, this.purple.y, false);
      }
      return;
    }

    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const midX = t2 ? (t1.x + t2.x) * 0.5 : t1.x;
      const topFingerY = t2 ? Math.min(t1.y, t2.y) : t1.y;
      const midY = topFingerY - (orbScale * 1.85 + avgScale * 0.22);
      this._trackOrb(this.red, midX, midY, dt);
      this._trackOrb(this.blue, midX, midY, dt);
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
        this.fiveFingerTimer = 0;
        this.armedSingleType = null;
        this.armedSingleTimer = 0;
        this.purpleFromTwoHand = true;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(midX, midY);
      }
      return;
    }

    const h1Active = h1 && (h1.indexExt || h1.middleExt);
    const h2Active = h2 && (h2.indexExt || h2.middleExt);

    if (h1Active && h2Active) {
      const palmGap = dist2D(h1.palmCenter, h2.palmCenter);
      if (palmGap > avgScale * 1.85) {
        this.wideDualHoldTimer += dt;
        if (this.wideDualHoldTimer >= 0.75) {
          this.wasWideDual = true;
        }
      } else {
        this.wideDualHoldTimer = 0;
      }

      if (!this.wasWideDual && palmGap <= avgScale * 1.75) {
        this.state = "IDLE";
        return;
      }

      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      // Match anime screenshot: Left-side hand on screen (h2) = RED, Right-side hand (h1) = BLUE
      const leftTip = getTip(h2);
      const rightTip = getTip(h1);
      const floatOffset = orbScale * 1.85 + avgScale * 0.22;
      this._trackOrb(this.red, leftTip.x, leftTip.y - floatOffset, dt);
      this._trackOrb(this.blue, rightTip.x, rightTip.y - floatOffset, dt);

      const gap = dist2D(this.red, this.blue);
      const mergeThreshold = avgScale * 0.95;
      const maxLinkGap = avgScale * 3.6;
      this.closeness = Math.max(0, Math.min(1, 1 - (gap - mergeThreshold) / (maxLinkGap - mergeThreshold)));

      if (this.wasWideDual && gap <= mergeThreshold) {
        this.state = "MERGING";
        this.mergeTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    if (h1Active) {
      this.wasWideDual = false;
      this.wideDualHoldTimer = 0;
      const isLeftHand = h1.physicalHand === "Left";
      const singleMiddle = h1.middleExt && !h1.indexExt;
      const isBlueOnly = isLeftHand ? !singleMiddle : singleMiddle;
      const orb = isBlueOnly ? this.blue : this.red;
      const other = isBlueOnly ? this.red : this.blue;

      orb.active = true;
      other.active = false;
      this.purple.active = false;
      this.closeness = 0;
      orb.radius = orbScale * 1.05;
      const t1 = getTip(h1);
      const floatOffset = orbScale * 1.85 + avgScale * 0.22;
      this._trackOrb(orb, t1.x, t1.y - floatOffset, dt);
      this.state = isBlueOnly ? "BLUE" : "RED";
      return;
    }

    this.wasWideDual = false;
    this.wideDualHoldTimer = 0;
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
      this._trackOrb(this.red, cx, cy, dt);
    } else if (this.demo.step === 1) {
      this.state = "BLUE";
      this.red.active = false;
      this.blue.active = true;
      this.purple.active = false;
      this.closeness = 0;
      this.blue.radius = 34;
      this._trackOrb(this.blue, cx, cy, dt);
    } else if (this.demo.step === 2) {
      this.state = "DUAL";
      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = 34;
      this.blue.radius = 34;
      const sep = this.demo.down ? Math.max(20, this.demo.separation - dt * 180) : 220;
      this.demo.separation = sep;
      this._trackOrb(this.red, cx - sep * 0.5, cy, dt);
      this._trackOrb(this.blue, cx + sep * 0.5, cy, dt);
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
      this._trackOrb(this.purple, cx, cy, dt);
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
