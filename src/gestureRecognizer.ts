export interface Point2D {
  x: number;
  y: number;
}

export type CircleTolerance = 'strict' | 'balanced' | 'forgiving';

export interface CircleAnalysis {
  valid: boolean;
  cx: number;
  cy: number;
  radius: number;
  direction: 1 | -1;
}

export interface ProjectedPortalBounds {
  id: number;
  order: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  floorScreenY: number;
}

export interface PendingSlash {
  points: Point2D[];
  portalId: number;
  timestamp: number;
}

export function analyzeCircle(
  points: Point2D[],
  tolerance: CircleTolerance = 'balanced',
): CircleAnalysis {
  const invalid: CircleAnalysis = { valid: false, cx: 0, cy: 0, radius: 0, direction: 1 };
  if (points.length < 10) return invalid;

  const minAspect = tolerance === 'strict' ? 0.58 : tolerance === 'forgiving' ? 0.34 : 0.45;
  const maxStdRatio = tolerance === 'strict' ? 0.26 : tolerance === 'forgiving' ? 0.48 : 0.38;
  const minSweep =
    tolerance === 'strict'
      ? Math.PI * 1.48
      : tolerance === 'forgiving'
        ? Math.PI * 1.05
        : Math.PI * 1.28;
  const minPathFactor = tolerance === 'strict' ? 1.32 : tolerance === 'forgiving' ? 0.96 : 1.15;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let pathLen = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      pathLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    }
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const maxDim = Math.max(width, height);
  const minDim = Math.min(width, height);
  if (maxDim < 56 || minDim < 36) return invalid;

  const aspect = minDim / maxDim;
  if (aspect < minAspect) return invalid;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  let sumR = 0;
  const radii: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const r = Math.hypot(points[i].x - cx, points[i].y - cy);
    radii.push(r);
    sumR += r;
  }
  const avgR = sumR / points.length;
  if (avgR < 28) return invalid;

  let variance = 0;
  for (let i = 0; i < radii.length; i++) {
    const diff = radii[i] - avgR;
    variance += diff * diff;
  }
  const stdDev = Math.sqrt(variance / radii.length);
  if (stdDev / avgR > maxStdRatio) return invalid;

  let totalAngle = 0;
  let prevAngle = Math.atan2(points[0].y - cy, points[0].x - cx);
  for (let i = 1; i < points.length; i++) {
    const a = Math.atan2(points[i].y - cy, points[i].x - cx);
    let delta = a - prevAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    totalAngle += delta;
    prevAngle = a;
  }

  const absSweep = Math.abs(totalAngle);
  if (absSweep < minSweep) return invalid;
  if (pathLen < avgR * Math.PI * minPathFactor) return invalid;

  return {
    valid: true,
    cx,
    cy,
    radius: Math.min(avgR, 260),
    direction: totalAngle >= 0 ? 1 : -1,
  };
}

export interface LiveArcAnalysis {
  active: boolean;
  cx: number;
  cy: number;
  radius: number;
  direction: 1 | -1;
  progress: number;
}

export function analyzeLiveArc(
  points: Point2D[],
  tolerance: CircleTolerance = 'balanced',
): LiveArcAnalysis {
  const inactive: LiveArcAnalysis = {
    active: false,
    cx: 0,
    cy: 0,
    radius: 0,
    direction: 1,
    progress: 0,
  };
  if (points.length < 8) return inactive;

  const maxStdRatio = tolerance === 'strict' ? 0.2 : tolerance === 'forgiving' ? 0.36 : 0.28;
  const minSweep =
    tolerance === 'strict'
      ? Math.PI * 0.56
      : tolerance === 'forgiving'
        ? Math.PI * 0.38
        : Math.PI * 0.48;

  let sumX = 0;
  let sumY = 0;
  let pathLen = 0;
  for (let i = 0; i < points.length; i++) {
    sumX += points[i].x;
    sumY += points[i].y;
    if (i > 0) {
      pathLen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
  }
  if (pathLen < 48) return inactive;

  const n = points.length;
  const meanX = sumX / n;
  const meanY = sumY / n;

  // Kåsa algebraic least-squares circle fit recovers true center/radius even from partial arcs
  let suu = 0;
  let svv = 0;
  let suv = 0;
  let suuu = 0;
  let svvv = 0;
  let suvv = 0;
  let svuu = 0;

  for (let i = 0; i < n; i++) {
    const u = points[i].x - meanX;
    const v = points[i].y - meanY;
    const uu = u * u;
    const vv = v * v;
    suu += uu;
    svv += vv;
    suv += u * v;
    suuu += uu * u;
    svvv += vv * v;
    suvv += u * vv;
    svuu += v * uu;
  }

  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-3) return inactive;

  const a = 0.5 * (suuu + suvv);
  const b = 0.5 * (svvv + svuu);
  const uc = (a * svv - b * suv) / det;
  const vc = (suu * b - suv * a) / det;

  const cx = meanX + uc;
  const cy = meanY + vc;
  const radius = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  if (!Number.isFinite(radius) || radius < 26 || radius > 280) return inactive;

  let sumR = 0;
  const radii: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.hypot(points[i].x - cx, points[i].y - cy);
    radii.push(r);
    sumR += r;
  }
  const avgR = sumR / n;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const diff = radii[i] - avgR;
    variance += diff * diff;
  }
  const stdDev = Math.sqrt(variance / n);
  if (stdDev / avgR > maxStdRatio) return inactive;

  let totalAngle = 0;
  let totalAbsDelta = 0;
  let prevAngle = Math.atan2(points[0].y - cy, points[0].x - cx);
  for (let i = 1; i < n; i++) {
    const ang = Math.atan2(points[i].y - cy, points[i].x - cx);
    let delta = ang - prevAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    totalAngle += delta;
    totalAbsDelta += Math.abs(delta);
    prevAngle = ang;
  }

  const absSweep = Math.abs(totalAngle);
  // Ensure consistent curving direction (rejects straight slashes or sharp X reversals)
  if (absSweep < minSweep || totalAbsDelta < 1e-4 || absSweep / totalAbsDelta < 0.84) {
    return inactive;
  }
  if (pathLen < avgR * 0.78) return inactive;

  const rawProgress = Math.min(1, Math.max(0, (absSweep - Math.PI * 0.45) / (Math.PI * 1.48)));
  const progress = Math.min(1, 0.02 + 0.98 * Math.pow(rawProgress, 2.25));
  return {
    active: true,
    cx,
    cy,
    radius: Math.min(avgR, 260),
    direction: totalAngle >= 0 ? 1 : -1,
    progress,
  };
}

function segmentsIntersect(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): Point2D | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-5) return null;

  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom;
  const u = ((b1.x - a1.x) * day - (b1.y - a1.y) * dax) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: a1.x + t * dax, y: a1.y + t * day };
  }
  return null;
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function strokeAngleDeg(pts: Point2D[]): number {
  if (pts.length < 2) return 0;
  const start = pts[0];
  const end = pts[pts.length - 1];
  return (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
}

function angleDiffDeg(a: number, b: number): number {
  let d = Math.abs(a - b) % 180;
  if (d > 90) d = 180 - d;
  return d;
}

function strokeOverlapsPortal(pts: Point2D[], portal: ProjectedPortalBounds): boolean {
  const effectiveR = Math.max(portal.rx, portal.ry) * 1.28;
  const center: Point2D = {
    x: portal.cx,
    y: Math.min(portal.cy, portal.floorScreenY - Math.min(portal.ry * 0.25, 18)),
  };
  for (let i = 1; i < pts.length; i++) {
    if (
      pointToSegmentDist({ x: portal.cx, y: portal.cy }, pts[i - 1], pts[i]) <= effectiveR ||
      pointToSegmentDist(center, pts[i - 1], pts[i]) <= effectiveR
    ) {
      return true;
    }
  }
  return false;
}

function findPolylineIntersection(s1: Point2D[], s2: Point2D[]): Point2D | null {
  for (let i = 1; i < s1.length; i++) {
    for (let j = 1; j < s2.length; j++) {
      const hit = segmentsIntersect(s1[i - 1], s1[i], s2[j - 1], s2[j]);
      if (hit) return hit;
    }
  }
  return null;
}

function findSelfIntersection(pts: Point2D[]): Point2D | null {
  if (pts.length < 8) return null;
  for (let i = 1; i < pts.length - 4; i++) {
    for (let j = i + 4; j < pts.length; j++) {
      const hit = segmentsIntersect(pts[i - 1], pts[i], pts[j - 1], pts[j]);
      if (hit) return hit;
    }
  }
  return null;
}

function strokeLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

export interface CrossCheckResult {
  closedPortalId: number | null;
  armedSlash: PendingSlash | null;
}

export function evaluateCrossGesture(
  stroke: Point2D[],
  portalsFrontToBack: ProjectedPortalBounds[],
  pendingSlash: PendingSlash | null,
  now: number,
): CrossCheckResult {
  if (stroke.length < 3 || strokeLength(stroke) < 34) {
    return { closedPortalId: null, armedSlash: pendingSlash };
  }

  // 1) Check single-stroke self-intersecting X over a portal
  const selfHit = findSelfIntersection(stroke);
  if (selfHit) {
    for (const p of portalsFrontToBack) {
      const hitDist = Math.hypot(selfHit.x - p.cx, selfHit.y - p.cy);
      if (hitDist <= Math.max(p.rx, p.ry) * 1.3 && strokeOverlapsPortal(stroke, p)) {
        return { closedPortalId: p.id, armedSlash: null };
      }
    }
  }

  // 2) Check second slash completing a two-stroke cross over the armed portal
  if (pendingSlash && now - pendingSlash.timestamp < 2500) {
    const targetPortal = portalsFrontToBack.find((p) => p.id === pendingSlash.portalId);
    if (targetPortal && strokeOverlapsPortal(stroke, targetPortal)) {
      const intersection = findPolylineIntersection(pendingSlash.points, stroke);
      const a1 = strokeAngleDeg(pendingSlash.points);
      const a2 = strokeAngleDeg(stroke);
      const angleBetween = angleDiffDeg(a1, a2);

      if (intersection && angleBetween >= 20) {
        const hitDist = Math.hypot(intersection.x - targetPortal.cx, intersection.y - targetPortal.cy);
        if (hitDist <= Math.max(targetPortal.rx, targetPortal.ry) * 1.45) {
          return { closedPortalId: targetPortal.id, armedSlash: null };
        }
      }

      // Forgiving fallback: crossing angles over the same portal center even if strokes barely miss touching
      if (angleBetween >= 32) {
        return { closedPortalId: targetPortal.id, armedSlash: null };
      }
    }
  }

  // 3) Check if this stroke is a fresh first slash across any portal (frontmost first)
  for (const p of portalsFrontToBack) {
    if (strokeOverlapsPortal(stroke, p)) {
      return {
        closedPortalId: null,
        armedSlash: {
          points: stroke.slice(),
          portalId: p.id,
          timestamp: now,
        },
      };
    }
  }

  return { closedPortalId: null, armedSlash: null };
}

export function evaluateSlashGesture(
  stroke: Point2D[],
  portalsFrontToBack: ProjectedPortalBounds[],
): number | null {
  if (stroke.length < 2 || strokeLength(stroke) < 42) {
    return null;
  }

  for (const p of portalsFrontToBack) {
    if (strokeOverlapsPortal(stroke, p)) {
      return p.id;
    }
  }

  return null;
}

