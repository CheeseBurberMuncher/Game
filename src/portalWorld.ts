import * as THREE from 'three';
import { type NatureScene } from './natureScenes';
import { createCrystalMesh, type FloatingCrystal } from './missions';

export interface PortalWorldHandle {
  kind: 'courtyard' | 'nature';
  label: string;
  scene: THREE.Scene;
  crystals: FloatingCrystal[];
  getTerrainHeight: (x: number, z: number) => number;
  walkRadius: number;
  dispose: () => void;
}

// Procedural deterministic 2D continuous noise for 3D terrain heightfields
function hash2D(x: number, z: number): number {
  const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453123;
  return h - Math.floor(h);
}

function smoothNoise2D(x: number, z: number): number {
  const iX = Math.floor(x);
  const iZ = Math.floor(z);
  const fX = x - iX;
  const fZ = z - iZ;
  const uX = fX * fX * (3 - 2 * fX);
  const uZ = fZ * fZ * (3 - 2 * fZ);
  const n00 = hash2D(iX, iZ);
  const n10 = hash2D(iX + 1, iZ);
  const n01 = hash2D(iX, iZ + 1);
  const n11 = hash2D(iX + 1, iZ + 1);
  const nx0 = n00 + (n10 - n00) * uX;
  const nx1 = n01 + (n11 - n01) * uX;
  return nx0 + (nx1 - nx0) * uZ;
}

function fbm2D(x: number, z: number, octaves = 3): number {
  let total = 0;
  let freq = 1;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    total += smoothNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return total / norm;
}

export function getCourtyardTerrainElevation(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r < 13.5) {
    return 0; // Flat central training courtyard
  }
  if (r <= 21.0) {
    // Stepped terrace transition
    const t = (r - 13.5) / (21.0 - 13.5);
    const smooth = t * t * (3 - 2 * t);
    return smooth * 1.6;
  }
  if (r <= 38.0) {
    // Upper stone terrace promenade
    return 1.6;
  }
  // Surrounding Himalayan mountain crags and boundary cliffs
  const mountainDist = r - 38.0;
  const mountainBase = 1.6 + Math.pow(mountainDist * 0.45, 1.35);
  const cragNoise = (fbm2D(x * 0.08, z * 0.08, 3) - 0.5) * 3.5;
  return Math.min(22.0, mountainBase + cragNoise);
}

export function getNatureTerrainElevation(x: number, z: number): number {
  const r = Math.hypot(x, z);

  // Rolling meadow & gentle hillocks in the interior
  const broadHills = Math.sin(x * 0.038 + 0.4) * Math.cos(z * 0.035 - 0.2) * 2.2;
  const knolls = (fbm2D(x * 0.065, z * 0.065, 3) - 0.5) * 2.6;
  let interiorElevation = broadHills + knolls;

  // Keep the immediate portal spawn area (around 0, 0) comfortably flat/gentle
  if (r < 14.0) {
    interiorElevation *= (r / 14.0);
  }

  // Mountain ridge bowl rising up at distance
  if (r > 65.0) {
    const rimDist = r - 65.0;
    const rimClimb = Math.pow(rimDist * 0.38, 1.45);
    const crags = (fbm2D(x * 0.05, z * 0.05, 4) - 0.5) * 6.0;
    return interiorElevation + rimClimb + crags;
  }

  return interiorElevation;
}


interface ScenePalette {
  sky: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
}

function sampleScenePalette(canvas: HTMLCanvasElement): ScenePalette {
  const probe = document.createElement('canvas');
  probe.width = 16;
  probe.height = 16;
  const ctx = probe.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0, 16, 16);
  const data = ctx.getImageData(0, 0, 16, 16).data;

  const avgRegion = (yStart: number, yEnd: number) => {
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let y = yStart; y < yEnd; y++) {
      for (let x = 0; x < 16; x++) {
        const idx = (y * 16 + x) * 4;
        r += data[idx];
        g += data[idx + 1];
        b += data[idx + 2];
        count++;
      }
    }
    return new THREE.Color(r / (count * 255), g / (count * 255), b / (count * 255));
  };

  return {
    sky: avgRegion(0, 4),
    horizon: avgRegion(6, 10),
    ground: avgRegion(12, 16),
  };
}

function createCourtyardStoneTextures(maxAnisotropy: number) {
  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  aCtx.fillStyle = '#12141b';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, size, size);

  let seed = 4123;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;

  for (let row = 0; row < rows; row++) {
    const xShift = (row % 2) * (colW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const bx = col * colW + xShift;
      const by = row * rowH;
      const tone = 16 + Math.floor(rand() * 14);
      const warm = Math.floor(rand() * 5);
      aCtx.fillStyle = `rgb(${tone + warm}, ${tone + 1}, ${tone + 6})`;
      aCtx.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);

      const rough = 185 + Math.floor(rand() * 50);
      rCtx.fillStyle = `rgb(${rough}, ${rough}, ${rough})`;
      rCtx.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);

      aCtx.strokeStyle = 'rgba(5, 6, 9, 0.85)';
      aCtx.lineWidth = 3;
      aCtx.strokeRect(bx + 1, by + 1, colW - 2, rowH - 2);

      rCtx.strokeStyle = 'rgb(245, 245, 245)';
      rCtx.lineWidth = 3;
      rCtx.strokeRect(bx + 1, by + 1, colW - 2, rowH - 2);
    }
  }

  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 3.5;
    const bright = rand() < 0.45 ? 36 : 8;
    aCtx.fillStyle = `rgba(${bright}, ${bright + 2}, ${bright + 6}, ${(0.08 + rand() * 0.14).toFixed(2)})`;
    aCtx.fillRect(x, y, s, s);

    const rv = 150 + Math.floor(rand() * 90);
    rCtx.fillStyle = `rgba(${rv}, ${rv}, ${rv}, 0.25)`;
    rCtx.fillRect(x, y, s, s);
  }

  const albedoTex = new THREE.CanvasTexture(albedoCanvas);
  albedoTex.colorSpace = THREE.SRGBColorSpace;
  albedoTex.wrapS = THREE.RepeatWrapping;
  albedoTex.wrapT = THREE.RepeatWrapping;
  albedoTex.repeat.set(14, 14);
  albedoTex.anisotropy = maxAnisotropy;

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.repeat.set(14, 14);
  roughTex.anisotropy = maxAnisotropy;

  return { albedoTex, roughTex };
}

function createNaturePanoramaTexture(
  sourceCanvas: HTMLCanvasElement,
  palette: ScenePalette,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const pano = document.createElement('canvas');
  pano.width = w;
  pano.height = h;
  const ctx = pano.getContext('2d')!;

  const skyHex = `#${palette.sky.getHexString()}`;
  const horizonHex = `#${palette.horizon.getHexString()}`;
  const groundHex = `#${palette.ground.getHexString()}`;

  // Zenith-to-nadir base fill so poles never pinch
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, skyHex);
  bg.addColorStop(0.45, horizonHex);
  bg.addColorStop(1, groundHex);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Seamless horizontal mirror-tiling so 360° camera look wraps cleanly
  // Center the main unflipped scene directly forward along -Z (center of equirectangular u = 0.5)
  const panelW = w * 0.5;
  const bandY = h * 0.14;
  const bandH = h * 0.68;

  // Front view (center)
  ctx.drawImage(sourceCanvas, w * 0.25, bandY, panelW, bandH);

  // Flipped side/back halves to wrap seamlessly at u=0 and u=1
  ctx.save();
  ctx.scale(-1, 1);
  ctx.drawImage(sourceCanvas, -w * 0.25, bandY, panelW, bandH);
  ctx.drawImage(sourceCanvas, -w * 1.25, bandY, panelW, bandH);
  ctx.restore();

  // Soft vertical blend into zenith sky & lower ground band
  const topFade = ctx.createLinearGradient(0, bandY, 0, bandY + bandH * 0.22);
  topFade.addColorStop(0, skyHex);
  topFade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topFade;
  ctx.fillRect(0, bandY, w, bandH * 0.22);

  const botFade = ctx.createLinearGradient(0, bandY + bandH * 0.72, 0, bandY + bandH);
  botFade.addColorStop(0, 'rgba(0,0,0,0)');
  botFade.addColorStop(1, groundHex);
  ctx.fillStyle = botFade;
  ctx.fillRect(0, bandY + bandH * 0.72, w, bandH * 0.28);

  const tex = new THREE.CanvasTexture(pano);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, maxAnisotropy);
  return tex;
}

function createNatureGroundTextures(
  sourceCanvas: HTMLCanvasElement,
  groundColor: THREE.Color,
  maxAnisotropy: number,
) {
  const size = 512;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const aCtx = albedo.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const rCtx = rough.getContext('2d')!;

  // Base terrain tint sampled from lower portion of scene
  const baseR = Math.round(groundColor.r * 255);
  const baseG = Math.round(groundColor.g * 255);
  const baseB = Math.round(groundColor.b * 255);
  aCtx.fillStyle = `rgb(${baseR}, ${baseG}, ${baseB})`;
  aCtx.fillRect(0, 0, size, size);

  // Softly blend mirror-tiled lower strip from source scene for natural color variation
  aCtx.save();
  aCtx.globalAlpha = 0.35;
  const srcY = Math.floor(sourceCanvas.height * 0.68);
  const srcH = Math.max(16, sourceCanvas.height - srcY);
  aCtx.drawImage(sourceCanvas, 0, srcY, sourceCanvas.width, srcH, 0, 0, size * 0.5, size * 0.5);
  aCtx.scale(-1, 1);
  aCtx.drawImage(sourceCanvas, 0, srcY, sourceCanvas.width, srcH, -size, 0, size * 0.5, size * 0.5);
  aCtx.restore();
  aCtx.save();
  aCtx.globalAlpha = 0.35;
  aCtx.scale(1, -1);
  aCtx.drawImage(albedo, 0, 0, size, size * 0.5, 0, -size, size, size * 0.5);
  aCtx.restore();

  rCtx.fillStyle = '#bcbcbc';
  rCtx.fillRect(0, 0, size, size);

  let seed = 8911;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 7500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1.5 + rand() * 5.5;
    const h = 1 + rand() * 2.5;
    const light = rand() < 0.5 ? 245 : 15;
    aCtx.fillStyle = `rgba(${light}, ${light}, ${light}, ${(0.03 + rand() * 0.06).toFixed(3)})`;
    aCtx.fillRect(x, y, w, h);

    const rv = 140 + Math.floor(rand() * 95);
    rCtx.fillStyle = `rgba(${rv}, ${rv}, ${rv}, 0.25)`;
    rCtx.fillRect(x, y, w, h);
  }

  const albedoTex = new THREE.CanvasTexture(albedo);
  albedoTex.colorSpace = THREE.SRGBColorSpace;
  albedoTex.wrapS = THREE.RepeatWrapping;
  albedoTex.wrapT = THREE.RepeatWrapping;
  albedoTex.repeat.set(16, 16);
  albedoTex.anisotropy = maxAnisotropy;

  const roughTex = new THREE.CanvasTexture(rough);
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.repeat.set(16, 16);
  roughTex.anisotropy = maxAnisotropy;

  return { albedoTex, roughTex };
}

export function createCourtyardWorld(
  envTexture: THREE.Texture,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
): PortalWorldHandle {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05060a);
  scene.fog = new THREE.FogExp2(0x07090f, 0.016);
  scene.environment = envTexture;
  scene.environmentIntensity = 0.38;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const hemi = new THREE.HemisphereLight(0x354466, 0x0c0b0a, 0.52);
  scene.add(hemi);

  const rimDir = new THREE.DirectionalLight(0x7593d1, 0.82);
  rimDir.position.set(-14, 22, -18);
  if (!isSoftwareGl) {
    rimDir.castShadow = true;
    rimDir.shadow.mapSize.set(1024, 1024);
    rimDir.shadow.camera.near = 1;
    rimDir.shadow.camera.far = 90;
    rimDir.shadow.camera.left = -35;
    rimDir.shadow.camera.right = 35;
    rimDir.shadow.camera.top = 35;
    rimDir.shadow.camera.bottom = -35;
    rimDir.shadow.bias = -0.0003;
  }
  scene.add(rimDir);

  const { albedoTex, roughTex } = createCourtyardStoneTextures(maxAnisotropy);
  albedoTex.repeat.set(28, 28);
  roughTex.repeat.set(28, 28);
  texs.push(albedoTex, roughTex);

  // 180m x 180m 3D Terrain Heightfield
  const floorGeo = new THREE.PlaneGeometry(180, 180, 96, 96);
  floorGeo.rotateX(-Math.PI / 2);
  const posAttr = floorGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const px = posAttr.getX(i);
    const pz = posAttr.getZ(i);
    const py = getCourtyardTerrainElevation(px, pz);
    posAttr.setY(i, py);
  }
  posAttr.needsUpdate = true;
  floorGeo.computeVertexNormals();

  const floorMat = new THREE.MeshStandardMaterial({
    map: albedoTex,
    roughnessMap: roughTex,
    bumpMap: roughTex,
    bumpScale: 0.03,
    roughness: 0.86,
    metalness: 0.06,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);
  geos.push(floorGeo);
  mats.push(floorMat);

  // Central mystical seal inlay
  const ringGeo = new THREE.RingGeometry(2.35, 2.55, 72);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0x1f2430,
    roughness: 0.68,
    metalness: 0.2,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.004;
  ring.receiveShadow = true;
  scene.add(ring);
  geos.push(ringGeo);
  mats.push(ringMat);

  const outerSealGeo = new THREE.RingGeometry(5.8, 6.0, 72);
  const outerSeal = new THREE.Mesh(outerSealGeo, ringMat);
  outerSeal.rotation.x = -Math.PI / 2;
  outerSeal.position.y = 0.003;
  outerSeal.receiveShadow = true;
  scene.add(outerSeal);
  geos.push(outerSealGeo);

  const stoneMatDark = new THREE.MeshStandardMaterial({
    color: 0x161922,
    roughness: 0.88,
    metalness: 0.08,
  });
  const stoneMatTrim = new THREE.MeshStandardMaterial({
    color: 0x222734,
    roughness: 0.76,
    metalness: 0.12,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0x5a3d1c,
    roughness: 0.45,
    metalness: 0.75,
  });
  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xff6214,
    emissive: new THREE.Color(0xff4500),
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffddaa,
    emissive: new THREE.Color(0xff9933),
    emissiveIntensity: 1.2,
    roughness: 0.3,
  });
  mats.push(stoneMatDark, stoneMatTrim, bronzeMat, emberMat, lanternGlowMat);

  // 4 Bronze training braziers around the central sanctum
  const brazierPositions = [
    { x: 4.8, z: 4.8 },
    { x: -4.8, z: 4.8 },
    { x: 4.8, z: -4.8 },
    { x: -4.8, z: -4.8 },
  ];
  for (const bp of brazierPositions) {
    const bGroup = new THREE.Group();
    bGroup.position.set(bp.x, 0, bp.z);

    const baseGeo = new THREE.CylinderGeometry(0.35, 0.45, 0.75, 12);
    const base = new THREE.Mesh(baseGeo, stoneMatDark);
    base.position.y = 0.375;
    base.castShadow = !isSoftwareGl;
    bGroup.add(base);
    geos.push(baseGeo);

    const bowlGeo = new THREE.CylinderGeometry(0.55, 0.28, 0.32, 12);
    const bowl = new THREE.Mesh(bowlGeo, bronzeMat);
    bowl.position.y = 0.88;
    bGroup.add(bowl);
    geos.push(bowlGeo);

    const emberGeo = new THREE.DodecahedronGeometry(0.26, 0);
    const ember = new THREE.Mesh(emberGeo, emberMat);
    ember.position.y = 1.02;
    bGroup.add(ember);
    geos.push(emberGeo);

    const light = new THREE.PointLight(0xff6e1a, 0.65, 6.5, 2.0);
    light.position.y = 1.15;
    bGroup.add(light);

    scene.add(bGroup);
  }

  // 4 Grand flights of stone stairs connecting courtyard to 1.6m terrace at North, South, East, West
  const cardinalAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
  for (const ang of cardinalAngles) {
    const dist = 17.2;
    const stairGroup = new THREE.Group();
    stairGroup.position.set(Math.sin(ang) * dist, 0, Math.cos(ang) * dist);
    stairGroup.rotation.y = ang;

    const numSteps = 6;
    for (let s = 0; s < numSteps; s++) {
      const stepH = 0.28;
      const stepD = 0.85;
      const stepW = 4.2;
      const sGeo = new THREE.BoxGeometry(stepW, stepH, stepD);
      const sMesh = new THREE.Mesh(sGeo, stoneMatTrim);
      sMesh.position.set(0, s * stepH + stepH * 0.5, (s - numSteps * 0.5) * stepD);
      sMesh.castShadow = !isSoftwareGl;
      sMesh.receiveShadow = true;
      stairGroup.add(sMesh);
      geos.push(sGeo);
    }

    // Grand Asian Kamar-Taj Temple Archway framing the stairway top
    const archGroup = new THREE.Group();
    archGroup.position.set(0, 1.6, 2.8);

    const postH = 4.5;
    const postGeo = new THREE.BoxGeometry(0.55, postH, 0.55);
    const postLeft = new THREE.Mesh(postGeo, stoneMatDark);
    postLeft.position.set(-2.4, postH * 0.5, 0);
    postLeft.castShadow = !isSoftwareGl;
    archGroup.add(postLeft);

    const postRight = new THREE.Mesh(postGeo, stoneMatDark);
    postRight.position.set(2.4, postH * 0.5, 0);
    postRight.castShadow = !isSoftwareGl;
    archGroup.add(postRight);
    geos.push(postGeo);

    const beamW = 6.2;
    const beamGeo = new THREE.BoxGeometry(beamW, 0.48, 0.65);
    const beam = new THREE.Mesh(beamGeo, stoneMatTrim);
    beam.position.set(0, postH - 0.24, 0);
    beam.castShadow = !isSoftwareGl;
    archGroup.add(beam);
    geos.push(beamGeo);

    // Flared roof eave
    const roofGeo = new THREE.BoxGeometry(7.2, 0.35, 1.4);
    const roof = new THREE.Mesh(roofGeo, stoneMatDark);
    roof.position.set(0, postH + 0.18, 0);
    roof.castShadow = !isSoftwareGl;
    archGroup.add(roof);
    geos.push(roofGeo);

    stairGroup.add(archGroup);
    scene.add(stairGroup);
  }

  // 16 Carved Terrace Pillars along the promenade (r = 25m)
  const pillarCount = 16;
  for (let i = 0; i < pillarCount; i++) {
    const ang = (i / pillarCount) * Math.PI * 2;
    // Skip spots directly aligning with the 4 stairways
    const modAngle = Math.abs((ang % (Math.PI * 0.5)) - (Math.PI * 0.25));
    if (modAngle > 0.3) {
      const dist = 24.5;
      const px = Math.cos(ang) * dist;
      const pz = Math.sin(ang) * dist;
      const py = getCourtyardTerrainElevation(px, pz);

      const pGroup = new THREE.Group();
      pGroup.position.set(px, py, pz);
      pGroup.rotation.y = -ang;

      const plinthGeo = new THREE.BoxGeometry(1.05, 0.32, 1.05);
      const plinth = new THREE.Mesh(plinthGeo, stoneMatTrim);
      plinth.position.y = 0.16;
      plinth.castShadow = !isSoftwareGl;
      pGroup.add(plinth);
      geos.push(plinthGeo);

      const pH = 3.6;
      const shaftGeo = new THREE.BoxGeometry(0.68, pH, 0.68);
      const shaft = new THREE.Mesh(shaftGeo, stoneMatDark);
      shaft.position.y = 0.32 + pH * 0.5;
      shaft.castShadow = !isSoftwareGl;
      pGroup.add(shaft);
      geos.push(shaftGeo);

      const capGeo = new THREE.BoxGeometry(1.15, 0.36, 1.15);
      const cap = new THREE.Mesh(capGeo, stoneMatTrim);
      cap.position.y = 0.32 + pH + 0.18;
      cap.castShadow = !isSoftwareGl;
      pGroup.add(cap);
      geos.push(capGeo);

      scene.add(pGroup);
    }
  }

  // 8 Stone Lantern Pagodas (Toro lanterns) along the terrace
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.39;
    const dist = 28.5;
    const lx = Math.cos(ang) * dist;
    const lz = Math.sin(ang) * dist;
    const ly = getCourtyardTerrainElevation(lx, lz);

    const lGroup = new THREE.Group();
    lGroup.position.set(lx, ly, lz);

    const lStemGeo = new THREE.CylinderGeometry(0.24, 0.32, 1.1, 8);
    const lStem = new THREE.Mesh(lStemGeo, stoneMatDark);
    lStem.position.y = 0.55;
    lGroup.add(lStem);
    geos.push(lStemGeo);

    const lBoxGeo = new THREE.BoxGeometry(0.55, 0.55, 0.55);
    const lBox = new THREE.Mesh(lBoxGeo, lanternGlowMat);
    lBox.position.y = 1.35;
    lGroup.add(lBox);
    geos.push(lBoxGeo);

    const lRoofGeo = new THREE.ConeGeometry(0.62, 0.42, 4);
    lRoofGeo.rotateY(Math.PI * 0.25);
    const lRoof = new THREE.Mesh(lRoofGeo, stoneMatTrim);
    lRoof.position.y = 1.82;
    lGroup.add(lRoof);
    geos.push(lRoofGeo);

    const lLight = new THREE.PointLight(0xffa844, 0.45, 5.5, 2.0);
    lLight.position.y = 1.35;
    lGroup.add(lLight);

    scene.add(lGroup);
  }

  // Surrounding Himalayan Mountain Crags (r = 45m to 75m)
  const mountainRockMat = new THREE.MeshStandardMaterial({
    color: 0x181c25,
    roughness: 0.92,
    metalness: 0.05,
  });
  const snowRockMat = new THREE.MeshStandardMaterial({
    color: 0x48556d,
    roughness: 0.78,
    metalness: 0.08,
  });
  mats.push(mountainRockMat, snowRockMat);

  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2 + 0.12;
    const dist = 48.0 + (i % 3) * 8.5;
    const mx = Math.cos(ang) * dist;
    const mz = Math.sin(ang) * dist;
    const my = getCourtyardTerrainElevation(mx, mz);

    const mGroup = new THREE.Group();
    mGroup.position.set(mx, my * 0.85, mz);
    mGroup.rotation.y = ang * 1.5;

    const h = 7.5 + (i % 4) * 3.8;
    const rad = 4.2 + (i % 3) * 1.8;
    const mGeo = new THREE.ConeGeometry(rad, h, 6);
    const mMesh = new THREE.Mesh(mGeo, i % 2 === 0 ? snowRockMat : mountainRockMat);
    mMesh.position.y = h * 0.48;
    mMesh.scale.set(1.2, 1.0, 0.9);
    mMesh.castShadow = !isSoftwareGl;
    mMesh.receiveShadow = true;
    mGroup.add(mMesh);
    geos.push(mGeo);

    scene.add(mGroup);
  }

  // 5 Floating Temporal Crystals placed strategically across the expanded sanctum
  const crystalSpots = [
    { x: 0, z: 4.5 },
    { x: 25.5, z: 3.5 },
    { x: -25.5, z: -4.5 },
    { x: 2.0, z: -42.0 },
    { x: 18.0, z: 34.0 },
  ];
  const crystals: FloatingCrystal[] = [];
  for (let i = 0; i < crystalSpots.length; i++) {
    const spot = crystalSpots[i];
    const groundY = getCourtyardTerrainElevation(spot.x, spot.z);
    const mesh = createCrystalMesh();
    const basePos = new THREE.Vector3(spot.x, groundY + 1.35, spot.z);
    mesh.position.copy(basePos);
    scene.add(mesh);
    crystals.push({
      id: 1000 + i,
      mesh,
      worldKind: 'courtyard',
      sceneId: null,
      collected: false,
      basePosition: basePos,
      floatOffset: i * 1.3,
    });
  }

  return {
    kind: 'courtyard',
    label: 'Stone Courtyard',
    scene,
    crystals,
    getTerrainHeight: getCourtyardTerrainElevation,
    walkRadius: 65,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
      for (const c of crystals) {
        c.mesh.geometry.dispose();
        (c.mesh.material as THREE.Material).dispose();
      }
    },
  };
}


export function createNatureDestinationWorld(
  natureScene: NatureScene,
  envTexture: THREE.Texture,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
): PortalWorldHandle {
  const palette = sampleScenePalette(natureScene.canvas);
  const scene = new THREE.Scene();
  scene.background = palette.horizon.clone();
  scene.fog = new THREE.FogExp2(palette.horizon.getHex(), 0.009);
  scene.environment = envTexture;
  scene.environmentIntensity = 0.52;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const hemi = new THREE.HemisphereLight(
    palette.sky.clone().lerp(new THREE.Color(0xffffff), 0.25),
    palette.ground.clone(),
    1.15,
  );
  scene.add(hemi);

  const sunDir = new THREE.DirectionalLight(
    palette.horizon.clone().lerp(new THREE.Color(0xfff4dd), 0.55),
    1.35,
  );
  sunDir.position.set(16, 32, -22);
  if (!isSoftwareGl) {
    sunDir.castShadow = true;
    sunDir.shadow.mapSize.set(1024, 1024);
    sunDir.shadow.camera.near = 1;
    sunDir.shadow.camera.far = 160;
    sunDir.shadow.camera.left = -55;
    sunDir.shadow.camera.right = 55;
    sunDir.shadow.camera.top = 55;
    sunDir.shadow.camera.bottom = -55;
    sunDir.shadow.bias = -0.0004;
  }
  scene.add(sunDir);

  // 360° panoramic sky dome built seamlessly from the nature scene canvas (expanded to 180m radius)
  const panoTex = createNaturePanoramaTexture(natureScene.canvas, palette, maxAnisotropy);
  texs.push(panoTex);
  const skyGeo = new THREE.SphereGeometry(180, 48, 32);
  skyGeo.rotateY(-Math.PI * 0.5);
  const skyMat = new THREE.MeshBasicMaterial({
    map: panoTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -10;
  scene.add(skyDome);
  geos.push(skyGeo);
  mats.push(skyMat);

  // 240m x 240m Grounded 3D Terrain Heightfield
  const { albedoTex, roughTex } = createNatureGroundTextures(
    natureScene.canvas,
    palette.ground,
    maxAnisotropy,
  );
  albedoTex.repeat.set(36, 36);
  roughTex.repeat.set(36, 36);
  texs.push(albedoTex, roughTex);

  const groundGeo = new THREE.PlaneGeometry(240, 240, 120, 120);
  groundGeo.rotateX(-Math.PI / 2);
  const gPosAttr = groundGeo.attributes.position;
  for (let i = 0; i < gPosAttr.count; i++) {
    const px = gPosAttr.getX(i);
    const pz = gPosAttr.getZ(i);
    const py = getNatureTerrainElevation(px, pz);
    gPosAttr.setY(i, py);
  }
  gPosAttr.needsUpdate = true;
  groundGeo.computeVertexNormals();

  const groundMat = new THREE.MeshStandardMaterial({
    map: albedoTex,
    roughnessMap: roughTex,
    bumpMap: roughTex,
    bumpScale: 0.035,
    roughness: 0.82,
    metalness: 0.04,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  scene.add(ground);
  geos.push(groundGeo);
  mats.push(groundMat);

  // PBR materials for procedural foliage, wood bark, rocks, and monoliths
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x3d2719,
    roughness: 0.9,
    metalness: 0.05,
  });
  const pineFoliageTone = palette.ground.clone().lerp(new THREE.Color(0x194320), 0.72);
  const foliageMatA = new THREE.MeshStandardMaterial({
    color: pineFoliageTone,
    roughness: 0.75,
    metalness: 0.08,
  });
  const foliageMatB = new THREE.MeshStandardMaterial({
    color: pineFoliageTone.clone().multiplyScalar(0.85),
    roughness: 0.82,
    metalness: 0.06,
  });

  const rockTone = palette.ground.clone().multiplyScalar(0.72);
  const rockMat = new THREE.MeshStandardMaterial({
    color: rockTone,
    roughness: 0.88,
    metalness: 0.04,
  });
  const mossTone = palette.ground.clone().lerp(palette.horizon, 0.28);
  const mossMat = new THREE.MeshStandardMaterial({
    color: mossTone,
    roughness: 0.92,
    metalness: 0.02,
  });
  const monolithMat = new THREE.MeshStandardMaterial({
    color: 0x242832,
    roughness: 0.82,
    metalness: 0.12,
  });
  mats.push(barkMat, foliageMatA, foliageMatB, rockMat, mossMat, monolithMat);

  // 42 Composite Conifer Pine Trees scattered across rolling meadows and ridges
  for (let i = 0; i < 42; i++) {
    const ang = (i / 42) * Math.PI * 2 + ((i * 13) % 7) * 0.12;
    const dist = 14.5 + ((i * 17) % 72);
    const tx = Math.cos(ang) * dist;
    const tz = Math.sin(ang) * dist;
    const ty = getNatureTerrainElevation(tx, tz);

    const treeGroup = new THREE.Group();
    treeGroup.position.set(tx, ty, tz);
    const scale = 0.82 + ((i * 7) % 5) * 0.14;
    treeGroup.scale.set(scale, scale, scale);
    treeGroup.rotation.y = (i * 1.7) % (Math.PI * 2);

    // Trunk
    const trunkH = 3.2;
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.36, trunkH, 8);
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.position.y = trunkH * 0.5;
    trunk.castShadow = !isSoftwareGl;
    trunk.receiveShadow = true;
    treeGroup.add(trunk);
    geos.push(trunkGeo);

    // 3 Tiers of conical needle foliage
    const tierRadii = [2.2, 1.7, 1.15];
    const tierHeights = [2.1, 1.8, 1.5];
    const tierYOffsets = [2.2, 3.4, 4.4];

    for (let t = 0; t < 3; t++) {
      const coneGeo = new THREE.ConeGeometry(tierRadii[t], tierHeights[t], 7);
      const coneMesh = new THREE.Mesh(coneGeo, t % 2 === 0 ? foliageMatA : foliageMatB);
      coneMesh.position.y = tierYOffsets[t] + tierHeights[t] * 0.5;
      coneMesh.castShadow = !isSoftwareGl;
      coneMesh.receiveShadow = true;
      treeGroup.add(coneMesh);
      geos.push(coneGeo);
    }

    scene.add(treeGroup);
  }

  // 22 Rocky outcrops & faceted boulder formations
  for (let i = 0; i < 22; i++) {
    const ang = (i / 22) * Math.PI * 2 + 0.22;
    const dist = 12.0 + ((i * 19) % 68);
    const bx = Math.cos(ang) * dist;
    const bz = Math.sin(ang) * dist;
    const by = getNatureTerrainElevation(bx, bz);

    const bGroup = new THREE.Group();
    bGroup.position.set(bx, by, bz);
    bGroup.rotation.y = ang * 1.6;

    const baseH = 0.45 + (i % 3) * 0.35;
    const baseGeo = new THREE.DodecahedronGeometry(0.85 + (i % 3) * 0.4, 0);
    baseGeo.scale(1.25, baseH, 0.95);
    const bMesh = new THREE.Mesh(baseGeo, rockMat);
    bMesh.position.y = baseH * 0.38;
    bMesh.castShadow = !isSoftwareGl;
    bMesh.receiveShadow = true;
    bGroup.add(bMesh);
    geos.push(baseGeo);

    if (i % 2 === 0) {
      const capGeo = new THREE.DodecahedronGeometry(0.48, 0);
      capGeo.scale(1.1, 0.52, 1.0);
      const cap = new THREE.Mesh(capGeo, mossMat);
      cap.position.set(0.35, 0.22, 0.28);
      cap.receiveShadow = true;
      bGroup.add(cap);
      geos.push(capGeo);
    }

    scene.add(bGroup);
  }

  // 6 Ancient weathered standing stone monoliths marking scenic crests
  const monolithCoords = [
    { x: 32, z: -18 },
    { x: -38, z: 24 },
    { x: 16, z: 48 },
    { x: -22, z: -46 },
    { x: 55, z: 28 },
    { x: -52, z: -32 },
  ];
  for (let i = 0; i < monolithCoords.length; i++) {
    const mc = monolithCoords[i];
    const my = getNatureTerrainElevation(mc.x, mc.z);

    const mGroup = new THREE.Group();
    mGroup.position.set(mc.x, my, mc.z);
    mGroup.rotation.y = i * 1.1;

    const mBaseGeo = new THREE.BoxGeometry(1.2, 0.35, 1.2);
    const mBase = new THREE.Mesh(mBaseGeo, rockMat);
    mBase.position.y = 0.175;
    mGroup.add(mBase);
    geos.push(mBaseGeo);

    const mH = 3.6 + (i % 3) * 0.8;
    const mShaftGeo = new THREE.CylinderGeometry(0.42, 0.58, mH, 6);
    const mShaft = new THREE.Mesh(mShaftGeo, monolithMat);
    mShaft.position.y = 0.35 + mH * 0.5;
    mShaft.castShadow = !isSoftwareGl;
    mShaft.receiveShadow = true;
    mGroup.add(mShaft);
    geos.push(mShaftGeo);

    scene.add(mGroup);
  }

  // 4 Floating Temporal Crystals across high ridges, viewpoints, and serene groves
  const natureCrystalCoords = [
    { x: 28.0, z: -25.0 },
    { x: -34.0, z: 18.0 },
    { x: 14.0, z: 42.0 },
    { x: -18.0, z: -55.0 },
  ];
  const crystals: FloatingCrystal[] = [];
  for (let i = 0; i < natureCrystalCoords.length; i++) {
    const pt = natureCrystalCoords[i];
    const groundY = getNatureTerrainElevation(pt.x, pt.z);
    const mesh = createCrystalMesh();
    const basePos = new THREE.Vector3(pt.x, groundY + 1.45, pt.z);
    mesh.position.copy(basePos);
    scene.add(mesh);
    crystals.push({
      id: 2000 + i,
      mesh,
      worldKind: 'nature',
      sceneId: natureScene.id,
      collected: false,
      basePosition: basePos,
      floatOffset: i * 2.1,
    });
  }

  return {
    kind: 'nature',
    label: natureScene.label,
    scene,
    crystals,
    getTerrainHeight: getNatureTerrainElevation,
    walkRadius: 95,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
      for (const c of crystals) {
        c.mesh.geometry.dispose();
        (c.mesh.material as THREE.Material).dispose();
      }
    },
  };
}

