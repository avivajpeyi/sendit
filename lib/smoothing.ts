import type { Landmark, PoseFrame } from "./types";

/**
 * Streaming exponential-moving-average smoother for pose landmarks.
 *
 * MediaPipe landmarks jitter noticeably frame-to-frame, especially on
 * partially occluded limbs (a hand tucked behind a hold). We smooth each
 * landmark independently and skip the update entirely when confidence drops
 * below `minVisibility`, so a brief occlusion holds the last good position
 * instead of snapping toward a garbage detection.
 */
export class LandmarkEmaSmoother {
  private state: Landmark[] | null = null;

  constructor(
    private readonly alpha = 0.35,
    private readonly minVisibility = 0.3,
  ) {}

  reset(): void {
    this.state = null;
  }

  smooth(frame: PoseFrame): PoseFrame {
    if (!this.state) {
      this.state = frame.landmarks.map((lm) => ({ ...lm }));
      return { timestampMs: frame.timestampMs, landmarks: this.state.map((lm) => ({ ...lm })) };
    }

    const smoothed: Landmark[] = frame.landmarks.map((lm, i) => {
      const prev = this.state![i];
      if (!prev) return lm;
      if (lm.visibility < this.minVisibility) {
        // Not confident this frame: keep previous position, but let
        // visibility itself track so downstream code can see the drop.
        return { ...prev, visibility: lm.visibility };
      }
      const a = this.alpha;
      return {
        x: prev.x + a * (lm.x - prev.x),
        y: prev.y + a * (lm.y - prev.y),
        z: prev.z + a * (lm.z - prev.z),
        visibility: lm.visibility,
      };
    });

    this.state = smoothed;
    return { timestampMs: frame.timestampMs, landmarks: smoothed };
  }
}

/**
 * Offline Savitzky-Golay smoothing for a scalar time series (e.g. a CoM
 * trajectory component or a velocity curve computed after the full pass).
 * Unlike EMA this has zero phase lag, which matters when we later look for
 * precise velocity zero-crossings during crux detection.
 *
 * windowSize must be odd and >= polyOrder + 2.
 */
export function savitzkyGolaySmooth(
  values: number[],
  windowSize = 7,
  polyOrder = 2,
): number[] {
  if (windowSize % 2 === 0) throw new Error("windowSize must be odd");
  if (windowSize < polyOrder + 2) {
    throw new Error("windowSize must be >= polyOrder + 2");
  }
  const half = Math.floor(windowSize / 2);
  const coeffs = savitzkyGolayCoefficients(windowSize, polyOrder);

  return values.map((_, i) => {
    let acc = 0;
    for (let k = -half; k <= half; k++) {
      const idx = clampIndex(i + k, values.length);
      acc += coeffs[k + half] * values[idx];
    }
    return acc;
  });
}

function clampIndex(i: number, length: number): number {
  return Math.min(length - 1, Math.max(0, i));
}

// Solves for the central-point smoothing coefficients of a Savitzky-Golay
// filter by least-squares fitting a degree-`polyOrder` polynomial over a
// window of `windowSize` equally spaced points, then evaluating that
// polynomial (and only it) at the center. Coefficients are cached per
// (windowSize, polyOrder) pair since callers reuse the same filter shape
// across an entire trajectory.
const coefficientCache = new Map<string, number[]>();

function savitzkyGolayCoefficients(windowSize: number, polyOrder: number): number[] {
  const cacheKey = `${windowSize}:${polyOrder}`;
  const cached = coefficientCache.get(cacheKey);
  if (cached) return cached;

  const half = Math.floor(windowSize / 2);
  // Design matrix J: rows are window offsets -half..half, columns are powers 0..polyOrder
  const J: number[][] = [];
  for (let i = -half; i <= half; i++) {
    const row: number[] = [];
    for (let p = 0; p <= polyOrder; p++) row.push(i ** p);
    J.push(row);
  }

  // Normal equations: (J^T J) c = J^T y  =>  coefficients = (J^T J)^-1 J^T, we only need row for the center sample
  const JtJ = multiplyTranspose(J, J); // (polyOrder+1) x (polyOrder+1)
  const JtJInv = invertMatrix(JtJ);

  // (J^T J)^-1 J^T is (polyOrder+1) x windowSize; the smoothing weights for
  // the center point come from evaluating the fitted polynomial at x=0,
  // which picks out row 0 of that pseudo-inverse (since x^0 term dominates).
  const pseudoInverseRow0: number[] = new Array(windowSize).fill(0);
  for (let col = 0; col < windowSize; col++) {
    let sum = 0;
    for (let k = 0; k <= polyOrder; k++) {
      sum += JtJInv[0][k] * J[col][k];
    }
    pseudoInverseRow0[col] = sum;
  }

  coefficientCache.set(cacheKey, pseudoInverseRow0);
  return pseudoInverseRow0;
}

function multiplyTranspose(a: number[][], b: number[][]): number[][] {
  const cols = a[0].length;
  const rows = a.length;
  const result: number[][] = Array.from({ length: cols }, () => new Array(cols).fill(0));
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let r = 0; r < rows; r++) sum += a[r][i] * b[r][j];
      result[i][j] = sum;
    }
  }
  return result;
}

function invertMatrix(m: number[][]): number[][] {
  const n = m.length;
  const aug = m.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivotRow][col])) pivotRow = r;
    }
    [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];

    const pivot = aug[col][col];
    if (Math.abs(pivot) < 1e-12) throw new Error("Singular matrix in Savitzky-Golay setup");
    for (let c = 0; c < 2 * n; c++) aug[col][c] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let c = 0; c < 2 * n; c++) aug[r][c] -= factor * aug[col][c];
    }
  }

  return aug.map((row) => row.slice(n));
}
