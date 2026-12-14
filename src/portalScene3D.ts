import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { type NatureScene } from './natureScenes';
import {
  analyzeCircle,
  analyzeLiveArc,
  evaluateSlashGesture,
  type CircleTolerance,
  type Point2D,
  type ProjectedPortalBounds,
} from './gestureRecognizer';
import {
  FLOOR_Y,
  SparkPhysicsSystem,
  type PortalSparkTimers,
  type PortalSpawnData,
} from './sparkPhysics';
import { FirstPersonHandsRig } from './firstPersonHands';
import {
  createCourtyardWorld,
  createNatureDestinationWorld,
  type PortalWorldHandle,
} from './portalWorld';
import { soundFx } from './soundFx';
import { INITIAL_MISSIONS, type Mission } from './missions';

export type InteractionMode = 'cast' | 'look';
export type DuplicatePortalBehavior = 'replace' | 'block';

export interface AppSettings {
  circleDensity: number;
  flyingSparks: number;
  sparkGlow: number;
  sparkGravityScale: number;
  sparkBounceScale: number;
  sparkTurbulenceScale: number;
  portalScale: number;
  castDistance: number;
  portalOpenSpeed: number;
  circleTolerance: CircleTolerance;
  duplicatePortalBehavior: DuplicatePortalBehavior;
  walkThroughEnabled: boolean;
  fov: number;
  walkSpeed: number;
  lookSensitivity: number;
  invertLookY: boolean;
  showHands: boolean;
  headBobScale: number;
  muted: boolean;
  masterVolume: number;
  bloomEnabled: boolean;
  bloomIntensity: number;
  renderScale: number;
  shadowsEnabled: boolean;
  showQuickSparkHud: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  circleDensity: 1,
  flyingSparks: 1,
  sparkGlow: 1,
  sparkGravityScale: 1,
  sparkBounceScale: 1,
  sparkTurbulenceScale: 1,
  portalScale: 1,
  castDistance: 2.55,
  portalOpenSpeed: 1,
  circleTolerance: 'balanced',
  duplicatePortalBehavior: 'replace',
  walkThroughEnabled: true,
  fov: 60,
  walkSpeed: 3.2,
  lookSensitivity: 1,
  invertLookY: false,
  showHands: true,
  headBobScale: 1,
  muted: false,
  masterVolume: 1,
  bloomEnabled: true,
  bloomIntensity: 1,
  renderScale: 1,
  shadowsEnabled: true,
  showQuickSparkHud: true,
};

export interface DestinationOption {
  id: string;
  label: string;
}

export interface PortalSceneCallbacks {
  onPortalCountChange: (count: number) => void;
  onOpenSceneIdsChange?: (sceneIds: string[]) => void;
  onFirstPortalOpened: () => void;
  onNotice: (message: string, durationMs?: number) => void;
  onEquippedChange: (equipped: boolean) => void;
  onDestinationChange: (index: number) => void;
  onDestinationsUpdate: (destinations: DestinationOption[]) => void;
  onMissionsUpdate?: (missions: Mission[]) => void;
}

interface Portal3D {
  id: number;
  position: THREE.Vector3;
  targetPosition: THREE.Vector3;
  radius: number;
  targetRadius: number;
  yaw: number;
  direction: 1 | -1;
  openProgress: number;
  targetOpenProgress: number;
  isDraft: boolean;
  isCollapsing: boolean;
  hasPlayedOpenSound: boolean;
  scene: NatureScene;
  sideAWorld: PortalWorldHandle;
  sideBWorld: PortalWorldHandle;
  renderTarget: THREE.WebGLRenderTarget;
  timers: PortalSparkTimers;
  mesh: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  right: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
}

const EYE_HEIGHT = 1.66;

const PORTAL_VERT = /* glsl */ `
uniform vec3 uPortalFwd;
uniform float uCameraSide;
uniform float uPushBack;

varying vec2 vUv;

void main() {
  vUv = uv;
  float rNorm = clamp(length(uv - 0.5) * 2.0, 0.0, 1.0);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);

  // Gently bow interior projection membrane away from camera when eye approaches plane < 0.24m
  // Outer circular rim (rNorm = 1.0) stays locked flush with the 3D ring sparks
  float bow = (1.0 - rNorm * rNorm) * uPushBack;
  worldPos.xyz -= uPortalFwd * (uCameraSide * bow);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const PORTAL_FRAG = /* glsl */ `
uniform sampler2D uPortalMap;
uniform vec2 uResolution;

varying vec2 vUv;

void main() {
  vec2 centered = vUv - 0.5;
  float rNorm = length(centered) * 2.0;

  vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  vec4 worldSample = texture2D(uPortalMap, clamp(screenUv, 0.001, 0.999));

  // Subtle dimensional tear edge darkening (no solid orange ring)
  float edgeDark = smoothstep(0.84, 1.0, rNorm);
  vec3 col = mix(worldSample.rgb, worldSample.rgb * vec3(0.55, 0.42, 0.34), edgeDark * 0.32);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function detectSoftwareWebGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (!dbg) return false;
    const rendererStr = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

export class PortalScene3DController {
  private readonly container: HTMLElement;
  private readonly callbacks: PortalSceneCallbacks;
  private scenes: NatureScene[];

  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean;
  private readonly maxAnisotropy: number;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer | null = null;
  private readonly bloomPass: UnrealBloomPass | null = null;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly resolutionVec = new THREE.Vector2(1, 1);

  private activeWorld: PortalWorldHandle;

  private readonly sparkSystem: SparkPhysicsSystem;
  private readonly handsRig: FirstPersonHandsRig;
  private readonly handSparkLight: THREE.PointLight;
  private readonly portalLight: THREE.PointLight;
  private readonly floorEmberLight: THREE.PointLight;

  private portals: Portal3D[] = [];
  private portalIdSeq = 1;
  private settings: AppSettings = { ...DEFAULT_APP_SETTINGS };
  private interactionMode: InteractionMode = 'cast';
  private altHeld = false;
  private inputPaused = false;
  private slingRingEquipped = false;
  private selectedDestinationIndex = 0;

  private missions: Mission[] = JSON.parse(JSON.stringify(INITIAL_MISSIONS));
  private loadedWorlds = new Set<PortalWorldHandle>();
  private visitedWorldScenes = new Set<string>();
  private continuousSprintTime = 0;
  private totalCrystalsCollected = 0;

  private updateMissionsProgress(type: Mission['type'], count: number) {
    let changed = false;
    for (const m of this.missions) {
      if (m.type === type && !m.completed) {
        if (type === 'speed_run') {
          m.currentCount = Math.min(m.targetCount, Math.floor(count));
        } else {
          m.currentCount = Math.min(m.targetCount, count);
        }
        if (m.currentCount >= m.targetCount) {
          m.completed = true;
          this.callbacks.onNotice(`Mission Completed: ${m.title}! (${m.rewardText})`, 3200);
          soundFx.playCrystalCollect();
        }
        changed = true;
      }
    }
    if (changed) {
      this.callbacks.onMissionsUpdate?.(this.missions);
    }
  }

  // First-person player state
  private readonly playerPos = new THREE.Vector3(0, EYE_HEIGHT, 2.85);
  private readonly prevPlayerPos = new THREE.Vector3(0, EYE_HEIGHT, 2.85);
  private readonly walkVel = new THREE.Vector2(0, 0);
  private readonly keysPressed = new Set<string>();
  private yaw = 0;
  private pitch = -0.05;
  private targetYaw = 0;
  private targetPitch = -0.05;
  private walkPhase = 0;
  private walkSpeedNorm = 0;

  // Look drag state
  private isLooking = false;
  private lookPointerId: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;

  // Casting state
  private isDrawing = false;
  private activePointerId: number | null = null;
  private drawPoints: Point2D[] = [];
  private lastPointer: Point2D | null = null;
  private lastCastWorld: THREE.Vector3 | null = null;
  private lastSampleTime = 0;
  private castNdcX = 0.14;
  private castNdcY = 0.05;
  private castVelNdcX = 0;
  private castVelNdcY = 0;
  private portalPullTimer = 0;
  private draftPortalId: number | null = null;

  // Pre-allocated scratch math objects (zero GC in animation loop)
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _plane = new THREE.Plane();
  private readonly _planeOrigin = new THREE.Vector3();
  private readonly _planeNormal = new THREE.Vector3();
  private readonly _camForward = new THREE.Vector3();
  private readonly _moveFwd = new THREE.Vector3();
  private readonly _moveRight = new THREE.Vector3();
  private readonly _hit = new THREE.Vector3();
  private readonly _rimHit = new THREE.Vector3();
  private readonly _projVec = new THREE.Vector3();
  private readonly _velVec = new THREE.Vector3();
  private readonly _fingerWorld = new THREE.Vector3();
  private readonly _ringWorld = new THREE.Vector3();
  private readonly _diffPrev = new THREE.Vector3();
  private readonly _diffCurr = new THREE.Vector3();
  private readonly _crossPt = new THREE.Vector3();
  private readonly _portalSpawn: PortalSpawnData = {
    x: 0,
    y: 0,
    z: 0,
    radius: 1,
    openEase: 0,
    direction: 1,
    rightX: 1,
    rightY: 0,
    rightZ: 0,
    upX: 0,
    upY: 1,
    upZ: 0,
    fwdX: 0,
    fwdY: 0,
    fwdZ: 1,
  };

  private rafId = 0;
  private afterDrawTimerId = 0;
  private disposed = false;
  private lastFrameTime = performance.now();
  private startTime = performance.now();
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    container: HTMLElement,
    initialScenes: NatureScene[],
    callbacks: PortalSceneCallbacks,
  ) {
    this.container = container;
    this.scenes = initialScenes;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    this.isSoftwareGl = probeGl ? detectSoftwareWebGL(probeGl) : false;

    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.resolutionVec.set(Math.floor(width * dpr), Math.floor(height * dpr));

    // First-person camera with close near plane (0.04m) so articulated foreground hands never clip
    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.04, 90);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.copy(this.playerPos);
    this.camera.rotation.set(this.pitch, this.yaw, 0);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmrem.dispose();

    // Build initial home stone courtyard
    this.activeWorld = createCourtyardWorld(
      this.envRT.texture,
      this.isSoftwareGl,
      this.maxAnisotropy,
    );
    this.loadedWorlds.add(this.activeWorld);

    this.handSparkLight = new THREE.PointLight(0xff8c2c, 0.25, 2.2, 2.0);
    this.handSparkLight.position.set(0.02, -0.06, -0.34);
    this.camera.add(this.handSparkLight);

    this.handsRig = new FirstPersonHandsRig(this.isSoftwareGl);
    this.camera.add(this.handsRig.group);

    this.portalLight = new THREE.PointLight(0xff8a24, 0, 14, 1.75);
    this.floorEmberLight = new THREE.PointLight(0xff6214, 0, 7.5, 2.0);
    this.sparkSystem = new SparkPhysicsSystem(this.isSoftwareGl);

    this.attachSharedActorsToActiveScene();

    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(width, height);
      this.composer.addPass(new RenderPass(this.activeWorld.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.58,
        0.42,
        0.82,
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    this.bindEvents();
    this.scheduleNextFrame();
  }

  private attachSharedActorsToActiveScene() {
    const s = this.activeWorld.scene;
    s.add(this.camera);
    s.add(this.sparkSystem.mesh);
    s.add(this.portalLight);
    s.add(this.floorEmberLight);
    for (const p of this.portals) {
      p.mesh.removeFromParent();
      if (this.isPortalInActiveWorld(p)) {
        s.add(p.mesh);
      }
    }
    if (this.composer && this.composer.passes[0] instanceof RenderPass) {
      (this.composer.passes[0] as RenderPass).scene = s;
    }
  }

  public setInteractionMode(mode: InteractionMode) {
    this.interactionMode = mode;
    this.renderer.domElement.style.cursor = mode === 'look' ? 'grab' : 'crosshair';
  }

  public resetCamera() {
    const groundY = this.activeWorld.getTerrainHeight
      ? this.activeWorld.getTerrainHeight(0, 2.85)
      : 0;
    this.playerPos.set(0, groundY + EYE_HEIGHT, 2.85);
    this.prevPlayerPos.copy(this.playerPos);
    this.walkVel.set(0, 0);
    this.targetYaw = 0;
    this.targetPitch = -0.05;

    // If standing in a nature world with no open portal attached to it, return cleanly to the courtyard
    const hasLocalPortal = this.portals.some((p) => this.isPortalInActiveWorld(p));
    if (!hasLocalPortal && this.activeWorld.kind === 'nature') {
      const old = this.activeWorld;
      const existingCourtyard = this.portals.find((p) => p.sideAWorld.kind === 'courtyard')?.sideAWorld
        || this.portals.find((p) => p.sideBWorld.kind === 'courtyard')?.sideBWorld;

      this.activeWorld = existingCourtyard ?? createCourtyardWorld(
        this.envRT.texture,
        this.isSoftwareGl,
        this.maxAnisotropy,
      );
      this.attachSharedActorsToActiveScene();
      if (!this.isWorldInUse(old)) {
        old.dispose();
      }
    }
  }

  public isSoftwareRendering(): boolean {
    return this.isSoftwareGl;
  }

  public setInputPaused(paused: boolean) {
    this.inputPaused = paused;
    if (paused) {
      this.keysPressed.clear();
      this.altHeld = false;
    }
  }

  public updateSettings(next: AppSettings) {
    const prev = this.settings;
    this.settings = next;

    if (next.fov !== prev.fov) {
      this.camera.fov = THREE.MathUtils.clamp(next.fov, 45, 95);
      this.camera.updateProjectionMatrix();
    }

    this.handsRig.group.visible = next.showHands;
    soundFx.setMuted(next.muted);
    soundFx.setVolume(next.masterVolume);

    if (!this.isSoftwareGl && next.shadowsEnabled !== prev.shadowsEnabled) {
      this.renderer.shadowMap.enabled = next.shadowsEnabled;
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.bloomPass) {
      this.bloomPass.enabled = next.bloomEnabled;
    }

    if (next.renderScale !== prev.renderScale) {
      this.resize();
    }
  }

  public prependScene(scene: NatureScene) {
    this.scenes.unshift(scene);
    this.selectedDestinationIndex = 0;
    this.callbacks.onDestinationsUpdate(this.getDestinationOptions());
    this.callbacks.onDestinationChange(0);
  }

  public getDestinationOptions(): DestinationOption[] {
    return this.scenes.slice(0, 4).map((s) => ({ id: s.id, label: s.label }));
  }

  public setSlingRingEquipped(equipped: boolean, withFeedback = true) {
    if (this.slingRingEquipped === equipped) return;
    this.slingRingEquipped = equipped;
    this.callbacks.onEquippedChange(equipped);
    if (withFeedback) {
      soundFx.playRingEquip(equipped);
    }
  }

  public toggleSlingRingEquipped() {
    this.setSlingRingEquipped(!this.slingRingEquipped, true);
  }

  public setSelectedDestination(index: number, withFeedback = true) {
    const clamped = Math.max(0, Math.min(3, index)) % Math.max(1, Math.min(4, this.scenes.length));
    this.selectedDestinationIndex = clamped;
    this.callbacks.onDestinationChange(clamped);
    const dest = this.scenes[clamped];
    if (withFeedback && dest) {
      soundFx.playSparkTick(0.45);
      this.callbacks.onNotice(`Destination ${clamped + 1}: ${dest.label}`, 1600);
    }
  }

  public clearAllPortals() {
    const ids = this.portals.map((p) => p.id);
    for (const id of ids) {
      this.closePortalById(id);
    }
    this.draftPortalId = null;
  }

  private createPortalRenderTarget(): THREE.WebGLRenderTarget {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    const baseDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const resScale = THREE.MathUtils.clamp(this.settings.renderScale, 0.5, 1);
    const rtScale = (this.isSoftwareGl ? 0.55 : baseDpr) * resScale;
    return new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * rtScale)),
      Math.max(1, Math.floor(height * rtScale)),
      {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
      },
    );
  }

  private isPortalInActiveWorld(portal: Portal3D): boolean {
    return portal.sideAWorld === this.activeWorld || portal.sideBWorld === this.activeWorld;
  }

  private getOtherWorld(portal: Portal3D): PortalWorldHandle {
    return portal.sideAWorld === this.activeWorld ? portal.sideBWorld : portal.sideAWorld;
  }

  private getSelectedScene(): NatureScene {
    const poolCount = Math.max(1, Math.min(4, this.scenes.length));
    return this.scenes[this.selectedDestinationIndex % poolCount];
  }

  private hasOpenPortalForScene(sceneId: string): boolean {
    return this.portals.some((p) => !p.isDraft && !p.isCollapsing && p.scene.id === sceneId);
  }

  private collapseOtherPortalsForScene(sceneId: string, keepPortalId?: number) {
    for (const p of this.portals) {
      if (p.id === keepPortalId || p.isDraft || p.isCollapsing) continue;
      if (p.scene.id !== sceneId) continue;

      if (this.isPortalInActiveWorld(p)) {
        const openEase = 1 - Math.pow(1 - p.openProgress, 3);
        this.fillPortalSpawnData(p, openEase);
        this.sparkSystem.emitPortalBurst(this._portalSpawn, 260, this.activeWorld.getTerrainHeight);
      }
      p.isCollapsing = true;
    }
  }

  private isWorldInUse(world: PortalWorldHandle): boolean {
    if (this.activeWorld === world) return true;
    return this.portals.some((p) => p.sideAWorld === world || p.sideBWorld === world);
  }

  private removeAndDisposePortalAt(idx: number) {
    const portal = this.portals[idx];
    this.disposePortalEntity(portal);
    this.portals.splice(idx, 1);
    if (this.draftPortalId === portal.id) {
      this.draftPortalId = null;
    }
    if (!this.isWorldInUse(portal.sideAWorld)) {
      portal.sideAWorld.dispose();
      this.loadedWorlds.delete(portal.sideAWorld);
    }
    if (portal.sideBWorld !== portal.sideAWorld && !this.isWorldInUse(portal.sideBWorld)) {
      portal.sideBWorld.dispose();
      this.loadedWorlds.delete(portal.sideBWorld);
    }
  }

  private updatePortalBasis(portal: Portal3D) {
    const openEase = 1 - Math.pow(1 - portal.openProgress, 3);
    const scaleR = Math.max(0.01, portal.radius * openEase * 0.965);
    portal.mesh.position.copy(portal.position);
    portal.mesh.rotation.set(0, portal.yaw, 0);
    portal.mesh.scale.set(scaleR, scaleR, 1);

    portal.right.set(Math.cos(portal.yaw), 0, -Math.sin(portal.yaw)).normalize();
    portal.up.set(0, 1, 0);
    portal.fwd.set(Math.sin(portal.yaw), 0, Math.cos(portal.yaw)).normalize();

    // Compute signed camera side & near-clip bow offset so walking through never clips
    this._diffCurr.copy(this.camera.position).sub(portal.position);
    const signedDist = this._diffCurr.dot(portal.fwd);
    const camSide = signedDist >= 0 ? 1 : -1;
    const latDist = Math.abs(this._diffCurr.dot(portal.right));
    const pushFactor =
      latDist < scaleR * 1.15 ? Math.max(0, 1 - Math.abs(signedDist) / 0.28) : 0;

    const u = portal.mesh.material.uniforms;
    u.uPortalFwd.value.copy(portal.fwd);
    u.uCameraSide.value = camSide;
    u.uPushBack.value = pushFactor * 0.16;
    u.uResolution.value.copy(this.resolutionVec);
  }

  private createPortal3D(
    worldCenter: THREE.Vector3,
    radius: number,
    direction: 1 | -1,
    yaw: number,
    isDraft: boolean,
    initialProgress: number,
    targetProgress: number,
    scene: NatureScene,
  ): Portal3D {
    // Build seamless 3D destination world for this portal
    const sideAWorld = this.activeWorld;
    const sideBWorld = createNatureDestinationWorld(
      scene,
      this.envRT.texture,
      this.isSoftwareGl,
      this.maxAnisotropy,
    );
    this.loadedWorlds.add(sideBWorld);
    const renderTarget = this.createPortalRenderTarget();

    const geometry = new THREE.CircleGeometry(1, 96);
    const material = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VERT,
      fragmentShader: PORTAL_FRAG,
      uniforms: {
        uPortalMap: { value: renderTarget.texture },
        uResolution: { value: this.resolutionVec.clone() },
        uPortalFwd: { value: new THREE.Vector3(0, 0, 1) },
        uCameraSide: { value: 1.0 },
        uPushBack: { value: 0.0 },
      },
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 5;
    this.activeWorld.scene.add(mesh);

    const portal: Portal3D = {
      id: this.portalIdSeq++,
      position: worldCenter.clone(),
      targetPosition: worldCenter.clone(),
      radius,
      targetRadius: radius,
      yaw,
      direction,
      openProgress: initialProgress,
      targetOpenProgress: targetProgress,
      isDraft,
      isCollapsing: false,
      hasPlayedOpenSound: !isDraft,
      scene,
      sideAWorld,
      sideBWorld,
      renderTarget,
      timers: { rim: 0, shed: 0 },
      mesh,
      right: new THREE.Vector3(1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      fwd: new THREE.Vector3(0, 0, 1),
    };

    this.updatePortalBasis(portal);
    return portal;
  }

  private disposePortalEntity(portal: Portal3D) {
    portal.mesh.removeFromParent();
    portal.mesh.geometry.dispose();
    portal.mesh.material.dispose();
    portal.renderTarget.dispose();
  }

  private closePortalById(portalId: number): boolean {
    const idx = this.portals.findIndex((p) => p.id === portalId);
    if (idx === -1) return false;
    const portal = this.portals[idx];

    if (this.isPortalInActiveWorld(portal)) {
      const openEase = 1 - Math.pow(1 - portal.openProgress, 3);
      this.fillPortalSpawnData(portal, openEase);
      this.sparkSystem.emitPortalBurst(this._portalSpawn, 340, this.activeWorld.getTerrainHeight);
    }

    this.removeAndDisposePortalAt(idx);
    this.syncCommittedPortalCount();
    soundFx.playPortalClose();
    return true;
  }

  private swapWorldsAcrossPortal(portal: Portal3D) {
    this.activeWorld = this.getOtherWorld(portal);
    this.attachSharedActorsToActiveScene();
  }

  private checkPortalTraversal(portal: Portal3D): boolean {
    if (
      !this.settings.walkThroughEnabled ||
      portal.isDraft ||
      portal.isCollapsing ||
      !this.isPortalInActiveWorld(portal)
    ) {
      return false;
    }
    const openEase = 1 - Math.pow(1 - portal.openProgress, 3);
    if (openEase < 0.65) return false;

    const edgeR = portal.radius * openEase * 0.965;
    this._diffPrev.copy(this.prevPlayerPos).sub(portal.position);
    this._diffCurr.copy(this.playerPos).sub(portal.position);

    const prevSigned = this._diffPrev.dot(portal.fwd);
    const currSigned = this._diffCurr.dot(portal.fwd);

    if ((prevSigned > 0 && currSigned <= 0) || (prevSigned < 0 && currSigned >= 0)) {
      const denom = Math.abs(prevSigned) + Math.abs(currSigned);
      const t = denom > 1e-5 ? Math.abs(prevSigned) / denom : 0.5;
      this._crossPt.lerpVectors(this.prevPlayerPos, this.playerPos, t);

      const latX = Math.abs(
        this._crossPt.clone().sub(portal.position).dot(portal.right),
      );
      const inVertRange =
        portal.position.y - edgeR <= EYE_HEIGHT + 0.2 &&
        portal.position.y + edgeR >= 0.4;

      if (latX <= edgeR * 0.95 && inVertRange) {
        this.swapWorldsAcrossPortal(portal);
        this.updatePortalBasis(portal);
        return true;
      }
    }
    return false;
  }

  private syncCommittedPortalCount() {
    const openSceneIds: string[] = [];
    for (const p of this.portals) {
      if (!p.isDraft && !p.isCollapsing) {
        openSceneIds.push(p.scene.id);
      }
    }
    this.callbacks.onPortalCountChange(openSceneIds.length);
    this.callbacks.onOpenSceneIdsChange?.(openSceneIds);
  }

  private fillPortalSpawnData(portal: Portal3D, openEase: number) {
    this._portalSpawn.x = portal.position.x;
    this._portalSpawn.y = portal.position.y;
    this._portalSpawn.z = portal.position.z;
    this._portalSpawn.radius = portal.radius;
    this._portalSpawn.openEase = openEase;
    this._portalSpawn.direction = portal.direction;
    this._portalSpawn.rightX = portal.right.x;
    this._portalSpawn.rightY = portal.right.y;
    this._portalSpawn.rightZ = portal.right.z;
    this._portalSpawn.upX = portal.up.x;
    this._portalSpawn.upY = portal.up.y;
    this._portalSpawn.upZ = portal.up.z;
    this._portalSpawn.fwdX = portal.fwd.x;
    this._portalSpawn.fwdY = portal.fwd.y;
    this._portalSpawn.fwdZ = portal.fwd.z;
  }

  private screenToCastPlane(screenX: number, screenY: number, out: THREE.Vector3): boolean {
    const width = this.renderer.domElement.clientWidth || 1;
    const height = this.renderer.domElement.clientHeight || 1;
    this._ndc.set((screenX / width) * 2 - 1, -(screenY / height) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);

    this.camera.getWorldDirection(this._camForward);
    const castDist = THREE.MathUtils.clamp(this.settings.castDistance, 1.4, 4.5);
    this._planeOrigin.copy(this.camera.position).addScaledVector(this._camForward, castDist);
    this._planeNormal.copy(this._camForward).negate();
    this._plane.setFromNormalAndCoplanarPoint(this._planeNormal, this._planeOrigin);

    const hit = this._raycaster.ray.intersectPlane(this._plane, out);
    return hit !== null;
  }

  private screenCircleToWorld(cx: number, cy: number, radiusPx: number) {
    if (!this.screenToCastPlane(cx, cy, this._hit)) return null;
    if (!this.screenToCastPlane(cx + radiusPx, cy, this._rimHit)) return null;
    const rawRadius = this._hit.distanceTo(this._rimHit) * this.settings.portalScale;
    // Ensure portals are tall enough to fit the full character standing up (eye height 1.66m -> min radius ~2.15m)
    const radius = Math.max(2.15, Math.min(3.6, rawRadius));

    const localGroundY = this.activeWorld.getTerrainHeight
      ? this.activeWorld.getTerrainHeight(this._hit.x, this._hit.z)
      : 0;

    // Clamp vertically: portals dip slightly into local ground unless looking at least 30° upward
    const isLookingUp = this.pitch < -0.5236;
    const clampedY = isLookingUp
      ? Math.max(localGroundY + radius * 0.85, Math.min(localGroundY + 5.5, this._hit.y))
      : Math.min(Math.max(localGroundY + 0.6, this._hit.y), localGroundY + radius * 0.82);

    const center = new THREE.Vector3(this._hit.x, clampedY, this._hit.z);
    const yaw = Math.atan2(this.camera.position.x - center.x, this.camera.position.z - center.z);
    return { center, radius, yaw };
  }


  private projectPortalsToScreen(): ProjectedPortalBounds[] {
    const width = this.renderer.domElement.clientWidth || 1;
    const height = this.renderer.domElement.clientHeight || 1;
    const committed = this.portals
      .filter((p) => !p.isDraft && !p.isCollapsing && this.isPortalInActiveWorld(p))
      .sort(
        (a, b) =>
          a.position.distanceToSquared(this.camera.position) -
          b.position.distanceToSquared(this.camera.position),
      );

    const results: ProjectedPortalBounds[] = [];
    for (let idx = 0; idx < committed.length; idx++) {
      const p = committed[idx];
      const openEase = 1 - Math.pow(1 - p.openProgress, 3);
      const rWorld = p.radius * openEase;

      this._projVec.copy(p.position).project(this.camera);
      if (this._projVec.z > 1) continue;
      const cx = (this._projVec.x * 0.5 + 0.5) * width;
      const cy = (-this._projVec.y * 0.5 + 0.5) * height;

      this._projVec.copy(p.position).addScaledVector(p.right, rWorld).project(this.camera);
      const edgeX = (this._projVec.x * 0.5 + 0.5) * width;
      const edgeY = (-this._projVec.y * 0.5 + 0.5) * height;
      const rx = Math.max(24, Math.hypot(edgeX - cx, edgeY - cy));

      this._projVec.copy(p.position).addScaledVector(p.up, rWorld).project(this.camera);
      const topX = (this._projVec.x * 0.5 + 0.5) * width;
      const topY = (-this._projVec.y * 0.5 + 0.5) * height;
      const ry = Math.max(24, Math.hypot(topX - cx, topY - cy));

      this._projVec.set(p.position.x, 0, p.position.z).project(this.camera);
      const floorScreenY = (-this._projVec.y * 0.5 + 0.5) * height;

      results.push({
        id: p.id,
        order: results.length,
        cx,
        cy,
        rx,
        ry,
        floorScreenY,
      });
    }
    return results;
  }

  private emitHandAndCursorSparks(
    castPos: THREE.Vector3,
    velWorld: THREE.Vector3,
    count: number,
  ) {
    this.camera.getWorldDirection(this._camForward);
    this.sparkSystem.emitCursorSparks(castPos, velWorld, this._camForward, count);

    this.camera.updateMatrixWorld(true);
    this.handsRig.getRightFingertipWorldPos(this._fingerWorld);
    this.handsRig.getSlingRingWorldPos(this._ringWorld);

    for (let i = 0; i < 2; i++) {
      const spd = 0.25 + Math.random() * 0.55;
      this.sparkSystem.spawn(
        this._fingerWorld.x + (Math.random() - 0.5) * 0.012,
        this._fingerWorld.y + (Math.random() - 0.5) * 0.012,
        this._fingerWorld.z + (Math.random() - 0.5) * 0.012,
        velWorld.x * 0.04 + (Math.random() - 0.5) * spd,
        velWorld.y * 0.04 + 0.1 + (Math.random() - 0.5) * spd,
        velWorld.z * 0.04 + (Math.random() - 0.5) * spd,
        0.16 + Math.random() * 0.18,
        0.002 + Math.random() * 0.0018,
        0.88 + Math.random() * 0.12,
        32 + Math.random() * 26,
        2,
      );
    }

    if (Math.random() < 0.45) {
      this.sparkSystem.spawn(
        this._ringWorld.x + (Math.random() - 0.5) * 0.02,
        this._ringWorld.y + 0.02,
        this._ringWorld.z + (Math.random() - 0.5) * 0.02,
        (Math.random() - 0.5) * 0.35,
        0.18 + Math.random() * 0.25,
        (Math.random() - 0.5) * 0.35,
        0.22 + Math.random() * 0.24,
        0.0018 + Math.random() * 0.0016,
        0.82,
        30,
        2,
      );
    }
  }

  private bindEvents() {
    const canvas = this.renderer.domElement;

    const updateCastNdc = (pt: Point2D, elapsedSec: number, dx: number, dy: number) => {
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      this.castNdcX = (pt.x / w) * 2 - 1;
      this.castNdcY = -((pt.y / h) * 2 - 1);
      this.castVelNdcX = ((dx / w) * 2) / elapsedSec;
      this.castVelNdcY = ((-dy / h) * 2) / elapsedSec;
    };

    const onPointerDown = (e: PointerEvent) => {
      const shouldLook =
        this.interactionMode === 'look' ||
        this.altHeld ||
        (e.pointerType === 'mouse' && (e.button === 2 || e.button === 1));

      if (shouldLook) {
        this.isLooking = true;
        this.lookPointerId = e.pointerId;
        this.lastLookX = e.clientX;
        this.lastLookY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = 'grabbing';
        return;
      }

      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType !== 'mouse' && !e.isPrimary) return;

      if (!this.slingRingEquipped) {
        this.callbacks.onNotice('Press F to equip the Sling Ring', 1800);
        return;
      }

      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };

      this.isDrawing = true;
      this.activePointerId = e.pointerId;
      this.drawPoints = [pt];
      this.lastPointer = pt;
      this.draftPortalId = null;
      this.lastSampleTime = performance.now();
      updateCastNdc(pt, 0.016, 0, 0);

      if (this.screenToCastPlane(pt.x, pt.y, this._hit)) {
        const localFloor = this.activeWorld.getTerrainHeight
          ? this.activeWorld.getTerrainHeight(this._hit.x, this._hit.z)
          : FLOOR_Y;
        this._hit.y = Math.max(localFloor, this._hit.y);
        this.lastCastWorld = this._hit.clone();
        this._velVec.set(0, 0, 0);
        this.emitHandAndCursorSparks(this._hit, this._velVec, 10);
      } else {
        this.lastCastWorld = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.isLooking && this.lookPointerId === e.pointerId) {
        const dx = e.clientX - this.lastLookX;
        const dy = e.clientY - this.lastLookY;
        this.lastLookX = e.clientX;
        this.lastLookY = e.clientY;

        const sens = 0.0042 * this.settings.lookSensitivity;
        const ySign = this.settings.invertLookY ? 1 : -1;
        this.targetYaw -= dx * sens;
        this.targetPitch = THREE.MathUtils.clamp(
          this.targetPitch + ySign * dy * sens,
          -1.22,
          1.22,
        );
        return;
      }

      if (!this.isDrawing || this.activePointerId !== e.pointerId) return;
      const rect = canvas.getBoundingClientRect();
      const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const prev = this.lastPointer || pt;
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      const dist = Math.hypot(dx, dy);

      if (dist >= 3) {
        this.drawPoints.push(pt);
        const now = performance.now();
        const elapsed = Math.max(0.008, (now - this.lastSampleTime) / 1000);
        this.lastSampleTime = now;
        updateCastNdc(pt, elapsed, dx, dy);

        if (this.screenToCastPlane(pt.x, pt.y, this._hit)) {
          const localFloor = this.activeWorld.getTerrainHeight
            ? this.activeWorld.getTerrainHeight(this._hit.x, this._hit.z)
            : FLOOR_Y;
          this._hit.y = Math.max(localFloor, this._hit.y);
          if (this.lastCastWorld) {
            this._velVec.copy(this._hit).sub(this.lastCastWorld).divideScalar(elapsed);
          } else {
            this._velVec.set(0, 0, 0);
          }

          const steps = Math.min(10, Math.max(1, Math.floor(dist / 5)));
          const interpPos = new THREE.Vector3();
          const startPos = this.lastCastWorld || this._hit;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            interpPos.lerpVectors(startPos, this._hit, t);
            this.emitHandAndCursorSparks(interpPos, this._velVec, 5);
          }
          this.lastCastWorld = this._hit.clone();
        }

        soundFx.playSparkTick(Math.min(1, dist / 34));
        this.lastPointer = pt;

        // Progressive live portal opening while tracing the circle
        const targetScene = this.getSelectedScene();
        const blockDraft =
          this.settings.duplicatePortalBehavior === 'block' &&
          this.hasOpenPortalForScene(targetScene.id);
        if (!blockDraft && this.drawPoints.length >= 8) {
          const liveArc = analyzeLiveArc(this.drawPoints, this.settings.circleTolerance);
          if (liveArc.active) {
            const mapped = this.screenCircleToWorld(liveArc.cx, liveArc.cy, liveArc.radius);
            if (mapped) {
              if (this.draftPortalId === null) {
                const draft = this.createPortal3D(
                  mapped.center,
                  mapped.radius,
                  liveArc.direction,
                  mapped.yaw,
                  true,
                  0.02,
                  liveArc.progress,
                  targetScene,
                );
                draft.hasPlayedOpenSound = false;
                this.portals.push(draft);
                this.draftPortalId = draft.id;
              } else {
                const draft = this.portals.find((p) => p.id === this.draftPortalId);
                if (draft) {
                  draft.targetPosition.copy(mapped.center);
                  draft.targetRadius = mapped.radius;
                  draft.direction = liveArc.direction;
                  draft.yaw = mapped.yaw;
                  draft.targetOpenProgress = Math.max(draft.targetOpenProgress, liveArc.progress);
                }
              }
            }
          }
        }
      }
    };

    const finishStroke = (e: PointerEvent) => {
      if (this.isLooking && this.lookPointerId === e.pointerId) {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
        this.isLooking = false;
        this.lookPointerId = null;
        canvas.style.cursor = this.interactionMode === 'look' || this.altHeld ? 'grab' : 'crosshair';
        return;
      }

      if (!this.isDrawing || this.activePointerId !== e.pointerId) return;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }

      this.isDrawing = false;
      this.activePointerId = null;
      this.lastCastWorld = null;
      this.castVelNdcX = 0;
      this.castVelNdcY = 0;

      const pts = this.drawPoints;
      this.drawPoints = [];
      this.lastPointer = null;

      const draftId = this.draftPortalId;
      this.draftPortalId = null;
      const draftPortal = draftId !== null ? this.portals.find((p) => p.id === draftId) : undefined;

      if (pts.length < 2) {
        if (draftPortal) {
          draftPortal.isDraft = false;
          draftPortal.isCollapsing = true;
        }
        return;
      }

      const circle = analyzeCircle(pts, this.settings.circleTolerance);
      if (!circle.valid) {
        if (draftPortal) {
          draftPortal.isDraft = false;
          draftPortal.isCollapsing = true;
          return;
        }

        // Single slash across an open portal in the current world closes it immediately
        const bounds = this.projectPortalsToScreen();
        if (bounds.length > 0) {
          const closedId = evaluateSlashGesture(pts, bounds);
          if (closedId !== null) {
            this.closePortalById(closedId);
          }
        }
        return;
      }

      const targetScene = draftPortal ? draftPortal.scene : this.getSelectedScene();
      if (
        this.settings.duplicatePortalBehavior === 'block' &&
        this.hasOpenPortalForScene(targetScene.id)
      ) {
        if (draftPortal) {
          draftPortal.isDraft = false;
          draftPortal.isCollapsing = true;
        }
        soundFx.playFizzle();
        if (this.screenToCastPlane(circle.cx, circle.cy, this._hit)) {
          this.sparkSystem.emitFizzleBurst(this._hit);
        }
        this.callbacks.onNotice(
          `Portal to "${targetScene.label}" already open — slash across it to close`,
        );
        return;
      }

      const mapped = this.screenCircleToWorld(circle.cx, circle.cy, circle.radius);
      if (!mapped) {
        if (draftPortal) {
          draftPortal.isDraft = false;
          draftPortal.isCollapsing = true;
        }
        return;
      }

      let committedId: number;
      if (draftPortal) {
        draftPortal.isDraft = false;
        draftPortal.targetPosition.copy(mapped.center);
        draftPortal.targetRadius = mapped.radius;
        draftPortal.direction = circle.direction;
        draftPortal.yaw = mapped.yaw;
        draftPortal.targetOpenProgress = 1.0;
        committedId = draftPortal.id;
        if (!draftPortal.hasPlayedOpenSound) {
          draftPortal.hasPlayedOpenSound = true;
          soundFx.playPortalOpen();
        }
      } else {
        const portal = this.createPortal3D(
          mapped.center,
          mapped.radius,
          circle.direction,
          mapped.yaw,
          false,
          0.06,
          1.0,
          targetScene,
        );
        this.portals.push(portal);
        committedId = portal.id;
        soundFx.playPortalOpen();
      }

      this.collapseOtherPortalsForScene(targetScene.id, committedId);
      this.portalPullTimer = 0.45;
      this.syncCommittedPortalCount();
      this.callbacks.onFirstPortalOpened();
      this.updateMissionsProgress('open_portals', 1);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      this.prevPlayerPos.copy(this.playerPos);
      const step = -Math.sign(e.deltaY) * Math.min(0.85, Math.abs(e.deltaY) * 0.003);
      this._moveFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.playerPos.addScaledVector(this._moveFwd, step);
      this.clampPlayerInsideArena();
      this.camera.position.set(this.playerPos.x, EYE_HEIGHT, this.playerPos.z);
      for (const p of this.portals) {
        if (this.checkPortalTraversal(p)) break;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (this.inputPaused) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (!e.repeat) {
        if (e.code === 'KeyF') {
          this.toggleSlingRingEquipped();
        } else if (e.code === 'Digit1' || e.code === 'Numpad1') {
          this.setSelectedDestination(0);
        } else if (e.code === 'Digit2' || e.code === 'Numpad2') {
          this.setSelectedDestination(1);
        } else if (e.code === 'Digit3' || e.code === 'Numpad3') {
          this.setSelectedDestination(2);
        } else if (e.code === 'Digit4' || e.code === 'Numpad4') {
          this.setSelectedDestination(3);
        }
      }

      this.keysPressed.add(e.code);
      if (e.key === 'Alt' && !this.altHeld) {
        this.altHeld = true;
        canvas.style.cursor = 'grab';
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keysPressed.delete(e.code);
      if (e.key === 'Alt' && this.altHeld) {
        this.altHeld = false;
        canvas.style.cursor = this.interactionMode === 'look' ? 'grab' : 'crosshair';
      }
    };

    const onBlur = () => {
      this.keysPressed.clear();
      this.altHeld = false;
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(onResize);
      this.resizeObserver.observe(this.container);
    }

    this.cleanupListeners = () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', finishStroke);
      canvas.removeEventListener('pointercancel', finishStroke);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
      this.resizeObserver?.disconnect();
    };
  }

  private clampPlayerInsideArena() {
    const maxRadius = this.activeWorld.walkRadius ?? 85;
    const r = Math.hypot(this.playerPos.x, this.playerPos.z);
    if (r > maxRadius) {
      const scale = maxRadius / r;
      this.playerPos.x *= scale;
      this.playerPos.z *= scale;
    }
  }


  private cleanupListeners: () => void = () => {};

  public resize() {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    const resScale = THREE.MathUtils.clamp(this.settings.renderScale, 0.5, 1);
    const baseDpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const dpr = baseDpr * resScale;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.resolutionVec.set(Math.floor(width * dpr), Math.floor(height * dpr));

    const rtScale = (this.isSoftwareGl ? 0.55 : baseDpr) * resScale;
    const rtW = Math.max(1, Math.floor(width * rtScale));
    const rtH = Math.max(1, Math.floor(height * rtScale));
    for (const p of this.portals) {
      p.renderTarget.setSize(rtW, rtH);
    }

    if (this.composer && this.bloomPass) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(width, height);
      this.bloomPass.resolution.set(width, height);
    }
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        gl.flush();
        const check = () => {
          if (this.disposed) {
            gl.deleteSync(sync);
            return;
          }
          const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.SIGNALED || status === gl.CONDITION_SATISFIED) {
            gl.deleteSync(sync);
            this.afterDrawTimerId = window.setTimeout(cb, 80);
          } else {
            this.afterDrawTimerId = window.setTimeout(check, 16);
          }
        };
        this.afterDrawTimerId = window.setTimeout(check, 20);
        return;
      }
    }
    this.afterDrawTimerId = window.setTimeout(cb, 80);
  }

  private scheduleNextFrame() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.rafId = window.requestAnimationFrame(() => this.tick());
    }
  }

  private tick() {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    const timeSec = (now - this.startTime) * 0.001;

    // 1. Update First-Person Look & Walking Kinematics
    const prevYaw = this.yaw;
    const prevPitch = this.pitch;
    this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 18, dt);
    this.pitch = THREE.MathUtils.damp(this.pitch, this.targetPitch, 18, dt);
    const yawVel = (this.yaw - prevYaw) / dt;
    const pitchVel = (this.pitch - prevPitch) / dt;

    let inputFwd = 0;
    let inputSide = 0;
    if (this.keysPressed.has('KeyW') || this.keysPressed.has('ArrowUp')) inputFwd += 1;
    if (this.keysPressed.has('KeyS') || this.keysPressed.has('ArrowDown')) inputFwd -= 1;
    if (this.keysPressed.has('KeyD') || this.keysPressed.has('ArrowRight')) inputSide += 1;
    if (this.keysPressed.has('KeyA') || this.keysPressed.has('ArrowLeft')) inputSide -= 1;

    const inputLen = Math.hypot(inputFwd, inputSide);
    if (inputLen > 1) {
      inputFwd /= inputLen;
      inputSide /= inputLen;
    }

    const baseWalkSpeed = THREE.MathUtils.clamp(this.settings.walkSpeed, 1.0, 8.0);
    const isSprinting = this.keysPressed.has('ShiftLeft') || this.keysPressed.has('ShiftRight');
    const walkSpeed = baseWalkSpeed * (isSprinting ? 1.75 : 1.0);

    this._moveFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._moveRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const targetVx = (this._moveFwd.x * inputFwd + this._moveRight.x * inputSide) * walkSpeed;
    const targetVz = (this._moveFwd.z * inputFwd + this._moveRight.z * inputSide) * walkSpeed;

    this.prevPlayerPos.copy(this.playerPos);
    this.walkVel.x = THREE.MathUtils.damp(this.walkVel.x, targetVx, 11, dt);
    this.walkVel.y = THREE.MathUtils.damp(this.walkVel.y, targetVz, 11, dt);
    this.playerPos.x += this.walkVel.x * dt;
    this.playerPos.z += this.walkVel.y * dt;
    this.clampPlayerInsideArena();

    const terrainY = this.activeWorld.getTerrainHeight
      ? this.activeWorld.getTerrainHeight(this.playerPos.x, this.playerPos.z)
      : 0;
    this.playerPos.y = THREE.MathUtils.damp(this.playerPos.y, terrainY + EYE_HEIGHT, 15, dt);

    const speedNow = Math.hypot(this.walkVel.x, this.walkVel.y);
    this.walkSpeedNorm = THREE.MathUtils.clamp(speedNow / walkSpeed, 0, 1);
    if (this.walkSpeedNorm > 0.04) {
      this.walkPhase += dt * (6.5 + this.walkSpeedNorm * 3.5);
    }

    const headBobY =
      Math.sin(this.walkPhase * 2) * 0.014 * this.walkSpeedNorm * this.settings.headBobScale;
    this.camera.position.set(this.playerPos.x, this.playerPos.y + headBobY, this.playerPos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.camera.updateMatrixWorld(true);

    // Animate crystals across loaded worlds
    for (const w of this.loadedWorlds) {
      if (w.crystals) {
        for (const c of w.crystals) {
          if (!c.collected) {
            c.mesh.position.y = c.basePosition.y + Math.sin(timeSec * 2.5 + c.floatOffset) * 0.18;
            c.mesh.rotation.y += dt * 1.4;
            c.mesh.rotation.x += dt * 0.7;
          }
        }
      }
    }

    // Check crystal collection in active world
    if (this.activeWorld.crystals) {
      for (const c of this.activeWorld.crystals) {
        if (!c.collected && c.mesh.position.distanceTo(this.playerPos) < 2.2) {
          c.collected = true;
          c.mesh.visible = false;
          soundFx.playCrystalCollect();
          this.totalCrystalsCollected++;
          this.updateMissionsProgress('collect_crystals', this.totalCrystalsCollected);
          this.callbacks.onNotice(`Collected Temporal Ember Shard! (${this.totalCrystalsCollected}/5)`, 2200);
        }
      }
    }

    // Track world exploration
    if (this.activeWorld.kind === 'nature') {
      for (const p of this.portals) {
        if (p.sideBWorld === this.activeWorld) {
          this.visitedWorldScenes.add(p.scene.id);
        }
      }
      this.updateMissionsProgress('visit_worlds', this.visitedWorldScenes.size);
    }

    // Track continuous sprint
    if (isSprinting && speedNow > 1.2) {
      this.continuousSprintTime += dt;
      this.updateMissionsProgress('speed_run', this.continuousSprintTime);
    } else {
      this.continuousSprintTime = 0;
    }

    // Check seamless traversal through any open portal in the active world
    for (let i = 0; i < this.portals.length; i++) {
      if (this.checkPortalTraversal(this.portals[i])) break;
    }

    // 2. Update Articulated First-Person Hands & Sling Ring
    if (this.portalPullTimer > 0) {
      this.portalPullTimer = Math.max(0, this.portalPullTimer - dt);
    }
    const pullBlend = Math.sin((this.portalPullTimer / 0.45) * Math.PI);
    const hasOpenPortal = this.portals.some(
      (p) => !p.isDraft && !p.isCollapsing && this.isPortalInActiveWorld(p),
    );

    if (this.settings.showHands) {
      this.handsRig.update(dt, timeSec, {
        equipped: this.slingRingEquipped,
        isCasting: this.isDrawing,
        isSlashMotion: this.isDrawing && hasOpenPortal,
        hasOpenPortal,
        castNdcX: this.castNdcX,
        castNdcY: this.castNdcY,
        castVelX: this.castVelNdcX,
        castVelY: this.castVelNdcY,
        headYawVel: yawVel,
        headPitchVel: pitchVel,
        walkSpeedNorm: this.walkSpeedNorm * this.settings.headBobScale,
        walkPhase: this.walkPhase,
        portalPullBlend: pullBlend,
      });
    }

    const glowScale = 0.25 + 0.75 * Math.min(5, this.settings.sparkGlow);
    const handTargetLight = !this.slingRingEquipped
      ? 0.04
      : this.isDrawing
        ? 1.55 * glowScale * (0.85 + 0.15 * Math.sin(timeSec * 31))
        : hasOpenPortal
          ? 0.45 * glowScale
          : 0.22;
    this.handSparkLight.intensity = THREE.MathUtils.damp(
      this.handSparkLight.intensity,
      handTargetLight,
      12,
      dt,
    );

    // 3. Update Portals & 3D Physics Sparks
    let activeWorldPortalCount = 0;
    for (let i = 0; i < this.portals.length; i++) {
      const p = this.portals[i];
      if (!p.isCollapsing && this.isPortalInActiveWorld(p)) {
        activeWorldPortalCount++;
      }
    }
    const portalCountScale =
      activeWorldPortalCount <= 1 ? 1 : activeWorldPortalCount === 2 ? 0.8 : 0.65;

    let nearestPortal: Portal3D | null = null;
    let nearestDistSq = Infinity;
    const openSpeed = THREE.MathUtils.clamp(this.settings.portalOpenSpeed, 0.3, 3.0);

    for (let i = this.portals.length - 1; i >= 0; i--) {
      const p = this.portals[i];
      if (p.isCollapsing) {
        p.openProgress = Math.max(0, p.openProgress - dt * 3.8 * Math.max(0.75, openSpeed));
        if (p.openProgress <= 0.015) {
          this.removeAndDisposePortalAt(i);
          continue;
        }
      } else if (p.isDraft) {
        const posLerp = Math.min(1, dt * 6.2);
        p.position.lerp(p.targetPosition, posLerp);
        p.radius += (p.targetRadius - p.radius) * posLerp;
        p.openProgress += (p.targetOpenProgress - p.openProgress) * Math.min(1, dt * 3.0 * openSpeed);
        if (!p.hasPlayedOpenSound && p.openProgress > 0.065) {
          p.hasPlayedOpenSound = true;
          soundFx.playPortalOpen();
        }
      } else {
        const posLerp = Math.min(1, dt * 8.5);
        p.position.lerp(p.targetPosition, posLerp);
        p.radius += (p.targetRadius - p.radius) * posLerp;
        p.openProgress = Math.min(1, p.openProgress + dt * 1.9 * openSpeed);
      }

      if (!this.isPortalInActiveWorld(p)) continue;

      this.updatePortalBasis(p);

      const openEase = 1 - Math.pow(1 - p.openProgress, 3);
      this.fillPortalSpawnData(p, openEase);
      this.sparkSystem.emitPortalSparks(
        this._portalSpawn,
        p.timers,
        dt,
        this.settings.circleDensity,
        this.settings.flyingSparks,
        timeSec,
        portalCountScale,
        this.activeWorld.getTerrainHeight,
      );

      if (!p.isCollapsing) {
        const distSq = p.position.distanceToSquared(this.playerPos);
        if (distSq < nearestDistSq) {
          nearestDistSq = distSq;
          nearestPortal = p;
        }
      }
    }

    const impactEnergy = this.sparkSystem.stepAndUpload(
      dt,
      timeSec,
      this.settings.sparkGlow,
      {
        gravityScale: this.settings.sparkGravityScale,
        bounceScale: this.settings.sparkBounceScale,
        turbulenceScale: this.settings.sparkTurbulenceScale,
      },
      this.activeWorld.getTerrainHeight,
    );


    // 4. Update Dynamic Portal & Ground Bounce Lighting (nearest open portal in active world)
    if (nearestPortal) {
      const openEase = 1 - Math.pow(1 - nearestPortal.openProgress, 3);
      const crackle = 0.88 + 0.12 * Math.sin(timeSec * 29) * Math.cos(timeSec * 17);
      const portalHeight = Math.max(0.28, nearestPortal.position.y);
      this.portalLight.position.set(
        nearestPortal.position.x,
        portalHeight,
        nearestPortal.position.z,
      );
      this.portalLight.intensity = openEase * 9.5 * glowScale * crackle;

      this.floorEmberLight.position.set(
        nearestPortal.position.x,
        0.24,
        nearestPortal.position.z,
      );
      const floorProximity = Math.max(
        0.25,
        1.3 - Math.max(0, nearestPortal.position.y - nearestPortal.radius) * 0.45,
      );
      this.floorEmberLight.intensity =
        (openEase * 3.8 * floorProximity + impactEnergy * 6.5) * glowScale * crackle;
    } else {
      this.portalLight.intensity *= Math.pow(0.05, dt);
      this.floorEmberLight.intensity =
        this.floorEmberLight.intensity * Math.pow(0.08, dt) + impactEnergy * 4.5 * glowScale;
    }

    if (this.bloomPass) {
      this.bloomPass.enabled = this.settings.bloomEnabled;
      const bloomGain = Math.min(1.85, Math.pow(Math.max(0, this.settings.sparkGlow), 0.75) * 0.56);
      this.bloomPass.strength = (0.16 + bloomGain) * this.settings.bloomIntensity;
    }

    // 5. Render each active-world portal's destination world into its own 1:1 renderTarget
    let renderedAnyTarget = false;
    for (let i = 0; i < this.portals.length; i++) {
      const p = this.portals[i];
      if (!this.isPortalInActiveWorld(p)) continue;
      const otherWorld = this.getOtherWorld(p);
      this.renderer.setRenderTarget(p.renderTarget);
      this.renderer.clear();
      this.renderer.render(otherWorld.scene, this.camera);
      renderedAnyTarget = true;
    }
    if (renderedAnyTarget) {
      this.renderer.setRenderTarget(null);
    }

    if (this.isSoftwareGl || !this.composer) {
      this.renderer.render(this.activeWorld.scene, this.camera);
    } else {
      this.composer.render();
    }

    this.scheduleNextFrame();
  }

  public dispose() {
    this.disposed = true;
    window.cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.afterDrawTimerId);
    this.cleanupListeners();

    const worldsToDispose = new Set<PortalWorldHandle>();
    worldsToDispose.add(this.activeWorld);
    for (const p of this.portals) {
      worldsToDispose.add(p.sideAWorld);
      worldsToDispose.add(p.sideBWorld);
      this.disposePortalEntity(p);
    }
    this.portals = [];

    this.handsRig.dispose();
    this.sparkSystem.dispose();
    for (const w of worldsToDispose) {
      w.dispose();
    }
    this.envRT.dispose();

    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
