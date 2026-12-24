/**
 * Precision Gesture Controller v13 for Gojo Satoru.
 * Major accuracy upgrades:
 *  - True 3D `worldLandmarks` joint-angle analysis (curl-proof across phone angles/orientations!)
 *  - Persistent handedness locking (eliminates Red <-> Blue flicker when tilting/pointing)
 *  - Temporal gesture debounce / hysteresis (0.065s confirmation stops 1-frame glitch blinks)
 *  - Seamless `auto` default mode (1-hand, 2-hand manual, and 2-hand Gojo Seal automatically!)
 *  - Hand-aware mapping: Right Hand (Index=Red, Middle=Blue) | Left Hand (Index=Blue, Middle=Red)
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

function analyzeHand(landmarks, worldLandmarks, viewRect, mirrored = true, awayAimMode = false, handedInfo = null) {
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
   * True 3D curl-proof finger extension & camera-aim check (with 2D fallback).
   */
  const checkFinger = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
    const mcp = lm[mcpIdx];
    const pip = lm[pipIdx];
    const tip = lm[tipIdx];

    const dTip = dist2D(wrist, tip);
    const dPip = dist2D(wrist, pip);
    const dMcp = dist2D(wrist, mcp);
    const len2D = dist2D(mcp, tip);
    const straight2D = fingerStraightness2D(mcp, pip, tip);
    const zToward = mcp.z - tip.z;
    const wristZToward = wrist.z - tip.z;
    const zAway = tip.z - mcp.z;
    const wristZAway = tip.z - wrist.z;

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
      const dir3 = normalize3(wTip.x - wMcp.x, wTip.y - wMcp.y, wTip.z - wMcp.z);

      // Curled fingers in a fist have cosPip < 0.35 and lenRatio3D < 0.52 regardless of camera angle!
      const straight3D = cosPip > 0.62 && cosDip > 0.52 && lenRatio3D > 0.68;
      const aimEligible3D = cosPip > 0.55 && lenRatio3D > 0.62;

      let pointingAim = false;
      if (aimEligible3D) {
        if (awayAimMode) {
          // Rear camera 1-hand POV: finger points straight AWAY from lens
          pointingAim =
            dir3.z >= 0.48 ||
            (len2D < handScale * 0.84 && zAway >= 0.028 && straight3D);
        } else {
          // Front camera: finger points straight AT lens (Gambar 2)
          pointingAim =
            -dir3.z >= 0.54 ||
            (len2D < handScale * 0.85 && zToward >= 0.045);
        }
      }

      const extended = straight3D || pointingAim;
      const upright = extended && !pointingAim;

      return {
        extended,
        upright,
        pointingAtCamera: pointingAim,
        len2D,
        lenRatio3D,
        cosPip,
        cosDip,
        dir3,
        zForward: awayAimMode ? Math.max(dir3.z * 0.1, zAway) : Math.max(-dir3.z * 0.1, zToward),
        straight: cosPip,
        tip,
        mcp,
      };
    }

    // Fallback: 2D joint straightness + distance ratios
    const clearlyExtended =
      dTip > dPip * 1.2 &&
      dTip > dMcp * 1.42 &&
      len2D > handScale * 0.56 &&
      straight2D > 0.5;

    let pointingAim = false;
    if (awayAimMode) {
      const notCurled =
        dTip > dMcp * 1.05 &&
        tip.y < mcp.y + handScale * 0.14 &&
        tip.y <= pip.y + handScale * 0.14;
      pointingAim =
        notCurled &&
        len2D < handScale * 0.9 &&
        (zAway >= 0.032 || wristZAway >= 0.055 || (zAway >= 0.012 && len2D < handScale * 0.64 && straight2D > 0.2));
    } else {
      pointingAim =
        (zToward >= 0.048 || wristZToward >= 0.088) &&
        dTip > dMcp * 1.02 &&
        tip.y < mcp.y + handScale * 0.16 &&
        len2D < handScale * 0.92;
    }

    return {
      extended: clearlyExtended || pointingAim,
      upright: clearlyExtended && !pointingAim,
      pointingAtCamera: pointingAim,
      len2D,
      lenRatio3D: len2D / handScale,
      cosPip: straight2D,
      cosDip: straight2D,
      dir3: { x: 0, y: -1, z: 0 },
      zForward: awayAimMode ? zAway : zToward,
      straight: straight2D,
      tip,
      mcp,
    };
  };

  const thumbExt = hasWorld
    ? dist3D(wLm[4], wLm[17]) > dist3D(wLm[3], wLm[17]) * 1.16
    : dist2D(lm[4], pinkyMcp) > dist2D(lm[3], pinkyMcp) * 1.18;

  const index = checkFinger(5, 6, 7, 8);
  const middle = checkFinger(9, 10, 11, 12);
  const ring = checkFinger(13, 14, 15, 16);
  const pinky = checkFinger(17, 18, 19, 20);

  // Anti-bleed guard between index and middle fingers
  let indexExt = index.extended;
  let middleExt = middle.extended;

  if (hasWorld) {
    if (index.cosPip > 0.72 && middle.cosPip < 0.45) middleExt = false;
    if (middle.cosPip > 0.72 && index.cosPip < 0.45) indexExt = false;
  } else {
    if (index.upright && middleExt && !middle.pointingAtCamera && middle.len2D < index.len2D * 0.62) {
      middleExt = false;
    }
    if (middle.upright && indexExt && !index.pointingAtCamera && index.len2D < middle.len2D * 0.62) {
      indexExt = false;
    }
  }

  const extendedCount =
    (thumbExt ? 1 : 0) +
    (indexExt ? 1 : 0) +
    (middleExt ? 1 : 0) +
    (ring.extended ? 1 : 0) +
    (pinky.extended ? 1 : 0);

  const palmCenter = {
    x: (wrist.x + indexMcp.x + pinkyMcp.x) / 3,
    y: (wrist.y + indexMcp.y + pinkyMcp.y) / 3,
  };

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
    isOpenPalm: extendedCount >= 4 && indexExt && middleExt && ring.extended && pinky.extended,
    indexTip: lm[8],
    middleTip: lm[12],
    palmCenter,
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
    wasUp: false,
    upLen: 0,
    aimTimer: 0,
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

    // Persistent handedness tracks (prevents Red <-> Blue swapping during camera-aim tilt!)
    this.handTracks = [];
    this.nextTrackId = 1;

    // Auto mode hand-count transition grace + origin tracking for Purple throws
    this.twoHandGrace = 0;
    this.purpleFromTwoHand = false;

    // Gojo 2-Hand Clasped Seal auto-sequence state
    this.wasWideDual = false;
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
      orb.wasUp = false;
      orb.upLen = 0;
      orb.aimTimer = 0;
    }
    this.closeness = 0;
    this.mergeTimer = 0;
    this.dualTimer = 0;
    this.fireCooldown = 0;
    this.poseCandidate = "IDLE";
    this.poseHoldTime = 0;
    this.twoHandGrace = 0;
    this.purpleFromTwoHand = false;
    this.wasWideDual = false;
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
      orb.wasUp = false;
      orb.upLen = 0;
      orb.aimTimer = 0;
    }
    if (type === "red") this.red.alpha = 0;
    if (type === "blue") this.blue.alpha = 0;
    if (type === "purple") this.purple.alpha = 0;

    this.closeness = 0;
    this.poseCandidate = "IDLE";
    this.poseHoldTime = 0;
    this.twoHandGrace = 0;
    this.purpleFromTwoHand = false;
    this.wasWideDual = false;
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

  _updateCameraAimTrigger(orb, finger, handScale, dt, awayAimMode = false) {
    if (finger.upright) {
      orb.wasUp = true;
      orb.upLen = orb.upLen ? lerp(orb.upLen, finger.len2D, 0.25) : finger.len2D;
      orb.aimTimer = Math.max(0, orb.aimTimer - dt * 2.5);
      return false;
    }

    const baselineLen = orb.upLen || handScale * 1.05;
    const foreshortened = finger.len2D < baselineLen * (awayAimMode ? 0.76 : 0.78);
    const zThresh = awayAimMode ? 0.042 : 0.062;
    const aimedForward = finger.pointingAtCamera && (foreshortened || finger.zForward >= zThresh);

    if (orb.wasUp && orb.hold >= 0.24 && aimedForward) {
      orb.aimTimer += dt;
      if (orb.aimTimer >= 0.13) {
        return true;
      }
    } else {
      orb.aimTimer = Math.max(0, orb.aimTimer - dt * 2);
    }
    return false;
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
    const rect = viewRect || { offsetX: 0, offsetY: 0, drawW: w, drawH: h };
    // Rear camera POV away-pointing applies ONLY to 1-hand mode (or Auto mode while using 1 hand)
    const awayAimMode = rearCam && (this.mode === "one-hand" || this.mode === "auto");

    let hands =
      this.mode === "demo"
        ? []
        : (rawHands || []).map((lm, i) =>
            analyzeHand(
              lm,
              rawWorldHands && rawWorldHands[i],
              rect,
              mirrored,
              awayAimMode,
              rawHandedness && rawHandedness[i]
            )
          );

    if (hands.length > 0) {
      hands = this._stabilizeHands(hands, w, h);
    } else {
      // Still expire old tracks when no hands are detected
      this.handTracks = this.handTracks.filter((tr) => this.time - tr.lastSeen <= 0.35);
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
      if (this.lostHandTimer > 0.35) {
        this.reset();
      }
      return;
    }
    this.lostHandTimer = 0;

    const fingerGap = dist2D(hand.indexTip, hand.middleTip);
    const mergeThreshold = hand.handScale * 0.44;
    const spreadThreshold = hand.handScale * 0.56;
    const orbScale = Math.max(20, Math.min(44, hand.handScale * 0.24));

    // 1. HOLLOW PURPLE active -> Buka 5 Jari ATAU arahkan 2 jari ke kamera (Gambar 2)!
    if (this.state === "PURPLE") {
      if (hand.extendedCount === 0) {
        this.purple.active = false;
        this.purple.charge = 0;
        this.purple.hold = 0;
        this.purple.wasUp = false;
        this.purple.aimTimer = 0;
        this.purpleFromTwoHand = false;
        this.state = "IDLE";
        this.poseCandidate = "IDLE";
        this.poseHoldTime = 0;
        return;
      }

      this.purple.active = true;
      this.purple.hold += dt;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.45);
      const anchorX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const anchorY = (hand.indexTip.y + hand.middleTip.y) * 0.5 - orbScale * 0.45;
      this._trackOrb(this.purple, anchorX, anchorY, dt);
      this.purple.radius = orbScale * (1.75 + this.purple.charge * 0.65);

      const aimed =
        this._updateCameraAimTrigger(this.purple, hand.index, hand.handScale, dt, awayAimMode) ||
        (hand.index.pointingAtCamera && hand.middle.pointingAtCamera && this.purple.hold >= 0.35);
      if ((hand.isOpenPalm || aimed) && this.purple.charge >= 0.3) {
        this._launchOrb("purple", this.purple.x, this.purple.y, awayAimMode);
      }
      return;
    }

    // 2. Merging transition (never debounced)
    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const midX = (hand.indexTip.x + hand.middleTip.x) * 0.5;
      const midY = (hand.indexTip.y + hand.middleTip.y) * 0.5 - orbScale * 0.4;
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
        this.purple.wasUp = true;
        this.purple.upLen = hand.index.len2D || hand.handScale;
        this.purple.aimTimer = 0;
        this.purpleFromTwoHand = false;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(midX, midY);
      }
      return;
    }

    // Determine raw candidate pose for debounce/hysteresis
    const isLeftHand = hand.physicalHand === "Left";
    const isDualPose = hand.indexExt && hand.middleExt && !hand.ringExt && !hand.pinkyExt;
    const singleIndex = hand.indexExt && !hand.middleExt && !hand.ringExt && !hand.pinkyExt;
    const singleMiddle = hand.middleExt && !hand.indexExt && !hand.ringExt && !hand.pinkyExt;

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

    // 3. DUAL pose (Index + Middle strictly extended, Ring & Pinky closed) -> RED + BLUE
    if (effectivePose === "DUAL") {
      const redTip = isLeftHand ? hand.middleTip : hand.indexTip;
      const blueTip = isLeftHand ? hand.indexTip : hand.middleTip;

      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      this._trackOrb(this.red, redTip.x, redTip.y - orbScale * 0.28, dt);
      this._trackOrb(this.blue, blueTip.x, blueTip.y - orbScale * 0.28, dt);

      const norm = 1 - (fingerGap - mergeThreshold) / Math.max(15, spreadThreshold * 1.4 - mergeThreshold);
      this.closeness = Math.max(0, Math.min(1, norm));
      this.dualTimer += dt;

      if (isDualPose && fingerGap <= mergeThreshold && this.state === "DUAL" && this.dualTimer >= 0.28) {
        this.state = "MERGING";
        this.mergeTimer = 0;
        this.dualTimer = 0;
      } else {
        this.state = "DUAL";
      }
      return;
    }

    // 4. Single-finger RED or BLUE
    if (effectivePose === "RED" || effectivePose === "BLUE") {
      this.dualTimer = 0;
      const isBlue = effectivePose === "BLUE";
      const type = isBlue ? "blue" : "red";
      const orb = isBlue ? this.blue : this.red;
      const other = isBlue ? this.red : this.blue;

      // Match active finger cleanly even while debouncing a brief glitch
      const useIndex = singleIndex || (!singleMiddle && (isLeftHand ? isBlue : !isBlue));
      const activeFinger = useIndex ? hand.index : hand.middle;
      const activeTip = useIndex ? hand.indexTip : hand.middleTip;

      orb.active = true;
      other.active = false;
      other.hold = 0;
      other.wasUp = false;
      other.aimTimer = 0;
      this.purple.active = false;
      this.closeness = 0;
      orb.radius = orbScale * 1.05;
      this._trackOrb(orb, activeTip.x, activeTip.y - orbScale * 0.28, dt);
      orb.hold += dt;
      this.state = effectivePose;

      if (this._updateCameraAimTrigger(orb, activeFinger, hand.handScale, dt, awayAimMode)) {
        this._launchOrb(type, orb.x, orb.y, awayAimMode);
      }
      return;
    }

    // Closed fist or unrecognized pose -> clean IDLE
    this.red.active = false;
    this.blue.active = false;
    this.purple.active = false;
    this.red.hold = 0;
    this.blue.hold = 0;
    this.red.wasUp = false;
    this.blue.wasUp = false;
    this.red.aimTimer = 0;
    this.blue.aimTimer = 0;
    this.closeness = 0;
    this.state = "IDLE";
  }

  _updateSealAuto(dt, hands, w, h) {
    const s = this.seal;
    s.age += dt;

    if (hands.length >= 2) {
      const tx = (hands[0].palmCenter.x + hands[1].palmCenter.x) * 0.5;
      const ty = (hands[0].palmCenter.y + hands[1].palmCenter.y) * 0.5 - s.orbR * 0.35;
      s.cx = lerp(s.cx, tx, Math.min(1, dt * 6));
      s.cy = lerp(s.cy, ty, Math.min(1, dt * 6));
    } else if (hands.length === 1) {
      const tx = hands[0].palmCenter.x;
      const ty = hands[0].palmCenter.y - s.orbR * 0.35;
      s.cx = lerp(s.cx, tx, Math.min(1, dt * 4));
      s.cy = lerp(s.cy, ty, Math.min(1, dt * 4));
    }

    const summonDur = 0.85;
    const convergeDur = 1.25;
    const purpleChargeDur = 0.85;

    if (s.phase === "summon") {
      const p = Math.min(1, s.age / summonDur);
      const ease = 1 - Math.pow(1 - p, 2.5);
      const r = s.orbR * (0.25 + 0.75 * ease);

      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = r;
      this.blue.radius = r;
      this.red.x = s.cx + s.startSep;
      this.red.y = s.cy;
      this.blue.x = s.cx - s.startSep;
      this.blue.y = s.cy;
      this.closeness = 0.15 + p * 0.25;
      this.state = "SEAL_SUMMON";

      if (s.age >= summonDur) {
        s.phase = "converge";
        s.age = 0;
      }
      return;
    }

    if (s.phase === "converge") {
      const p = Math.min(1, s.age / convergeDur);
      const pullEase = Math.pow(p, 1.55);
      const curSep = s.startSep * (1 - pullEase);
      const swirlAngle = p * Math.PI * 0.85;
      const offsetX = Math.cos(swirlAngle) * curSep;
      const offsetY = Math.sin(swirlAngle) * curSep * 0.42;

      this.red.active = true;
      this.blue.active = true;
      this.purple.active = false;
      this.red.radius = s.orbR * (1 + p * 0.18);
      this.blue.radius = s.orbR * (1 + p * 0.18);
      this.red.x = s.cx + offsetX;
      this.red.y = s.cy - offsetY;
      this.blue.x = s.cx - offsetX;
      this.blue.y = s.cy + offsetY;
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
        this.purple.radius = s.orbR * 1.45;
        this.purple.charge = 0.25;
        this.purpleFromTwoHand = true;
        s.phase = "purple";
        s.age = 0;
        this.state = "PURPLE";
        if (this.onMerge) this.onMerge(s.cx, s.cy);
      }
      return;
    }

    if (s.phase === "purple") {
      const p = Math.min(1, s.age / purpleChargeDur);
      this.purple.active = true;
      this.purple.x = s.cx;
      this.purple.y = s.cy;
      this.purple.charge = 0.25 + p * 0.75;
      this.purple.radius = s.orbR * (1.45 + p * 0.55);
      this.state = "PURPLE";

      if (s.age >= purpleChargeDur) {
        this._launchOrb("purple", s.cx, s.cy, false);
      }
    }
  }

  _updateTwoHand(dt, hands, w, h) {
    if (this.seal) {
      this._updateSealAuto(dt, hands, w, h);
      return;
    }

    if (hands.length === 0) {
      this.lostHandTimer += dt;
      if (this.lostHandTimer > 0.35) {
        this.reset();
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
    const getMainFinger = (h) => (h.indexExt ? h.index : h.middle);

    // 0. Detect Gojo Clasped 2-Hand Seal pose
    if (h1 && h2 && this.state !== "PURPLE" && this.state !== "MERGING" && !this.wasWideDual) {
      const palmGap = dist2D(h1.palmCenter, h2.palmCenter);
      const wristGap = dist2D(h1.wrist, h2.wrist);
      const handsTogether = palmGap <= avgScale * 1.55 || wristGap <= avgScale * 1.45;
      const fingersUp = h1.extendedCount >= 1 || h2.extendedCount >= 1;

      if (handsTogether && fingersUp) {
        this.sealHoldTimer += dt;
        if (this.sealHoldTimer >= 0.28) {
          const minDim = Math.min(w, h);
          const cx = (h1.palmCenter.x + h2.palmCenter.x) * 0.5;
          const cy = Math.max(h * 0.28, Math.min(h * 0.65, (h1.palmCenter.y + h2.palmCenter.y) * 0.5 - 20));
          this.seal = {
            phase: "summon",
            age: 0,
            cx,
            cy,
            startSep: Math.min(w * 0.34, minDim * 0.42),
            orbR: Math.max(42, Math.min(72, minDim * 0.115)),
          };
          this.sealHoldTimer = 0;
          this._updateSealAuto(dt, hands, w, h);
          return;
        }
      } else {
        this.sealHoldTimer = Math.max(0, this.sealHoldTimer - dt * 2);
      }
    } else {
      this.sealHoldTimer = 0;
    }

    // 1. HOLLOW PURPLE -> ONLY Purple can be launched in Mode 2 Tangan (front-style full-screen!)
    if (this.state === "PURPLE") {
      this.purple.active = true;
      this.purple.hold += dt;
      this.purple.charge = Math.min(1, this.purple.charge + dt * 1.4);

      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const anchor = t2
        ? { x: (t1.x + t2.x) * 0.5, y: (t1.y + t2.y) * 0.5 }
        : { x: t1.x, y: t1.y - orbScale * 0.4 };

      this._trackOrb(this.purple, anchor.x, anchor.y, dt);
      this.purple.radius = orbScale * (1.85 + this.purple.charge * 0.72);

      const anyOpenPalm = hands.some((h) => h.isOpenPalm);
      const aimed = this._updateCameraAimTrigger(this.purple, getMainFinger(h1), avgScale, dt, false);
      if ((anyOpenPalm || aimed) && this.purple.charge >= 0.3) {
        this._launchOrb("purple", this.purple.x, this.purple.y, false);
      }
      return;
    }

    if (this.state === "MERGING") {
      this.mergeTimer += dt;
      const t1 = getTip(h1);
      const t2 = h2 ? getTip(h2) : null;
      const midX = t2 ? (t1.x + t2.x) * 0.5 : t1.x;
      const midY = t2 ? (t1.y + t2.y) * 0.5 : t1.y;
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
        this.purple.wasUp = true;
        this.purple.upLen = getMainFinger(h1).len2D || avgScale;
        this.purple.aimTimer = 0;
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
      if (palmGap > avgScale * 1.65) {
        this.wasWideDual = true;
      }

      if (!this.wasWideDual && palmGap <= avgScale * 1.55) {
        this.state = "IDLE";
        return;
      }

      this.red.active = true;
      this.blue.active = true;
      this.red.radius = orbScale;
      this.blue.radius = orbScale;

      const t1 = getTip(h1);
      const t2 = getTip(h2);
      this._trackOrb(this.red, t1.x, t1.y - orbScale * 0.28, dt);
      this._trackOrb(this.blue, t2.x, t2.y - orbScale * 0.28, dt);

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
      this.wasWideDual = false;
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
      this._trackOrb(orb, t1.x, t1.y - orbScale * 0.28, dt);
      this.state = isBlueOnly ? "BLUE" : "RED";
      return;
    }

    this.wasWideDual = false;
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
