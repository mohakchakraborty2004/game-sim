import { ROLE_DEFAULT_COLORS, type Point2D, type SurfaceSegment } from '../../../shared/types';
import { simplifyPolyline } from '../../../shared/geometry';

export interface ContourExtractionOptions {
  maxContours?: number;
  minSpanRatio?: number;
  accentColor?: string;
}

interface RawContour {
  points: Point2D[];
  minX: number;
  maxX: number;
  avgY: number;
  score: number;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Pure pixel-buffer edge/contour detector for converting real-world photos
 * (e.g. a coke can on a desk, shelves, books, furniture edges) into walkable
 * normalized SurfaceSegments.
 *
 * Pipeline:
 *   1. Luminance conversion + 3x3 Gaussian denoise
 *   2. Sobel gradient emphasizing horizontal & moderately sloped walkable edges
 *   3. Adaptive contrast threshold + vertical non-maximum ridge thinning
 *   4. Left-to-right contour chaining with 1px gap bridging
 *   5. Dominance ranking + near-parallel deduplication + RDP simplification
 */
export function extractContoursFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: ContourExtractionOptions = {},
): SurfaceSegment[] {
  if (width < 12 || height < 12 || data.length < width * height * 4) {
    return [];
  }

  const maxContours = options.maxContours ?? 14;
  const minSpanRatio = options.minSpanRatio ?? 0.065;
  const accentColor = options.accentColor ?? ROLE_DEFAULT_COLORS.platform;

  const size = width * height;
  const gray = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const o = i * 4;
    gray[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }

  // 3x3 Gaussian blur to suppress camera grain / surface texture
  const blurred = new Float32Array(size);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      blurred[row + x] =
        (gray[row - width + x - 1] +
          2 * gray[row - width + x] +
          gray[row - width + x + 1] +
          2 * gray[row + x - 1] +
          4 * gray[row + x] +
          2 * gray[row + x + 1] +
          gray[row + width + x - 1] +
          2 * gray[row + width + x] +
          gray[row + width + x + 1]) /
        16;
    }
  }

  // Sobel gradient focusing on horizontal and moderately sloped walkable ridges (|gy| >= 0.68 * |gx|)
  const walkableMag = new Float32Array(size);
  const borderX = Math.max(2, Math.round(width * 0.03));
  const borderY = Math.max(2, Math.round(height * 0.05));
  const bottomLimit = height - Math.max(3, Math.round(height * 0.04));

  let sum = 0;
  let sumSq = 0;
  let totalPixels = 0;

  for (let y = borderY; y < bottomLimit; y++) {
    const row = y * width;
    for (let x = borderX; x < width - borderX; x++) {
      const tl = blurred[row - width + x - 1];
      const tc = blurred[row - width + x];
      const tr = blurred[row - width + x + 1];
      const ml = blurred[row + x - 1];
      const mr = blurred[row + x + 1];
      const bl = blurred[row + width + x - 1];
      const bc = blurred[row + width + x];
      const br = blurred[row + width + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const absGx = Math.abs(gx);
      const absGy = Math.abs(gy);

      totalPixels += 1;
      // Walkable edge check: predominantly vertical gradient => horizontal/sloped contour
      if (absGy >= 0.68 * absGx) {
        const mag = Math.hypot(gx, gy) * 0.25; // scale into ~0..255 range
        walkableMag[row + x] = mag;
        sum += mag;
        sumSq += mag * mag;
      }
    }
  }

  if (totalPixels === 0 || sum <= 0) return [];

  const mean = sum / totalPixels;
  const variance = Math.max(0, sumSq / totalPixels - mean * mean);
  const stdDev = Math.sqrt(variance);
  const threshold = Math.max(18, Math.min(48, mean + 1.15 * stdDev));

  // Vertical 1D non-maximum suppression to thin edges into crisp 1px walkable ridges
  const ridge = new Uint8Array(size);
  for (let y = borderY + 1; y < bottomLimit - 1; y++) {
    const row = y * width;
    for (let x = borderX; x < width - borderX; x++) {
      const m = walkableMag[row + x];
      if (m < threshold) continue;
      if (m >= walkableMag[row - width + x] && m > walkableMag[row + width + x]) {
        ridge[row + x] = 1;
      }
    }
  }

  // Chain adjacent ridge pixels left-to-right into continuous contours
  const visited = new Uint8Array(size);
  const minSpanPx = Math.max(7, Math.round(width * minSpanRatio));
  const rawContours: RawContour[] = [];

  for (let x = borderX; x < width - borderX; x++) {
    for (let y = borderY + 1; y < bottomLimit - 1; y++) {
      const startIdx = y * width + x;
      if (!ridge[startIdx] || visited[startIdx]) continue;

      const chain: Array<{ x: number; y: number; mag: number }> = [];
      let cx = x;
      let cy = y;
      visited[startIdx] = 1;
      chain.push({ x: cx, y: cy, mag: walkableMag[startIdx] });

      while (cx < width - borderX - 1) {
        let nextX = -1;
        let nextY = -1;
        let bestMag = -1;

        // Check immediate next column (dy in -1, 0, +1)
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < borderY || ny >= bottomLimit) continue;
          const idx = ny * width + (cx + 1);
          if (ridge[idx] && !visited[idx] && walkableMag[idx] > bestMag) {
            bestMag = walkableMag[idx];
            nextX = cx + 1;
            nextY = ny;
          }
        }

        // Allow bridging a 1px gap when tracing noisy photo edges
        if (nextX === -1 && cx + 2 < width - borderX) {
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < borderY || ny >= bottomLimit) continue;
            const idx = ny * width + (cx + 2);
            if (ridge[idx] && !visited[idx] && walkableMag[idx] > bestMag) {
              bestMag = walkableMag[idx];
              nextX = cx + 2;
              nextY = ny;
            }
          }
        }

        if (nextX === -1) break;
        visited[nextY * width + nextX] = 1;
        cx = nextX;
        cy = nextY;
        chain.push({ x: cx, y: cy, mag: bestMag });
      }

      const spanPx = chain[chain.length - 1].x - chain[0].x;
      if (spanPx < minSpanPx || chain.length < 4) continue;

      let totalMag = 0;
      let ySum = 0;
      const normPts: Point2D[] = [];
      for (const pt of chain) {
        totalMag += pt.mag;
        ySum += pt.y / height;
        normPts.push({
          x: round4(pt.x / width),
          y: round4(pt.y / height),
        });
      }

      const avgMag = totalMag / chain.length;
      const minXNorm = normPts[0].x;
      const maxXNorm = normPts[normPts.length - 1].x;
      rawContours.push({
        points: normPts,
        minX: minXNorm,
        maxX: maxXNorm,
        avgY: ySum / chain.length,
        score: (maxXNorm - minXNorm) * avgMag,
      });
    }
  }

  // Rank by strength * span and suppress near-duplicate parallel edges
  rawContours.sort((a, b) => b.score - a.score);
  const selected: RawContour[] = [];

  for (const cand of rawContours) {
    if (selected.length >= maxContours) break;
    const candSpan = Math.max(0.01, cand.maxX - cand.minX);
    const isDuplicate = selected.some((existing) => {
      if (Math.abs(existing.avgY - cand.avgY) > 0.055) return false;
      const overlap = Math.min(existing.maxX, cand.maxX) - Math.max(existing.minX, cand.minX);
      return overlap > candSpan * 0.6;
    });
    if (!isDuplicate) {
      selected.push(cand);
    }
  }

  // Convert selected contours into simplified SurfaceSegments
  const surfaces: SurfaceSegment[] = [];
  selected.forEach((contour, cIdx) => {
    const simplified = simplifyPolyline(contour.points, 0.01);
    for (let i = 0; i < simplified.length - 1; i++) {
      const a = simplified[i];
      const b = simplified[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.015) continue;
      surfaces.push({
        id: `photo_contour_${cIdx + 1}_${i}`,
        x1: round4(a.x),
        y1: round4(a.y),
        x2: round4(b.x),
        y2: round4(b.y),
        thickness: 0.018,
        color: accentColor,
        source: 'contour',
        kind: 'solid',
        strokeId: `photo_contour_${cIdx + 1}`,
      });
    }
  });

  return surfaces;
}

/**
 * Loads a photo data URL onto a downscaled offscreen canvas and extracts
 * dominant horizontal/sloped edges into walkable SurfaceSegments.
 * Gracefully returns [] if image/canvas decoding is unavailable.
 */
export function extractPhotoContours(
  imageDataUrl: string,
  options: ContourExtractionOptions = {},
): Promise<SurfaceSegment[]> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve([]);
      return;
    }

    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 960;
        const natH = img.naturalHeight || 540;
        const targetW = 160;
        const targetH = Math.max(64, Math.min(140, Math.round((targetW * natH) / Math.max(1, natW))));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve([]);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const imageData = ctx.getImageData(0, 0, targetW, targetH);
        resolve(extractContoursFromRgba(imageData.data, targetW, targetH, options));
      } catch {
        resolve([]);
      }
    };
    img.onerror = () => resolve([]);
    img.src = imageDataUrl;
  });
}
