import * as THREE from 'three';

interface FingerJoints {
  proximal: THREE.Group;
  distal: THREE.Group;
  restCurl: number;
}

interface ArmRig {
  root: THREE.Group;
  shoulderPivot: THREE.Group;
  wristPivot: THREE.Group;
  fingers: {
    thumb: FingerJoints;
    index: FingerJoints;
    middle: FingerJoints;
    ring: FingerJoints;
    pinky: FingerJoints;
  };
  ringEmissiveMat?: THREE.MeshStandardMaterial;
  slingRingGroup?: THREE.Group;
  tipAnchor: THREE.Object3D;
}

export interface HandPoseState {
  equipped: boolean;
  isCasting: boolean;
  isSlashMotion: boolean;
  hasOpenPortal: boolean;
  castNdcX: number; // -1..1
  castNdcY: number; // -1..1
  castVelX: number;
  castVelY: number;
  headYawVel: number;
  headPitchVel: number;
  walkSpeedNorm: number;
  walkPhase: number;
  portalPullBlend: number; // 0..1 brief outward pull flourish as portal commits
}

const _targetVec = new THREE.Vector3();
const _localDir = new THREE.Vector3();

export class FirstPersonHandsRig {
  public readonly group: THREE.Group;

  private readonly leftArm: ArmRig;
  private readonly rightArm: ArmRig;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  // Smooth kinematic states
  private equipBlend = 0;
  private equipInspectTimer = 0;
  private wasEquipped = false;
  private castBlend = 0;
  private ringGlow = 0.15;
  private smoothNdcX = 0.15;
  private smoothNdcY = 0.05;
  private smoothVelX = 0;
  private smoothVelY = 0;
  private swayYaw = 0;
  private swayPitch = 0;

  // Shared materials
  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly skinJointMat: THREE.MeshStandardMaterial;
  private readonly sleeveMat: THREE.MeshStandardMaterial;
  private readonly wrapMat: THREE.MeshStandardMaterial;
  private readonly bracerMat: THREE.MeshStandardMaterial;
  private readonly brassMat: THREE.MeshStandardMaterial;
  private readonly runeGlowMat: THREE.MeshStandardMaterial;

  constructor(isSoftwareGl: boolean) {
    this.group = new THREE.Group();

    this.skinMat = new THREE.MeshStandardMaterial({
      color: 0xc89578,
      roughness: 0.58,
      metalness: 0.02,
    });
    this.skinJointMat = new THREE.MeshStandardMaterial({
      color: 0xb68166,
      roughness: 0.64,
      metalness: 0.02,
    });
    this.sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x171b28,
      roughness: 0.9,
      metalness: 0.04,
    });
    this.wrapMat = new THREE.MeshStandardMaterial({
      color: 0x222638,
      roughness: 0.82,
      metalness: 0.06,
    });
    this.bracerMat = new THREE.MeshStandardMaterial({
      color: 0x2a1d17,
      roughness: 0.64,
      metalness: 0.12,
    });
    this.brassMat = new THREE.MeshStandardMaterial({
      color: 0xc89944,
      roughness: 0.24,
      metalness: 0.92,
    });
    this.runeGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffb347,
      emissive: new THREE.Color(0xff7b1c),
      emissiveIntensity: 0.25,
      roughness: 0.3,
      metalness: 0.65,
    });

    this.disposableMaterials.push(
      this.skinMat,
      this.skinJointMat,
      this.sleeveMat,
      this.wrapMat,
      this.bracerMat,
      this.brassMat,
      this.runeGlowMat,
    );

    this.leftArm = this.buildArm('left', isSoftwareGl);
    this.rightArm = this.buildArm('right', isSoftwareGl);

    this.group.add(this.leftArm.root);
    this.group.add(this.rightArm.root);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo);
    return geo;
  }

  private buildFinger(
    lengthProx: number,
    lengthDist: number,
    radius: number,
    restCurl: number,
    isThumb = false,
  ): FingerJoints {
    const proximal = new THREE.Group();

    // Knuckle sphere
    const knuckleGeo = this.trackGeo(new THREE.SphereGeometry(radius * 1.06, 10, 8));
    const knuckle = new THREE.Mesh(knuckleGeo, this.skinJointMat);
    proximal.add(knuckle);

    // Proximal phalanx along -Z (pointing forward from palm)
    const proxGeo = this.trackGeo(new THREE.CapsuleGeometry(radius * 0.95, lengthProx, 6, 10));
    proxGeo.rotateX(Math.PI / 2);
    const proxMesh = new THREE.Mesh(proxGeo, this.skinMat);
    proxMesh.position.z = -(lengthProx * 0.5 + radius * 0.35);
    proximal.add(proxMesh);

    const distal = new THREE.Group();
    distal.position.z = -(lengthProx + radius * 0.55);

    const midKnuckleGeo = this.trackGeo(new THREE.SphereGeometry(radius * 0.9, 8, 8));
    const midKnuckle = new THREE.Mesh(midKnuckleGeo, this.skinJointMat);
    distal.add(midKnuckle);

    const distGeo = this.trackGeo(new THREE.CapsuleGeometry(radius * 0.78, lengthDist, 6, 10));
    distGeo.rotateX(Math.PI / 2);
    const distMesh = new THREE.Mesh(distGeo, this.skinMat);
    distMesh.position.z = -(lengthDist * 0.5 + radius * 0.25);
    distal.add(distMesh);

    proximal.add(distal);

    if (isThumb) {
      proximal.rotation.order = 'YXZ';
    }

    return { proximal, distal, restCurl };
  }

  private buildSlingRing(): THREE.Group {
    const ringGroup = new THREE.Group();

    // Twin finger loops (worn across index + middle fingers)
    const loopGeo = this.trackGeo(new THREE.TorusGeometry(0.0135, 0.0032, 10, 22));
    const loopA = new THREE.Mesh(loopGeo, this.brassMat);
    loopA.position.set(-0.0105, 0, 0);
    ringGroup.add(loopA);

    const loopB = new THREE.Mesh(loopGeo, this.brassMat);
    loopB.position.set(0.0105, 0, 0);
    ringGroup.add(loopB);

    // Sculpted beveled dorsal bridge plate
    const barShape = new THREE.Shape();
    barShape.moveTo(-0.025, -0.0055);
    barShape.lineTo(0.025, -0.0055);
    barShape.lineTo(0.021, 0.007);
    barShape.lineTo(-0.021, 0.007);
    barShape.closePath();

    const barGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(barShape, {
        depth: 0.0075,
        bevelEnabled: true,
        bevelThickness: 0.0022,
        bevelSize: 0.0018,
        bevelSegments: 2,
      }),
    );
    barGeo.center();
    const bridge = new THREE.Mesh(barGeo, this.brassMat);
    bridge.position.set(0, 0.0145, 0);
    ringGroup.add(bridge);

    // Glowing etched arcane rune strip inset on top of Sling Ring bridge
    const runeGeo = this.trackGeo(new THREE.BoxGeometry(0.031, 0.0024, 0.0045));
    const runeBar = new THREE.Mesh(runeGeo, this.runeGlowMat);
    runeBar.position.set(0, 0.0195, 0);
    ringGroup.add(runeBar);

    const coreStudGeo = this.trackGeo(new THREE.OctahedronGeometry(0.0045, 0));
    const coreStud = new THREE.Mesh(coreStudGeo, this.runeGlowMat);
    coreStud.position.set(0, 0.02, 0);
    ringGroup.add(coreStud);

    return ringGroup;
  }

  private buildArm(side: 'left' | 'right', isSoftwareGl: boolean): ArmRig {
    const mirror = side === 'left' ? -1 : 1;
    const root = new THREE.Group();
    const shoulderPivot = new THREE.Group();
    root.add(shoulderPivot);

    // 1. Forearm sorcerer tunic sleeve (extending backward along +Z from wrist)
    const sleeveGeo = this.trackGeo(new THREE.CylinderGeometry(0.042, 0.062, 0.38, 16));
    sleeveGeo.rotateX(Math.PI / 2);
    const sleeve = new THREE.Mesh(sleeveGeo, this.sleeveMat);
    sleeve.position.set(0, 0, 0.21);
    sleeve.castShadow = !isSoftwareGl;
    shoulderPivot.add(sleeve);

    // Wrapped tunic cloth folds
    const wrapGeo = this.trackGeo(new THREE.TorusGeometry(0.049, 0.0085, 8, 20));
    for (let i = 0; i < 3; i++) {
      const wrap = new THREE.Mesh(wrapGeo, this.wrapMat);
      wrap.position.set(0, 0, 0.11 + i * 0.068);
      wrap.rotation.x = 0.26 * (i % 2 === 0 ? 1 : -1);
      wrap.rotation.y = 0.18 * mirror;
      wrap.scale.set(1.0 + i * 0.06, 0.92 + i * 0.05, 1.15);
      shoulderPivot.add(wrap);
    }

    // Leather wrist bracer & bronze trim ring
    const bracerGeo = this.trackGeo(new THREE.CylinderGeometry(0.036, 0.043, 0.092, 16));
    bracerGeo.rotateX(Math.PI / 2);
    const bracer = new THREE.Mesh(bracerGeo, this.bracerMat);
    bracer.position.set(0, 0, 0.056);
    shoulderPivot.add(bracer);

    const trimGeo = this.trackGeo(new THREE.TorusGeometry(0.037, 0.0028, 8, 22));
    const trim = new THREE.Mesh(trimGeo, this.brassMat);
    trim.position.set(0, 0, 0.015);
    shoulderPivot.add(trim);

    // 2. Wrist Pivot -> Hand & Fingers
    const wristPivot = new THREE.Group();
    wristPivot.position.set(0, 0, 0.01);
    shoulderPivot.add(wristPivot);

    // Sculpted beveled palm
    const palmShape = new THREE.Shape();
    palmShape.moveTo(-0.028, -0.005);
    palmShape.lineTo(0.028, -0.005);
    palmShape.lineTo(0.034, 0.072);
    palmShape.lineTo(0.018, 0.082);
    palmShape.lineTo(-0.022, 0.08);
    palmShape.lineTo(-0.033, 0.068);
    palmShape.closePath();

    const palmGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(palmShape, {
        depth: 0.015,
        bevelEnabled: true,
        bevelThickness: 0.007,
        bevelSize: 0.0055,
        bevelSegments: 2,
      }),
    );
    // Align palm along -Z (wrist at 0, knuckles around -0.082)
    palmGeo.rotateX(-Math.PI / 2);
    palmGeo.translate(0, -0.0075, 0);
    if (side === 'left') {
      palmGeo.scale(-1, 1, 1);
    }
    const palmMesh = new THREE.Mesh(palmGeo, this.skinMat);
    wristPivot.add(palmMesh);

    // 3. Articulated Fingers
    // Thumb sits on inner side (x = -mirror * 0.034)
    const thumb = this.buildFinger(0.026, 0.022, 0.0082, 0.36, true);
    thumb.proximal.position.set(-mirror * 0.032, -0.002, -0.028);
    thumb.proximal.rotation.y = mirror * 0.65;
    thumb.proximal.rotation.z = mirror * 0.48;
    wristPivot.add(thumb.proximal);

    const index = this.buildFinger(0.034, 0.028, 0.0072, 0.38);
    index.proximal.position.set(-mirror * 0.023, 0.003, -0.079);
    wristPivot.add(index.proximal);

    const middle = this.buildFinger(0.038, 0.031, 0.0074, 0.44);
    middle.proximal.position.set(-mirror * 0.007, 0.004, -0.083);
    wristPivot.add(middle.proximal);

    const ring = this.buildFinger(0.035, 0.028, 0.007, 0.54);
    ring.proximal.position.set(mirror * 0.01, 0.002, -0.08);
    wristPivot.add(ring.proximal);

    const pinky = this.buildFinger(0.027, 0.022, 0.0062, 0.64);
    pinky.proximal.position.set(mirror * 0.025, -0.001, -0.074);
    wristPivot.add(pinky.proximal);

    // Mount Sling Ring across left index & middle fingers
    let slingRing: THREE.Group | undefined;
    if (side === 'left') {
      slingRing = this.buildSlingRing();
      slingRing.position.set(0.008, 0.002, -0.022);
      slingRing.visible = false;
      index.proximal.add(slingRing);
    }

    // Tip anchor on right index/middle fingertips for world-space spark alignment
    const tipAnchor = new THREE.Object3D();
    tipAnchor.position.set(0, 0, -0.035);
    index.distal.add(tipAnchor);

    return {
      root,
      shoulderPivot,
      wristPivot,
      fingers: { thumb, index, middle, ring, pinky },
      ringEmissiveMat: side === 'left' ? this.runeGlowMat : undefined,
      slingRingGroup: slingRing,
      tipAnchor,
    };
  }

  public getRightFingertipWorldPos(out: THREE.Vector3): THREE.Vector3 {
    this.rightArm.tipAnchor.getWorldPosition(out);
    return out;
  }

  public getSlingRingWorldPos(out: THREE.Vector3): THREE.Vector3 {
    this.leftArm.wristPivot.getWorldPosition(out);
    return out;
  }

  public update(dt: number, timeSec: number, state: HandPoseState) {
    // Detect equip transition for a crisp lift-and-slip-on inspection flourish
    if (state.equipped && !this.wasEquipped) {
      this.equipInspectTimer = 0.55;
    }
    this.wasEquipped = state.equipped;
    if (this.equipInspectTimer > 0) {
      this.equipInspectTimer = Math.max(0, this.equipInspectTimer - dt);
    }
    const inspectLift = Math.sin((this.equipInspectTimer / 0.55) * Math.PI);

    this.equipBlend = THREE.MathUtils.damp(this.equipBlend, state.equipped ? 1 : 0, 14, dt);
    if (this.leftArm.slingRingGroup) {
      this.leftArm.slingRingGroup.visible = this.equipBlend > 0.03;
      // Slide Sling Ring smoothly from fingertip toward knuckles as it equips
      this.leftArm.slingRingGroup.position.z = THREE.MathUtils.lerp(-0.058, -0.022, this.equipBlend);
      this.leftArm.slingRingGroup.scale.setScalar(THREE.MathUtils.lerp(0.65, 1.0, this.equipBlend));
    }

    // Smooth casting engagement & pointer tracking
    const targetCast = state.equipped
      ? state.isCasting
        ? 1
        : state.hasOpenPortal
          ? 0.34
          : 0.14
      : 0;
    this.castBlend = THREE.MathUtils.damp(this.castBlend, targetCast, state.isCasting ? 14 : 7.5, dt);

    const targetNdcX = state.isCasting ? state.castNdcX : 0.14;
    const targetNdcY = state.isCasting ? state.castNdcY : -0.1;
    this.smoothNdcX = THREE.MathUtils.damp(this.smoothNdcX, targetNdcX, 18, dt);
    this.smoothNdcY = THREE.MathUtils.damp(this.smoothNdcY, targetNdcY, 18, dt);

    this.smoothVelX = THREE.MathUtils.damp(this.smoothVelX, state.isCasting ? state.castVelX : 0, 14, dt);
    this.smoothVelY = THREE.MathUtils.damp(this.smoothVelY, state.isCasting ? state.castVelY : 0, 14, dt);

    // Subtle first-person head-turn inertia & walking bob
    this.swayYaw = THREE.MathUtils.damp(this.swayYaw, THREE.MathUtils.clamp(-state.headYawVel * 0.022, -0.06, 0.06), 10, dt);
    this.swayPitch = THREE.MathUtils.damp(this.swayPitch, THREE.MathUtils.clamp(-state.headPitchVel * 0.022, -0.05, 0.05), 10, dt);

    const breathY = Math.sin(timeSec * 1.7) * 0.0045;
    const breathRot = Math.cos(timeSec * 1.35) * 0.012;
    const walkBobY = Math.abs(Math.sin(state.walkPhase)) * -0.012 * state.walkSpeedNorm;
    const walkBobX = Math.cos(state.walkPhase) * 0.01 * state.walkSpeedNorm;

    // Sling Ring arcane glow intensity
    const targetGlow = state.equipped
      ? state.isCasting
        ? 2.4
        : state.hasOpenPortal
          ? 1.05
          : 0.45 + inspectLift * 1.4
      : 0;
    this.ringGlow = THREE.MathUtils.damp(this.ringGlow, targetGlow, 10, dt);
    this.runeGlowMat.emissiveIntensity =
      this.ringGlow * (0.85 + 0.15 * Math.sin(timeSec * 22));

    // =========================================================
    // 1. LEFT HAND (Sling Ring Anchor Stance)
    // =========================================================
    const pull = state.portalPullBlend;
    const leftIdlePos = _targetVec.set(
      THREE.MathUtils.lerp(-0.31, -0.24, this.equipBlend) + inspectLift * 0.07,
      THREE.MathUtils.lerp(-0.36, -0.24, this.equipBlend) + inspectLift * 0.12,
      THREE.MathUtils.lerp(-0.36, -0.41, this.equipBlend) - inspectLift * 0.04,
    );
    const leftCastX = -0.175 - pull * 0.065 + this.smoothNdcX * 0.035;
    const leftCastY = -0.095 + this.smoothNdcY * 0.035;
    const leftCastZ = -0.45 - pull * 0.03;

    this.leftArm.root.position.set(
      THREE.MathUtils.lerp(leftIdlePos.x, leftCastX, this.castBlend) + walkBobX + this.swayYaw * 0.5,
      THREE.MathUtils.lerp(leftIdlePos.y, leftCastY, this.castBlend) + breathY + walkBobY + this.swayPitch * 0.5,
      THREE.MathUtils.lerp(leftIdlePos.z, leftCastZ, this.castBlend),
    );

    // Angle left palm vertically/slightly open toward the right hand's focus
    const tremor = state.isCasting ? Math.sin(timeSec * 28) * 0.006 : 0;
    this.leftArm.shoulderPivot.rotation.set(
      THREE.MathUtils.lerp(-0.26, 0.14, this.castBlend) + breathRot + tremor + inspectLift * 0.18,
      THREE.MathUtils.lerp(0.28, -0.42 - pull * 0.18, this.castBlend) - inspectLift * 0.35,
      THREE.MathUtils.lerp(0.32 - this.equipBlend * 0.35, -1.18, this.castBlend) - inspectLift * 0.45,
    );
    this.leftArm.wristPivot.rotation.set(
      THREE.MathUtils.lerp(0.18, -0.12, this.castBlend),
      THREE.MathUtils.lerp(0, 0.18, this.castBlend),
      0,
    );

    // Left fingers: steady two-finger Sling Ring brace
    const lf = this.leftArm.fingers;
    const lBrace = this.castBlend;
    lf.index.proximal.rotation.x = THREE.MathUtils.lerp(lf.index.restCurl, 0.22, lBrace);
    lf.index.distal.rotation.x = THREE.MathUtils.lerp(lf.index.restCurl * 0.8, 0.26, lBrace);
    lf.middle.proximal.rotation.x = THREE.MathUtils.lerp(lf.middle.restCurl, 0.24, lBrace);
    lf.middle.distal.rotation.x = THREE.MathUtils.lerp(lf.middle.restCurl * 0.85, 0.28, lBrace);
    lf.ring.proximal.rotation.x = THREE.MathUtils.lerp(lf.ring.restCurl, 0.92, lBrace);
    lf.ring.distal.rotation.x = THREE.MathUtils.lerp(lf.ring.restCurl, 1.05, lBrace);
    lf.pinky.proximal.rotation.x = THREE.MathUtils.lerp(lf.pinky.restCurl, 1.05, lBrace);
    lf.pinky.distal.rotation.x = THREE.MathUtils.lerp(lf.pinky.restCurl, 1.12, lBrace);
    lf.thumb.proximal.rotation.x = THREE.MathUtils.lerp(0.35, 0.55, lBrace);

    // =========================================================
    // 2. RIGHT HAND (Spark-Weaving Hand Following Casting Gesture)
    // =========================================================
    const rightIdleX = THREE.MathUtils.lerp(0.31, 0.25, this.equipBlend);
    const rightIdleY = THREE.MathUtils.lerp(-0.36, -0.27, this.equipBlend);
    const rightIdleZ = THREE.MathUtils.lerp(-0.36, -0.4, this.equipBlend);

    // Position the right hand along the lower-to-mid arc of the screen cursor
    const reachX = 0.08 + this.smoothNdcX * 0.24 + pull * 0.08;
    const reachY = -0.15 + this.smoothNdcY * 0.19;
    const reachZ = -0.44 - Math.abs(this.smoothNdcX) * 0.03;

    this.rightArm.root.position.set(
      THREE.MathUtils.lerp(rightIdleX, reachX, this.castBlend) + walkBobX + this.swayYaw * 0.55,
      THREE.MathUtils.lerp(rightIdleY, reachY, this.castBlend) - breathY + walkBobY + this.swayPitch * 0.55,
      THREE.MathUtils.lerp(rightIdleZ, reachZ, this.castBlend),
    );

    // Aim the right hand's extended fingers directly toward the active cursor ray at cast distance (z = -2.6m)
    _localDir.set(this.smoothNdcX * 1.45, this.smoothNdcY * 0.95, -2.6).sub(this.rightArm.root.position).normalize();
    const aimYaw = Math.atan2(-_localDir.x, -_localDir.z);
    const aimPitch = Math.asin(THREE.MathUtils.clamp(_localDir.y, -0.85, 0.85));

    const velRoll = THREE.MathUtils.clamp(-this.smoothVelX * 0.08, -0.38, 0.38);
    const slashRoll = state.isSlashMotion ? 0.55 : 0;

    this.rightArm.shoulderPivot.rotation.set(
      THREE.MathUtils.lerp(-0.24, aimPitch * 0.72, this.castBlend) - breathRot,
      THREE.MathUtils.lerp(-0.25, aimYaw * 0.82, this.castBlend),
      THREE.MathUtils.lerp(-0.28, 0.42 + velRoll + slashRoll, this.castBlend),
    );
    this.rightArm.wristPivot.rotation.set(
      THREE.MathUtils.lerp(0.16, aimPitch * 0.28 - this.smoothVelY * 0.04, this.castBlend),
      THREE.MathUtils.lerp(0, aimYaw * 0.22, this.castBlend),
      0,
    );

    // Right fingers: extend Index + Middle together in mystic spark-weaving gesture, curl Ring + Pinky
    const rf = this.rightArm.fingers;
    const rPose = this.castBlend;
    rf.index.proximal.rotation.x = THREE.MathUtils.lerp(rf.index.restCurl, 0.05, rPose);
    rf.index.distal.rotation.x = THREE.MathUtils.lerp(rf.index.restCurl * 0.8, 0.06, rPose);
    rf.middle.proximal.rotation.x = THREE.MathUtils.lerp(rf.middle.restCurl, 0.07, rPose);
    rf.middle.distal.rotation.x = THREE.MathUtils.lerp(rf.middle.restCurl * 0.85, 0.08, rPose);
    rf.ring.proximal.rotation.x = THREE.MathUtils.lerp(rf.ring.restCurl, 1.28, rPose);
    rf.ring.distal.rotation.x = THREE.MathUtils.lerp(rf.ring.restCurl, 1.38, rPose);
    rf.pinky.proximal.rotation.x = THREE.MathUtils.lerp(rf.pinky.restCurl, 1.36, rPose);
    rf.pinky.distal.rotation.x = THREE.MathUtils.lerp(rf.pinky.restCurl, 1.42, rPose);
    rf.thumb.proximal.rotation.x = THREE.MathUtils.lerp(0.35, 0.78, rPose);
  }

  public dispose() {
    for (const g of this.disposableGeometries) g.dispose();
    for (const m of this.disposableMaterials) m.dispose();
  }
}
