/**
 * Procedural phantoms, .
 *
 * These are not meant to look like real anatomy; they are meant to be *legible as* imaging
 * so the viewer, attribution and QC surfaces have something honest to operate on. The one
 * property that must be true is that texture heterogeneity tracks the hypoxia latent,
 * because that is the association the Feasibility Scan claims to have found. A reviewer
 * scrolling from a low-hypoxia case to a high one should be able to see the difference.
 */
import { Raster, blendPixel, createRaster, fill, setPixel } from './png';
import { drawText } from './font';
import { Rng } from '../../src/lib/rng';

// ---------- value noise ----------

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Seeded 2D value noise with fractal octaves. Deterministic for a given seed. */
export function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  const rng = new Rng(seed);
  const base = [...Array(256).keys()];
  const shuffled = rng.shuffle(base);
  for (let i = 0; i < 512; i++) perm[i] = shuffled[i & 255];

  const grad = (ix: number, iy: number): number => {
    const h = perm[(perm[ix & 255] + iy) & 255];
    return h / 255 - 0.5;
  };

  const noise2 = (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smoothstep(x - x0);
    const fy = smoothstep(y - y0);
    const a = grad(x0, y0);
    const b = grad(x0 + 1, y0);
    const c = grad(x0, y0 + 1);
    const d = grad(x0 + 1, y0 + 1);
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };

  return (x: number, y: number, octaves: number, lacunarity = 2.1, gain = 0.55): number => {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += noise2(x * freq, y * freq) * amp;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / (norm || 1);
  };
}

// ---------- colormaps ----------

/** Perceptually-ordered heat colormap for attribution overlays. Not 'jet', jet's green
 * band reads as a peak that isn't there, which is exactly the misreading this product
 * is trying to avoid elsewhere. */
export function inferno(t: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0.0, [12, 8, 38]],
    [0.25, [86, 15, 109]],
    [0.5, [161, 42, 92]],
    [0.75, [227, 97, 42]],
    [1.0, [252, 210, 87]],
  ];
  const u = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (u >= t0 && u <= t1) {
      const f = (u - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function viridis(t: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0.0, [68, 1, 84]],
    [0.25, [59, 82, 139]],
    [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]],
    [1.0, [253, 231, 37]],
  ];
  const u = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (u >= t0 && u <= t1) {
      const f = (u - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

// ---------- volumetric phantom ----------

export interface VolumetricOptions {
  size: number;
  seed: number;
  /** 0..1 position through the stack; head and lesion shrink toward the ends */
  slicePosition: number;
  /** the hypoxia latent, standardized, drives texture heterogeneity */
  heterogeneity: number;
  /** lesion size, driven by the proliferation latent */
  lesionScale: number;
  /** overall brightness/contrast character of this site's scanner */
  scannerGain: number;
  /** 'mri' | 'ct' | 'pet', changes the tissue contrast relationships */
  character: 'mri' | 'ct' | 'pet';
  /** where the lesion sits, so it is stable across slices of one case */
  lesionX: number;
  lesionY: number;
}

export interface LesionGeometry {
  cx: number;
  cy: number;
  radius: number;
  headRadiusX: number;
  headRadiusY: number;
}

export function renderVolumetricSlice(opts: VolumetricOptions): { raster: Raster; lesion: LesionGeometry } {
  const { size, seed, slicePosition, heterogeneity, lesionScale, scannerGain, character } = opts;
  const raster = createRaster(size, size);
  fill(raster, [0, 0, 0, 255]);

  const noise = makeNoise(seed);
  const tissueNoise = makeNoise(seed + 977);

  const cx = size / 2;
  const cy = size / 2;

  // Head cross-section shrinks toward the top and bottom of the stack.
  const axial = Math.sin(Math.PI * Math.max(0.06, Math.min(0.94, slicePosition)));
  const headRx = size * 0.36 * axial;
  const headRy = size * 0.42 * axial;

  const lesionR = size * (0.1 + 0.06 * lesionScale) * Math.max(0.4, axial);
  const lx = cx + opts.lesionX * headRx * 0.42;
  const ly = cy + opts.lesionY * headRy * 0.38;

  // Texture granularity: high hypoxia → finer, higher-contrast, more broken-up texture.
  const octaves = Math.round(3 + heterogeneity * 3);
  const textureFreq = 0.06 + heterogeneity * 0.09;
  const textureAmp = 0.3 + heterogeneity * 0.55;

  // Tissue contrast per modality: [white matter, grey matter, CSF, skull]
  const palette =
    character === 'ct'
      ? { wm: 96, gm: 112, csf: 32, skull: 240, scalp: 78 }
      : character === 'pet'
        ? { wm: 46, gm: 66, csf: 18, skull: 30, scalp: 52 }
        : { wm: 148, gm: 112, csf: 34, skull: 62, scalp: 168 };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dxHead = (x - cx) / headRx;
      const dyHead = (y - cy) / headRy;
      const rHead = Math.sqrt(dxHead * dxHead + dyHead * dyHead);

      if (rHead > 1.08) {
        // background: faint acquisition noise so the image doesn't read as vector art
        const bg = 3 + Math.abs(noise(x * 0.25, y * 0.25, 2)) * 12;
        setPixel(raster, x, y, [bg, bg, bg, 255]);
        continue;
      }

      let intensity: number;

      if (rHead > 0.99) {
        intensity = palette.scalp + noise(x * 0.35, y * 0.35, 2) * 26;
      } else if (rHead > 0.92) {
        // skull table, bright on CT, dark on MRI
        intensity = palette.skull + noise(x * 0.3, y * 0.3, 2) * 18;
      } else if (rHead > 0.88) {
        intensity = palette.csf + 14;
      } else {
        // Parenchyma with a gyral pattern: ridged noise near the cortex fading inward.
        const cortical = Math.max(0, (rHead - 0.42) / 0.46);
        const ridge = 1 - Math.abs(tissueNoise(x * 0.075, y * 0.075, 2) * 2.6);
        const gyri = Math.pow(Math.max(0, ridge), 2.2) * cortical;
        const deep = tissueNoise(x * 0.028, y * 0.028, 3) * 26;
        intensity = palette.wm + deep - gyri * (palette.wm - palette.gm) * 1.6;

        // lateral ventricles: two comma shapes either side of midline
        for (const side of [-1, 1]) {
          const vx = (x - (cx + side * size * 0.075)) / (size * 0.052);
          const vy = (y - (cy - size * 0.015)) / (size * 0.13);
          const v = Math.exp(-(vx * vx + vy * vy) * 1.4) * axial;
          intensity = intensity * (1 - v) + palette.csf * v;
        }
      }

      // lesion
      const dxL = x - lx;
      const dyL = y - ly;
      const rLes = Math.sqrt(dxL * dxL + dyL * dyL) / lesionR;
      // irregular margin
      const margin = 1 + noise(x * 0.06, y * 0.06, 3) * (0.3 + heterogeneity * 0.3);
      if (rLes < margin) {
        const edgeFade = Math.min(1, (margin - rLes) / 0.18);
        const texture = noise(x * textureFreq, y * textureFreq, octaves) * 255 * textureAmp;
        const lesionBase = character === 'ct' ? 132 : character === 'pet' ? 205 : 190;
        // enhancing rim, more pronounced at higher hypoxia; necrotic core at the top end
        const rim = Math.exp(-(((rLes / margin - 0.8) / 0.14) ** 2)) * (34 + heterogeneity * 58);
        const necrosis =
          heterogeneity > 0.5 ? Math.max(0, 1 - rLes / (margin * 0.5)) * 90 * (heterogeneity - 0.5) * 2 : 0;
        const lesionValue = lesionBase + texture + rim - necrosis;
        intensity = intensity * (1 - edgeFade) + lesionValue * edgeFade;

        // peritumoral oedema, visible on FLAIR-like contrast
        if (character === 'mri' && rLes > margin * 0.9) {
          intensity += 12;
        }
      } else if (rLes < margin * 1.45 && rHead < 0.88) {
        const halo = 1 - (rLes - margin) / (margin * 0.45);
        intensity += halo * (character === 'mri' ? 26 : 10);
      }

      intensity *= scannerGain;
      const v = Math.max(0, Math.min(255, intensity));
      setPixel(raster, x, y, [v, v, v, 255]);
    }
  }

  return { raster, lesion: { cx: lx, cy: ly, radius: lesionR, headRadiusX: headRx, headRadiusY: headRy } };
}

// ---------- slide phantom ----------

export interface SlideOptions {
  size: number;
  seed: number;
  /** hypoxia latent, drives nuclear crowding and pleomorphism */
  heterogeneity: number;
  /** stain character; varies by site so stain normalization has something to fix */
  stainHue: number;
  /** fraction of the tile that is background glass rather than tissue */
  backgroundFraction: number;
}

export function renderSlideTile(opts: SlideOptions): { raster: Raster; tissueMask: boolean[] } {
  const { size, seed, heterogeneity, stainHue, backgroundFraction } = opts;
  const raster = createRaster(size, size);
  const noise = makeNoise(seed);
  const rng = new Rng(seed + 4211);
  const tissueMask: boolean[] = new Array(size * size).fill(false);

  // tissue region: a soft blob, leaving glass at one corner
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const edge = noise(x * 0.02, y * 0.02, 3) * 0.55;
      const dx = (x / size - 0.5) * 2;
      const dy = (y / size - 0.5) * 2;
      const inTissue = Math.sqrt(dx * dx + dy * dy) + edge < 1.25 - backgroundFraction;

      if (!inTissue) {
        // glass: near-white with a faint scanner cast
        const g = 238 + noise(x * 0.5, y * 0.5, 1) * 14;
        setPixel(raster, x, y, [g, g, g + 2, 255]);
        continue;
      }
      tissueMask[y * size + x] = true;

      // eosinophilic cytoplasm, pink, modulated by the site's stain character
      const c = noise(x * 0.045, y * 0.045, 3);
      const r = 226 + c * 22 - stainHue * 16;
      const g = 168 + c * 26 + stainHue * 6;
      const b = 200 + c * 20 + stainHue * 22;
      setPixel(raster, x, y, [r, g, b, 255]);
    }
  }

  // Stromal bands, collagen sweeps that break the tile up the way real tissue does.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!tissueMask[y * size + x]) continue;
      const band = Math.pow(Math.max(0, 1 - Math.abs(noise(x * 0.018, y * 0.018, 2) * 3.4)), 3);
      if (band > 0.05) blendPixel(raster, x, y, [236, 186, 206], band * 0.5);
    }
  }

  // Haematoxylin-stained nuclei. Density, size variation and hyperchromasia all rise with
  // heterogeneity, so a high-hypoxia case looks more crowded and pleomorphic than a low one.
  const nucleusCount = Math.round(size * size * (0.011 + heterogeneity * 0.013));
  for (let i = 0; i < nucleusCount; i++) {
    const nx = rng.range(0, size);
    const ny = rng.range(0, size);
    if (!tissueMask[Math.floor(ny) * size + Math.floor(nx)]) continue;
    const rr = rng.range(1.7, 2.4 + heterogeneity * 2.6);
    const elongation = rng.range(0.7, 1.45);
    const angle = rng.range(0, Math.PI);
    const darkness = rng.range(0.6, 0.95);
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const reach = Math.ceil(rr * 2 + 2);
    for (let y = Math.floor(ny) - reach; y <= Math.floor(ny) + reach; y++) {
      for (let x = Math.floor(nx) - reach; x <= Math.floor(nx) + reach; x++) {
        const ux = ((x - nx) * ca + (y - ny) * sa) / elongation;
        const uy = (-(x - nx) * sa + (y - ny) * ca) * elongation;
        const d = Math.sqrt(ux * ux + uy * uy) / rr;
        if (d > 1.3) continue;
        // soft edge rather than a hard disc, so nuclei read as cells not pixels
        const a = Math.max(0, Math.min(1, (1.15 - d) / 0.85)) * darkness;
        blendPixel(raster, x, y, [72 - stainHue * 10, 38, 118 + stainHue * 18], a);
      }
    }
  }

  return { raster, tissueMask };
}

// ---------- attribution overlays ----------

export type AttentionTarget = 'lesion' | 'skull_edge' | 'slide_background';

export interface OverlayOptions {
  size: number;
  seed: number;
  target: AttentionTarget;
  lesion?: LesionGeometry;
  /** how tight the attention blob is */
  focus: number;
}

/**
 * Produces an RGBA heatmap with alpha proportional to attention. Three of the generated
 * cases point at the skull edge or the glass rather than the tissue. Those need to exist, because the QC flow has no purpose if there is nothing wrong to find.
 */
export function renderAttributionOverlay(opts: OverlayOptions): Raster {
  const { size, seed, target, lesion, focus } = opts;
  const raster = createRaster(size, size);
  const noise = makeNoise(seed + 13);

  // Where the model "looked".
  const hotspots: { x: number; y: number; r: number; w: number }[] = [];
  if (target === 'lesion' && lesion) {
    hotspots.push({ x: lesion.cx, y: lesion.cy, r: lesion.radius * 1.5, w: 1 });
    hotspots.push({
      x: lesion.cx + lesion.radius * 0.7,
      y: lesion.cy - lesion.radius * 0.5,
      r: lesion.radius * 0.8,
      w: 0.5,
    });
  } else if (target === 'skull_edge' && lesion) {
    // A continuous band of attention on the skull rim, the classic preprocessing
    // artifact, where the model has locked onto the head outline instead of the tumor.
    const steps = 28;
    for (let i = 0; i < steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      hotspots.push({
        x: size / 2 + Math.cos(theta) * lesion.headRadiusX * 0.95,
        y: size / 2 + Math.sin(theta) * lesion.headRadiusY * 0.95,
        r: size * 0.12,
        w: 0.55,
      });
    }
  } else {
    // slide background: attention on the glass in the corner
    hotspots.push({ x: size * 0.14, y: size * 0.14, r: size * 0.26, w: 1 });
    hotspots.push({ x: size * 0.3, y: size * 0.08, r: size * 0.16, w: 0.6 });
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let heat = 0;
      for (const h of hotspots) {
        const d = Math.sqrt((x - h.x) ** 2 + (y - h.y) ** 2) / h.r;
        heat += h.w * Math.exp(-(d * d) * focus);
      }
      heat += noise(x * 0.05, y * 0.05, 3) * 0.22;
      heat = Math.max(0, Math.min(1, heat));
      if (heat < 0.12) continue;
      const [r, g, b] = inferno(heat);
      // alpha ramps so weak attention stays translucent rather than tinting everything
      setPixel(raster, x, y, [r, g, b, Math.round(Math.min(1, (heat - 0.12) / 0.55) * 205)]);
    }
  }

  return raster;
}

// ---------- feature maps ----------

export function renderFeatureMap(size: number, seed: number, depth: 'early' | 'mid' | 'late'): Raster {
  const raster = createRaster(size, size);
  const noise = makeNoise(seed);
  const rng = new Rng(seed + 7);
  const orientation = rng.range(0, Math.PI);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v: number;
      if (depth === 'early') {
        // oriented edge detectors: high-frequency, directional
        const u = x * Math.cos(orientation) + y * Math.sin(orientation);
        v = 0.5 + 0.5 * Math.sin(u * rng.range(0.55, 0.95) * 0.6 + noise(x * 0.2, y * 0.2, 2) * 3);
      } else if (depth === 'mid') {
        // texture/motif detectors: blobby, mid-frequency
        v = 0.5 + noise(x * 0.09, y * 0.09, 3) * 2.2;
      } else {
        // late layers: a few large, sparse regions of response
        v = 0.5 + noise(x * 0.03, y * 0.03, 2) * 3.4;
        v = v > 0.72 ? v : v * 0.35;
      }
      const t = Math.max(0, Math.min(1, v));
      const [r, g, b] = viridis(t);
      setPixel(raster, x, y, [r, g, b, 255]);
    }
  }
  return raster;
}

// ---------- privacy fixtures ----------

/** Burns text into a raster the way a scanner console does: opaque white, top-left. */
export function burnText(raster: Raster, lines: string[], x: number, y: number, scale = 2): void {
  lines.forEach((line, i) => {
    drawText(
      line,
      x,
      y + i * (9 * scale),
      (px, py) => setPixel(raster, px, py, [255, 255, 255, 255]),
      scale,
      1,
    );
  });
}

/** The evidence crop the review UI shows before anyone is allowed to attest. */
export function renderEvidenceCrop(
  width: number,
  height: number,
  seed: number,
  lines: string[],
  style: 'dicom' | 'slide_label',
): Raster {
  const raster = createRaster(width, height);
  const noise = makeNoise(seed);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (style === 'dicom') {
        const v = 6 + Math.abs(noise(x * 0.12, y * 0.12, 2)) * 26;
        setPixel(raster, x, y, [v, v, v, 255]);
      } else {
        const v = 224 + noise(x * 0.08, y * 0.08, 2) * 26;
        setPixel(raster, x, y, [v, v - 6, v - 18, 255]);
      }
    }
  }

  const scale = 2;
  lines.forEach((line, i) => {
    drawText(
      line,
      8,
      10 + i * (GLYPH_LINE * scale),
      (px, py) =>
        setPixel(raster, px, py, style === 'dicom' ? [244, 244, 244, 255] : [28, 22, 20, 255]),
      scale,
      1,
    );
  });

  return raster;
}

const GLYPH_LINE = 10;
