import * as THREE from 'three';

export const MAX_SPARKS = 32000;
export const FLOOR_Y = 0.012;
const GRAVITY = 9.4;

const FLAG_GROUND = 1;
const FLAG_MICRO = 2;
const FLAG_RIM = 4;

export interface PortalSpawnData {
  x: number;
  y: number;
  z: number;
  radius: number;
  openEase: number;
  direction: 1 | -1;
  rightX: number;
  rightY: number;
  rightZ: number;
  upX: number;
  upY: number;
  upZ: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
}

export interface PortalSparkTimers {
  rim: number;
  shed: number;
}

export interface SparkPhysicsConfig {
  gravityScale: number;
  bounceScale: number;
  turbulenceScale: number;
}

const SPARK_VERT = /* glsl */ `
attribute vec2 aCorner;
attribute vec3 iHead;
attribute vec3 iTail;
attribute vec4 iParams; // x: radius, y: alpha, z: temp, w: streakScale

uniform float uGlowPad;

varying vec2 vCapsuleUv;
varying float vAspect;
varying float vAlpha;
varying float vTemp;

void main() {
  vec4 vHead4 = modelViewMatrix * vec4(iHead, 1.0);
  vec4 vTail4 = modelViewMatrix * vec4(iTail, 1.0);

  vec3 vHead = vHead4.xyz;
  vec3 vTail = vTail4.xyz;
  vec3 seg = vHead - vTail;
  float distCam = max(0.35, -vHead.z);

  // Maintain crisp minimum subpixel width at distance while preserving fine hair-like threads up close
  float baseR = max(iParams.x, distCam * 0.00105);
  float quadHalfW = baseR * uGlowPad;

  vec2 seg2D = seg.xy;
  float len2D = length(seg2D);
  vec2 dir2D = len2D > 0.00025 ? seg2D / len2D : vec2(1.0, 0.0);
  vec2 perp2D = vec2(-dir2D.y, dir2D.x);

  // Along-segment coordinate in [0..1] expanded by quadHalfW caps on both ends
  float padLen = quadHalfW;
  float totalLen = len2D + padLen * 2.0;

  // Interpolate z smoothly between tail and head
  float alongT = clamp((aCorner.y * 0.5 + 0.5), 0.0, 1.0);
  vec3 anchor = mix(vTail, vHead, alongT);

  // Offset along segment (push tail backward by padLen, head forward by padLen)
  float endPush = (aCorner.y) * padLen;
  vec3 viewPos = anchor;
  viewPos.xy += dir2D * endPush + perp2D * (aCorner.x * quadHalfW);

  // Normalized coordinates inside capsule: x in [-1, 1], y mapped so segment sits inside
  vCapsuleUv = vec2(aCorner.x * uGlowPad, aCorner.y);
  vAspect = len2D / max(0.0001, baseR);
  vAlpha = iParams.y;
  vTemp = iParams.z;

  gl_Position = projectionMatrix * vec4(viewPos, 1.0);
}
`;

const SPARK_FRAG = /* glsl */ `
uniform float uGlow;
uniform float uIsSoftwareGl;

varying vec2 vCapsuleUv;
varying float vAspect;
varying float vAlpha;
varying float vTemp;

void main() {
  if (vAlpha <= 0.004 || vTemp <= 0.02) discard;

  // Compute tapered distance from hot head (y=+1) to cool tail (y=-1)
  float t = clamp(vCapsuleUv.y * 0.5 + 0.5, 0.0, 1.0);
  float xScaled = vCapsuleUv.x;

  // Taper width: narrow razor tail (0.28) to full width at head (0.85)
  float taper = mix(0.28, 0.92, pow(t, 0.65));
  float dx = xScaled / taper;

  // Longitudinal fade along capsule caps
  float endCap = smoothstep(1.0, 0.72, abs(vCapsuleUv.y));
  float tailFade = mix(0.18, 1.0, pow(t, 0.85));

  float distSq = dx * dx + max(0.0, abs(vCapsuleUv.y) - 0.82) * 14.0;

  // Core incandescent filament + smooth exponential/inverse-square optical glow (no hard ovals)
  float core = exp(-distSq * 6.5);
  float midHalo = exp(-distSq * 1.65);
  float softHalo = exp(-distSq * 0.52);

  float glowAmt = clamp(uGlow, 0.0, 12.0);
  float haloWeight = (0.24 + 0.28 * glowAmt) * (uIsSoftwareGl > 0.5 ? 0.85 : 1.0);
  float outerWeight = (0.06 + 0.14 * min(glowAmt, 5.0));

  float energy = (core * (1.25 + 0.35 * min(glowAmt, 3.0)) + midHalo * haloWeight + softHalo * outerWeight) * endCap * tailFade;
  float finalAlpha = energy * vAlpha;
  if (finalAlpha <= 0.003) discard;

  // Realistic blackbody incandescent metal palette (white-gold core -> amber -> deep cherry ember)
  float coolT = clamp(vTemp * mix(0.62, 1.08, t), 0.0, 1.0);
  vec3 cherry = vec3(0.76, 0.12, 0.015);
  vec3 molten = vec3(1.0, 0.44, 0.06);
  vec3 gold = vec3(1.0, 0.82, 0.38);
  vec3 whiteHot = vec3(1.0, 0.97, 0.88);

  vec3 emberCol = mix(cherry, molten, smoothstep(0.05, 0.48, coolT));
  emberCol = mix(emberCol, gold, smoothstep(0.42, 0.82, coolT));
  emberCol = mix(emberCol, whiteHot, smoothstep(0.74, 1.0, coolT) * clamp(core * 1.1, 0.0, 1.0));

  // Push HDR core intensity cleanly above bloom threshold without washing outer halo
  float hdrBoost = 1.0 + core * (0.95 + 0.45 * min(glowAmt, 4.0));
  gl_FragColor = vec4(emberCol * finalAlpha * hdrBoost, finalAlpha);
}
`;

export class SparkPhysicsSystem {
  public readonly mesh: THREE.Mesh;
  public activeCount = 0;

  private readonly px = new Float32Array(MAX_SPARKS);
  private readonly py = new Float32Array(MAX_SPARKS);
  private readonly pz = new Float32Array(MAX_SPARKS);
  private readonly vx = new Float32Array(MAX_SPARKS);
  private readonly vy = new Float32Array(MAX_SPARKS);
  private readonly vz = new Float32Array(MAX_SPARKS);
  private readonly life = new Float32Array(MAX_SPARKS);
  private readonly maxLife = new Float32Array(MAX_SPARKS);
  private readonly size = new Float32Array(MAX_SPARKS);
  private readonly heat = new Float32Array(MAX_SPARKS);
  private readonly phase = new Float32Array(MAX_SPARKS);
  private readonly flickerSpeed = new Float32Array(MAX_SPARKS);
  private readonly flags = new Uint8Array(MAX_SPARKS);

  private readonly iHead = new Float32Array(MAX_SPARKS * 3);
  private readonly iTail = new Float32Array(MAX_SPARKS * 3);
  private readonly iParams = new Float32Array(MAX_SPARKS * 4);

  private readonly headAttr: THREE.InstancedBufferAttribute;
  private readonly tailAttr: THREE.InstancedBufferAttribute;
  private readonly paramsAttr: THREE.InstancedBufferAttribute;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  private groundSparkImpactEnergy = 0;

  constructor(isSoftwareGl: boolean) {
    const geom = new THREE.InstancedBufferGeometry();

    // Quad vertices: x in [-1, 1], y in [-1, 1]
    const corners = new Float32Array([
      -1, -1,
      1, -1,
      1, 1,
      -1, 1,
    ]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
    geom.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
    // Three.js requires a 'position' attribute on some frustum/shader checks even if unused
    geom.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([
          0, 0, 0,
          0, 0, 0,
          0, 0, 0,
          0, 0, 0,
        ]),
        3,
      ),
    );
    geom.setIndex(new THREE.BufferAttribute(indices, 1));

    this.headAttr = new THREE.InstancedBufferAttribute(this.iHead, 3);
    this.headAttr.setUsage(THREE.DynamicDrawUsage);
    this.tailAttr = new THREE.InstancedBufferAttribute(this.iTail, 3);
    this.tailAttr.setUsage(THREE.DynamicDrawUsage);
    this.paramsAttr = new THREE.InstancedBufferAttribute(this.iParams, 4);
    this.paramsAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute('iHead', this.headAttr);
    geom.setAttribute('iTail', this.tailAttr);
    geom.setAttribute('iParams', this.paramsAttr);
    geom.instanceCount = 0;

    this.geometry = geom;

    this.material = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      uniforms: {
        uGlow: { value: 1.0 },
        uGlowPad: { value: 2.6 },
        uIsSoftwareGl: { value: isSoftwareGl ? 1.0 : 0.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  public spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    size: number,
    heat: number,
    flickerSpeed: number,
    flags: number,
  ) {
    let idx = this.activeCount;
    if (idx >= MAX_SPARKS) {
      // Overwrite a random existing slot so casting & rim stay fresh even at 32k cap
      idx = Math.floor(Math.random() * MAX_SPARKS);
    } else {
      this.activeCount++;
    }

    this.px[idx] = x;
    this.py[idx] = y;
    this.pz[idx] = z;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.vz[idx] = vz;
    this.life[idx] = maxLife;
    this.maxLife[idx] = maxLife;
    this.size[idx] = size;
    this.heat[idx] = heat;
    this.phase[idx] = Math.random() * Math.PI * 2;
    this.flickerSpeed[idx] = flickerSpeed;
    this.flags[idx] = flags;
  }

  public emitCursorSparks(
    worldPos: THREE.Vector3,
    velWorld: THREE.Vector3,
    camForward: THREE.Vector3,
    count: number,
  ) {
    const speed = velWorld.length();
    const hasMotion = speed > 0.2;
    const invSpeed = hasMotion ? 1 / speed : 0;
    const dirX = velWorld.x * invSpeed;
    const dirY = velWorld.y * invSpeed;
    const dirZ = velWorld.z * invSpeed;

    for (let i = 0; i < count; i++) {
      const isMicro = Math.random() < 0.48;
      const life = isMicro ? 0.55 + Math.random() * 0.95 : 0.36 + Math.random() * 0.68;

      let svx: number;
      let svy: number;
      let svz: number;

      if (hasMotion) {
        // Cone whipping backward along cursor motion in full 3D
        const spread = 0.8 + Math.random() * 1.45;
        const speedBoost = 0.75 + Math.random() * 1.9 + Math.min(2.6, speed * 0.16);
        const rx = (Math.random() - 0.5) * 2;
        const ry = (Math.random() - 0.5) * 2;
        const rz = (Math.random() - 0.5) * 2;
        svx = velWorld.x * 0.16 - dirX * speedBoost + rx * spread;
        svy = velWorld.y * 0.16 - dirY * speedBoost + ry * spread + 0.25;
        svz = velWorld.z * 0.16 - dirZ * speedBoost + rz * spread + camForward.z * (Math.random() - 0.5) * 1.6;
      } else {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const spd = 0.5 + Math.random() * 1.6;
        svx = Math.sin(phi) * Math.cos(theta) * spd;
        svy = Math.sin(phi) * Math.sin(theta) * spd + 0.4;
        svz = Math.cos(phi) * spd;
      }

      const sy = Math.max(FLOOR_Y, worldPos.y + (Math.random() - 0.5) * 0.03);
      this.spawn(
        worldPos.x + (Math.random() - 0.5) * 0.03,
        sy,
        worldPos.z + (Math.random() - 0.5) * 0.04,
        svx,
        svy,
        svz,
        life,
        isMicro ? 0.0042 + Math.random() * 0.0046 : 0.007 + Math.random() * 0.0075,
        isMicro ? 0.58 + Math.random() * 0.38 : 0.84 + Math.random() * 0.16,
        24 + Math.random() * 44,
        (sy <= FLOOR_Y + 0.005 ? FLAG_GROUND : 0) | (isMicro ? FLAG_MICRO : 0),
      );
    }
  }

  public emitPortalBurst(
    portal: PortalSpawnData,
    count = 320,
    groundHeightFn?: (x: number, z: number) => number,
  ) {
    const edgeR = Math.max(0.08, portal.radius * portal.openEase * 0.965);
    const angleStep = (Math.PI * 2) / Math.max(1, count);
    for (let i = 0; i < count; i++) {
      const a = (i + Math.random() * 0.96) * angleStep;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const wx = portal.x + (portal.rightX * ca + portal.upX * sa) * edgeR;
      const wy = portal.y + (portal.rightY * ca + portal.upY * sa) * edgeR;
      const wz = portal.z + (portal.rightZ * ca + portal.upZ * sa) * edgeR;
      const localFloor = groundHeightFn ? groundHeightFn(wx, wz) + 0.012 : FLOOR_Y;

      const tx = (-portal.rightX * sa + portal.upX * ca) * portal.direction;
      const ty = (-portal.rightY * sa + portal.upY * ca) * portal.direction;
      const tz = (-portal.rightZ * sa + portal.upZ * ca) * portal.direction;
      const burst = 1.4 + Math.random() * 3.1;
      const zSpread = (Math.random() - 0.5) * 3.2;

      const isMicro = Math.random() < 0.52;
      this.spawn(
        wx,
        Math.max(localFloor + 0.012, wy),
        wz,
        tx * burst + (Math.random() - 0.5) * 2.1 + portal.fwdX * zSpread,
        ty * burst + 0.8 + Math.random() * 1.9 + portal.fwdY * zSpread,
        tz * burst + (Math.random() - 0.5) * 2.1 + portal.fwdZ * zSpread,
        0.75 + Math.random() * 1.35,
        isMicro ? 0.0044 + Math.random() * 0.0042 : 0.0072 + Math.random() * 0.007,
        0.72 + Math.random() * 0.28,
        20 + Math.random() * 38,
        (wy <= localFloor + 0.02 ? FLAG_GROUND : 0) | (isMicro ? FLAG_MICRO : 0),
      );
    }
  }

  public emitFizzleBurst(worldPos: THREE.Vector3) {
    for (let i = 0; i < 95; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 1.0 + Math.random() * 2.6;
      const sy = Math.max(FLOOR_Y, worldPos.y + Math.sin(phi) * Math.sin(theta) * 0.14);
      this.spawn(
        worldPos.x + Math.sin(phi) * Math.cos(theta) * 0.14,
        sy,
        worldPos.z + Math.cos(phi) * 0.14,
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.sin(phi) * Math.sin(theta) * spd + 0.5,
        Math.cos(phi) * spd,
        0.48 + Math.random() * 0.55,
        0.0058 + Math.random() * 0.006,
        0.65 + Math.random() * 0.25,
        24 + Math.random() * 24,
        sy <= FLOOR_Y ? FLAG_GROUND : 0,
      );
    }
  }

  public emitPortalSparks(
    portal: PortalSpawnData,
    timers: PortalSparkTimers,
    dt: number,
    circleDensity: number,
    flyingSparks: number,
    timeSec: number,
    portalCountScale = 1,
    groundHeightFn?: (x: number, z: number) => number,
  ) {
    const edgeR = portal.radius * portal.openEase * 0.965;
    if (edgeR < 0.04) return;

    // 1) Dense razor-sharp sparks hugging the 3D circular edge - GUARANTEED 360 DEGREES
    const rimMul = Math.max(0, circleDensity);
    const spinBoost = 1 + (1 - portal.openEase) * 0.9;
    const rimSizeBoost = rimMul > 3 ? 1 + Math.min(1.4, Math.log10(rimMul / 2) * 0.45) : 1;

    timers.rim += dt * 11500 * rimMul * portalCountScale;
    const rimRaw = Math.floor(timers.rim);
    timers.rim -= rimRaw;
    const rimCount = Math.min(rimRaw, 1100);
    const rimAngleStep = (Math.PI * 2) / Math.max(1, rimCount);

    for (let i = 0; i < rimCount; i++) {
      // Stratified jittered sampling guarantees even, continuous coverage around the full circle
      const angle = (i + Math.random() * 0.96) * rimAngleStep;
      const gust =
        0.84 +
        0.28 *
          Math.sin(angle * 3 + timeSec * 3.1) *
          Math.cos(angle * 5 - timeSec * 2.3);
      const rSpawn = edgeR * (0.98 + Math.random() * 0.025);
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);

      const rx = portal.rightX * ca + portal.upX * sa;
      const ry = portal.rightY * ca + portal.upY * sa;
      const rz = portal.rightZ * ca + portal.upZ * sa;

      const wx = portal.x + rx * rSpawn;
      const wy = portal.y + ry * rSpawn;
      const wz = portal.z + rz * rSpawn;

      const localFloor = groundHeightFn ? groundHeightFn(wx, wz) + 0.012 : FLOOR_Y;
      const isGroundContact = wy <= localFloor + 0.05;

      // Always maintain the complete circular rim: if dipping into terrain, clamp slightly above floor
      const rimY = Math.max(localFloor + 0.014, wy);

      const tx = (-portal.rightX * sa + portal.upX * ca) * portal.direction;
      const ty = (-portal.rightY * sa + portal.upY * ca) * portal.direction;
      const tz = (-portal.rightZ * sa + portal.upZ * ca) * portal.direction;

      const tanSpeed = edgeR * (1.2 + Math.random() * 1.0) * spinBoost;
      const pinch = tanSpeed * 0.075;
      const fwdSpread = (Math.random() - 0.5) * 0.38;

      // Velocity: if on ground, direct tangent along surface with slight upward grind
      const vy = isGroundContact
        ? Math.max(0.04, Math.abs(ty * tanSpeed) * 0.28)
        : ty * tanSpeed - ry * pinch + portal.fwdY * fwdSpread;

      this.spawn(
        wx + portal.fwdX * (Math.random() - 0.5) * 0.025,
        rimY,
        wz + portal.fwdZ * (Math.random() - 0.5) * 0.025,
        tx * tanSpeed - rx * pinch + portal.fwdX * fwdSpread,
        vy,
        tz * tanSpeed - rz * pinch + portal.fwdZ * fwdSpread,
        0.085 + Math.random() * 0.075,
        (0.0042 + Math.random() * 0.005) * rimSizeBoost,
        Math.min(1, 0.82 + Math.random() * 0.18 + (rimSizeBoost - 1) * 0.12),
        26 + Math.random() * 42,
        isGroundContact ? FLAG_RIM | FLAG_GROUND : FLAG_RIM,
      );

      // When the ring grinds into the floor, spawn extra friction sparks skittering along the ground
      if (isGroundContact && Math.random() < 0.28) {
        const slideSign = portal.direction * (Math.random() < 0.8 ? 1 : -1);
        const slideSpeed = (1.6 + Math.random() * 3.0) * gust;
        const zScatter = (Math.random() - 0.5) * 2.2;
        this.spawn(
          wx + portal.fwdX * (Math.random() - 0.5) * 0.06,
          localFloor + 0.015,
          wz + portal.fwdZ * (Math.random() - 0.5) * 0.06,
          portal.rightX * slideSign * slideSpeed + portal.fwdX * zScatter,
          0.02 + Math.random() * 0.35,
          portal.rightZ * slideSign * slideSpeed + portal.fwdZ * zScatter,
          0.12 + Math.random() * 0.18,
          (0.004 + Math.random() * 0.0045) * rimSizeBoost,
          Math.min(1, 0.85 + Math.random() * 0.15),
          28 + Math.random() * 36,
          FLAG_GROUND,
        );
      }
    }

    // 2) Many tiny 3D physics sparks shedding off the portal perimeter in all 3 dimensions
    const flyMul = Math.max(0, flyingSparks);
    const openFactor = 0.9 + (1 - portal.openEase) * 1.2;
    const flySizeBoost = flyMul > 3 ? 1 + Math.min(1.35, Math.log10(flyMul / 2) * 0.4) : 1;

    timers.shed += dt * 1180 * openFactor * flyMul * portalCountScale;
    const shedRaw = Math.floor(timers.shed);
    timers.shed -= shedRaw;
    const shedCount = Math.min(shedRaw, 750);
    const shedAngleStep = (Math.PI * 2) / Math.max(1, shedCount);

    for (let i = 0; i < shedCount; i++) {
      const angle = (i + Math.random() * 0.96) * shedAngleStep;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const rx = portal.rightX * ca + portal.upX * sa;
      const ry = portal.rightY * ca + portal.upY * sa;
      const rz = portal.rightZ * ca + portal.upZ * sa;

      const wx = portal.x + rx * edgeR;
      const wy = portal.y + ry * edgeR;
      const wz = portal.z + rz * edgeR;
      const localFloor = groundHeightFn ? groundHeightFn(wx, wz) + 0.012 : FLOOR_Y;
      const isMicro = Math.random() < 0.62;

      if (wy <= localFloor + 0.04) {
        // Sparks shedding off the bottom contact arc bounce and spray vigorously along the ground
        const side = Math.random() < 0.5 ? -1 : 1;
        const outSpeed = (1.8 + Math.random() * 3.8) * side;
        const zSpray = (Math.random() - 0.5) * 4.2;
        const bounceUp = Math.random() < 0.45 ? 0.6 + Math.random() * 1.6 : 0.04;

        this.spawn(
          wx + portal.fwdX * (Math.random() - 0.5) * 0.1,
          localFloor + 0.016,
          wz + portal.fwdZ * (Math.random() - 0.5) * 0.1,
          portal.rightX * outSpeed + portal.fwdX * zSpray,
          bounceUp,
          portal.rightZ * outSpeed + portal.fwdZ * zSpray,
          0.7 + Math.random() * 1.2,
          (isMicro ? 0.0028 + Math.random() * 0.0034 : 0.0054 + Math.random() * 0.006) * flySizeBoost,
          0.75 + Math.random() * 0.25,
          22 + Math.random() * 40,
          (bounceUp < 0.1 ? FLAG_GROUND : 0) | (isMicro ? FLAG_MICRO : 0),
        );
        continue;
      }

      const tx = (-portal.rightX * sa + portal.upX * ca) * portal.direction;
      const ty = (-portal.rightY * sa + portal.upY * ca) * portal.direction;
      const tz = (-portal.rightZ * sa + portal.upZ * ca) * portal.direction;

      const tanSpeed = isMicro ? 1.5 + Math.random() * 2.4 : 2.1 + Math.random() * 3.0;
      const radSpeed = 0.15 + Math.random() * 1.15;
      const zCone = (Math.random() - 0.5) * (isMicro ? 4.0 : 3.4);

      this.spawn(
        wx + portal.fwdX * (Math.random() - 0.5) * 0.1,
        wy,
        wz + portal.fwdZ * (Math.random() - 0.5) * 0.1,
        tx * tanSpeed + rx * radSpeed + portal.fwdX * zCone,
        ty * tanSpeed + ry * radSpeed + 0.18 + portal.fwdY * zCone,
        tz * tanSpeed + rz * radSpeed + portal.fwdZ * zCone,
        isMicro ? 1.1 + Math.random() * 1.65 : 0.85 + Math.random() * 1.3,
        (isMicro ? 0.0028 + Math.random() * 0.0034 : 0.0052 + Math.random() * 0.0058) * flySizeBoost,
        isMicro ? 0.56 + Math.random() * 0.38 : 0.78 + Math.random() * 0.22,
        20 + Math.random() * 42,
        isMicro ? FLAG_MICRO : 0,
      );
    }
  }

  public stepAndUpload(
    dt: number,
    timeSec: number,
    sparkGlow: number,
    physics?: SparkPhysicsConfig,
    groundHeightFn?: (x: number, z: number) => number,
  ): number {
    this.material.uniforms.uGlow.value = sparkGlow;
    this.material.uniforms.uGlowPad.value = 2.65 + Math.min(2.2, sparkGlow * 0.42);

    const gravScale = Math.max(0.1, physics?.gravityScale ?? 1);
    const bounceScale = Math.max(0, physics?.bounceScale ?? 1);
    const turbScale = Math.max(0, physics?.turbulenceScale ?? 1);

    const groundFriction = Math.pow(0.15, dt);
    const rimAirDrag = Math.pow(0.92, dt);
    const microAirDrag = Math.pow(0.56, dt);
    const normalAirDrag = Math.pow(0.80, dt);

    let impactEnergy = 0;

    // Step physics in tight flat loops (swap-with-last removal for O(1) death)
    let i = 0;
    while (i < this.activeCount) {
      const nextLife = this.life[i] - dt;
      if (nextLife <= 0) {
        const last = this.activeCount - 1;
        if (i !== last) {
          this.px[i] = this.px[last];
          this.py[i] = this.py[last];
          this.pz[i] = this.pz[last];
          this.vx[i] = this.vx[last];
          this.vy[i] = this.vy[last];
          this.vz[i] = this.vz[last];
          this.life[i] = this.life[last];
          this.maxLife[i] = this.maxLife[last];
          this.size[i] = this.size[last];
          this.heat[i] = this.heat[last];
          this.phase[i] = this.phase[last];
          this.flickerSpeed[i] = this.flickerSpeed[last];
          this.flags[i] = this.flags[last];
        }
        this.activeCount--;
        continue;
      }
      this.life[i] = nextLife;
      this.phase[i] += this.flickerSpeed[i] * dt;

      const f = this.flags[i];
      const onGround = (f & FLAG_GROUND) !== 0;
      const isMicro = (f & FLAG_MICRO) !== 0;
      const isRim = (f & FLAG_RIM) !== 0;

      if (!onGround) {
        const grav = (isRim ? GRAVITY * 0.22 : isMicro ? GRAVITY * 0.78 : GRAVITY) * gravScale;
        let cvx = this.vx[i];
        let cvy = this.vy[i] - grav * dt;
        let cvz = this.vz[i];

        const x = this.px[i];
        const y = this.py[i];
        const z = this.pz[i];

        if (!isRim) {
          // 3D swirling warm-air eddies + thermal updraft on lightweight micro-embers
          const swirlAmp = (isMicro ? 4.2 : 2.0) * turbScale;
          const swirlX = Math.sin(y * 1.45 + timeSec * 2.2 + z * 1.15) * swirlAmp;
          const swirlZ = Math.cos(x * 1.35 - timeSec * 1.85 + y * 1.2) * swirlAmp;
          const thermal =
            (isMicro ? 1.45 * (0.45 + 0.55 * Math.sin(this.phase[i] * 0.35)) : 0) * turbScale;
          cvx += (swirlX + (Math.random() - 0.5) * 1.9 * turbScale) * dt;
          cvy += thermal * dt;
          cvz += (swirlZ + (Math.random() - 0.5) * 1.9 * turbScale) * dt;
        } else {
          cvx += (Math.random() - 0.5) * 0.9 * turbScale * dt;
          cvz += (Math.random() - 0.5) * 0.9 * turbScale * dt;
        }

        const drag = isRim ? rimAirDrag : isMicro ? microAirDrag : normalAirDrag;
        cvx *= drag;
        cvz *= drag;

        let nx = x + cvx * dt;
        let ny = y + cvy * dt;
        let nz = z + cvz * dt;

        // 3D Stone / terrain floor collision
        const floorY = groundHeightFn ? groundHeightFn(nx, nz) + 0.012 : FLOOR_Y;
        if (ny <= floorY) {
          ny = floorY;
          const impactSpeed = Math.abs(cvy);
          if (impactSpeed > 0.72 && bounceScale > 0.04) {
            impactEnergy += impactSpeed * 0.008;
            // Spatter secondary micro-embers on brisk stone strikes
            if (
              !isMicro &&
              !isRim &&
              impactSpeed > 1.85 &&
              Math.random() < Math.min(0.85, 0.38 * bounceScale) &&
              this.activeCount < MAX_SPARKS - 4
            ) {
              const spCount = 1 + (Math.random() < 0.5 ? 1 : 0);
              for (let k = 0; k < spCount; k++) {
                const ang = Math.random() * Math.PI * 2;
                const spd = (0.8 + Math.random() * 1.85) * Math.min(1.8, bounceScale);
                this.spawn(
                  nx,
                  floorY,
                  nz,
                  cvx * 0.38 + Math.cos(ang) * spd,
                  (0.32 + Math.random() * 0.85) * Math.min(1.8, bounceScale),
                  cvz * 0.38 + Math.sin(ang) * spd,
                  0.42 + Math.random() * 0.58,
                  0.0038 + Math.random() * 0.0036,
                  Math.min(1, this.heat[i] + 0.16),
                  28 + Math.random() * 34,
                  FLAG_MICRO,
                );
              }
            }
            cvy = impactSpeed * (0.2 + Math.random() * 0.26) * bounceScale;
            cvx += (Math.random() - 0.5) * 1.35 * Math.min(1.8, bounceScale);
            cvz += (Math.random() - 0.5) * 1.35 * Math.min(1.8, bounceScale);
          } else {
            cvy = 0;
            this.flags[i] = f | FLAG_GROUND;
          }
        }

        this.px[i] = nx;
        this.py[i] = ny;
        this.pz[i] = nz;
        this.vx[i] = cvx;
        this.vy[i] = cvy;
        this.vz[i] = cvz;
      } else {
        // Slide flat across terrain / stone floor with realistic friction
        const slideFloor = groundHeightFn ? groundHeightFn(this.px[i], this.pz[i]) + 0.012 : FLOOR_Y;
        this.py[i] = slideFloor;
        this.vy[i] = 0;
        const gvx = this.vx[i] * groundFriction;
        const gvz = this.vz[i] * groundFriction;
        this.vx[i] = gvx;
        this.vz[i] = gvz;
        this.px[i] += gvx * dt;
        this.pz[i] += gvz * dt;
      }

      i++;
    }

    this.groundSparkImpactEnergy = this.groundSparkImpactEnergy * 0.85 + impactEnergy * 0.15;

    // Upload active instances to GPU buffers
    const count = this.activeCount;
    for (let k = 0; k < count; k++) {
      const f = this.flags[k];
      const onGround = (f & FLAG_GROUND) !== 0;
      const isRim = (f & FLAG_RIM) !== 0;
      const streakDt = isRim ? 0.042 : onGround ? 0.025 : 0.022;

      const x = this.px[k];
      const y = this.py[k];
      const z = this.pz[k];

      const k3 = k * 3;
      this.iHead[k3] = x;
      this.iHead[k3 + 1] = y;
      this.iHead[k3 + 2] = z;

      const gFloor = groundHeightFn ? groundHeightFn(x, z) : FLOOR_Y;
      let tailY = onGround ? gFloor : y - this.vy[k] * streakDt;
      if (tailY < gFloor && !isRim) {
        tailY = gFloor;
      }
      this.iTail[k3] = x - this.vx[k] * streakDt;
      this.iTail[k3 + 1] = tailY;
      this.iTail[k3 + 2] = z - this.vz[k] * streakDt;


      const lifeRatio = Math.max(0, this.life[k] / this.maxLife[k]);
      const ph = this.phase[k];
      const crackle = 0.68 + 0.32 * Math.sin(ph) * Math.cos(ph * 0.43);
      const alpha = Math.min(1, Math.pow(lifeRatio, 0.72) * 1.15) * crackle;
      const coolTemp = Math.max(0.05, this.heat[k] * (0.24 + 0.76 * lifeRatio) * (0.86 + 0.14 * crackle));

      const k4 = k * 4;
      this.iParams[k4] = this.size[k];
      this.iParams[k4 + 1] = alpha;
      this.iParams[k4 + 2] = coolTemp;
      this.iParams[k4 + 3] = 1.0;
    }

    this.geometry.instanceCount = count;
    if (count > 0) {
      this.headAttr.clearUpdateRanges();
      this.headAttr.addUpdateRange(0, count * 3);
      this.headAttr.needsUpdate = true;

      this.tailAttr.clearUpdateRanges();
      this.tailAttr.addUpdateRange(0, count * 3);
      this.tailAttr.needsUpdate = true;

      this.paramsAttr.clearUpdateRanges();
      this.paramsAttr.addUpdateRange(0, count * 4);
      this.paramsAttr.needsUpdate = true;
    }

    return Math.min(1, this.groundSparkImpactEnergy);
  }

  public dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
