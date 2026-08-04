/**
 * Image asset generation, .
 *
 * Writes to public/img/. Deterministic under SYNTH_SEED, so a rebuild produces byte-stable
 * assets and the QC story stays pinned to the same cases.
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { encodePng, Raster } from './lib/png';
import {
  renderVolumetricSlice,
  renderSlideTile,
  renderAttributionOverlay,
  renderFeatureMap,
  renderEvidenceCrop,
  burnText,
  type AttentionTarget,
} from './lib/phantom';
import { generateCohort, attributionCases, SITES, SYNTH_SEED, privacyFixtures } from '../src/lib/synth';
import { hashString, Rng } from '../src/lib/rng';
import type { ModalityId } from '../src/types/domain';

const ROOT = join(import.meta.dirname, '..');
const IMG = join(ROOT, 'public', 'img');

const CASE_SIZE = 192;
const PREVIEW_SIZE = 96;
const FEATURE_SIZE = 56;

function write(rel: string, raster: Raster) {
  const full = join(IMG, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, encodePng(raster));
}

/** Standardized latent → 0..1, for driving render parameters. */
const squash = (z: number) => 1 / (1 + Math.exp(-z * 0.9));

const SITE_SCANNER_GAIN: Record<string, number> = {
  'SITE-A': 1.0,
  'SITE-B': 0.88,
  'SITE-C': 1.12,
  'SITE-D': 0.79,
};

const SITE_STAIN_HUE: Record<string, number> = {
  'SITE-A': 0.0,
  'SITE-B': 0.55,
  'SITE-C': -0.4,
  'SITE-D': 0.85,
};

const VOLUMETRIC: ModalityId[] = ['mri', 'ct', 'pet'];
const SLIDE: ModalityId[] = ['he', 'ihc', 'special_stain', 'wsi'];

console.log('clearing public/img …');
rmSync(IMG, { recursive: true, force: true });
mkdirSync(IMG, { recursive: true });

const cohort = generateCohort();
let fileCount = 0;

// ---------------------------------------------------------------- previews
// A small pool of thumbnails; studies map onto them by hash. Rendering 969 unique
// previews would add nothing a reviewer can perceive and a lot of repo weight.

console.log('rendering previews …');
for (const modalityId of [...VOLUMETRIC, ...SLIDE]) {
  for (let variant = 0; variant < 12; variant++) {
    const seed = hashString(`${modalityId}:${variant}`) % 100000;
    const rng = new Rng(seed);
    const het = rng.uniform();
    let raster: Raster;

    if (VOLUMETRIC.includes(modalityId)) {
      raster = renderVolumetricSlice({
        size: PREVIEW_SIZE,
        seed,
        slicePosition: 0.5,
        heterogeneity: het,
        lesionScale: rng.uniform(),
        scannerGain: rng.range(0.85, 1.12),
        character: modalityId as 'mri' | 'ct' | 'pet',
        lesionX: rng.range(-0.6, 0.6),
        lesionY: rng.range(-0.5, 0.5),
      }).raster;
    } else {
      raster = renderSlideTile({
        size: PREVIEW_SIZE,
        seed,
        heterogeneity: het,
        stainHue: rng.range(-0.5, 0.9),
        backgroundFraction: rng.range(0.0, 0.25),
      }).raster;
    }
    write(`preview/${modalityId}_${variant}.png`, raster);
    fileCount++;
  }
}

// ---------------------------------------------------------------- attribution cases

console.log('rendering attribution cases …');
const cases = attributionCases(cohort);
const bySampleId = new Map(cohort.samples.map((s) => [s.sampleId, s]));

const caseManifest: {
  sampleId: string;
  modality: ModalityId;
  frames: number;
  attentionOnTissue: boolean;
  attentionTarget: AttentionTarget;
  baseUrls: string[];
  overlayUrls: string[];
}[] = [];

for (const c of cases) {
  const sample = bySampleId.get(c.sampleId);
  if (!sample) continue;
  const het = squash(sample.hypoxia);
  const lesionScale = squash(sample.proliferation);
  const seed = hashString(c.sampleId) % 100000;
  const rng = new Rng(seed + 3);
  const lesionX = rng.range(-0.55, 0.55);
  const lesionY = rng.range(-0.45, 0.45);

  const isVolumetric = VOLUMETRIC.includes(c.modality);
  const attentionTarget: AttentionTarget = c.attentionOnTissue
    ? 'lesion'
    : isVolumetric
      ? 'skull_edge'
      : 'slide_background';

  const baseUrls: string[] = [];
  const overlayUrls: string[] = [];

  for (let f = 0; f < c.frames; f++) {
    const baseRel = `cases/${c.sampleId}/base_${String(f).padStart(2, '0')}.png`;
    const overlayRel = `cases/${c.sampleId}/overlay_${String(f).padStart(2, '0')}.png`;

    if (isVolumetric) {
      const { raster, lesion } = renderVolumetricSlice({
        size: CASE_SIZE,
        seed,
        slicePosition: (f + 0.5) / c.frames,
        heterogeneity: het,
        lesionScale,
        scannerGain: SITE_SCANNER_GAIN[sample.site],
        character: c.modality as 'mri' | 'ct' | 'pet',
        lesionX,
        lesionY,
      });
      write(baseRel, raster);
      write(
        overlayRel,
        renderAttributionOverlay({
          size: CASE_SIZE,
          seed: seed + f * 17,
          target: attentionTarget,
          lesion,
          focus: 2.4,
        }),
      );
    } else {
      const { raster } = renderSlideTile({
        size: CASE_SIZE,
        seed: seed + f * 101,
        heterogeneity: het,
        stainHue: SITE_STAIN_HUE[sample.site],
        backgroundFraction: attentionTarget === 'slide_background' ? 0.35 : 0.06,
      });
      write(baseRel, raster);
      write(
        overlayRel,
        renderAttributionOverlay({
          size: CASE_SIZE,
          seed: seed + f * 29,
          target: attentionTarget,
          lesion: { cx: CASE_SIZE / 2, cy: CASE_SIZE / 2, radius: CASE_SIZE * 0.22, headRadiusX: CASE_SIZE * 0.4, headRadiusY: CASE_SIZE * 0.4 },
          focus: 2.0,
        }),
      );
    }
    baseUrls.push(`/img/${baseRel}`);
    overlayUrls.push(`/img/${overlayRel}`);
    fileCount += 2;
  }

  caseManifest.push({
    sampleId: c.sampleId,
    modality: c.modality,
    frames: c.frames,
    attentionOnTissue: c.attentionOnTissue,
    attentionTarget,
    baseUrls,
    overlayUrls,
  });
}

// ---------------------------------------------------------------- feature maps

console.log('rendering feature maps …');
const featureManifest: { depth: string; layerLabel: string; channelUrls: string[] }[] = [];
const depths: { depth: 'early' | 'mid' | 'late'; label: string }[] = [
  { depth: 'early', label: 'conv1 (early)' },
  { depth: 'mid', label: 'layer2 (mid)' },
  { depth: 'late', label: 'layer4 (late)' },
];
for (const { depth, label } of depths) {
  const urls: string[] = [];
  for (let ch = 0; ch < 16; ch++) {
    const rel = `features/${depth}_${String(ch).padStart(2, '0')}.png`;
    write(rel, renderFeatureMap(FEATURE_SIZE, hashString(`${depth}:${ch}`) % 100000, depth));
    urls.push(`/img/${rel}`);
    fileCount++;
  }
  featureManifest.push({ depth, layerLabel: label, channelUrls: urls });
}

// ---------------------------------------------------------------- privacy evidence

console.log('rendering privacy evidence crops …');
const evidenceCrops: Record<string, { lines: string[]; style: 'dicom' | 'slide_label'; w: number; h: number }> = {
  burned_in_1: {
    lines: ['DOE^JANE MRN 4417792', '2019-04-11 ST AUBIN MR'],
    style: 'dicom',
    w: 320,
    h: 64,
  },
  burned_in_2: {
    lines: ['ACC 2019-77412', 'ST AUBIN NUC MED'],
    style: 'dicom',
    w: 300,
    h: 64,
  },
  burned_in_3: {
    lines: ['S19-4?8? ILLEGIBLE'],
    style: 'slide_label',
    w: 300,
    h: 44,
  },
  slide_label_1: {
    lines: ['HARLAND, T.', 'S19-4471 04/22/19'],
    style: 'slide_label',
    w: 320,
    h: 64,
  },
};

for (const [key, cfg] of Object.entries(evidenceCrops)) {
  write(
    `evidence/${key}.png`,
    renderEvidenceCrop(cfg.w, cfg.h, hashString(key) % 100000, cfg.lines, cfg.style),
  );
  fileCount++;
}

// A full quarantined slice with the PHI actually burned in, so the reviewer can see the
// text in context and not only as a crop.
console.log('rendering quarantined study previews …');
for (const fixture of privacyFixtures()) {
  const burned = fixture.problems.find((p) => p.check === 'burned_in_text');
  if (!burned) continue;
  const seed = hashString(fixture.fileName) % 100000;
  const isVolumetric = VOLUMETRIC.includes(fixture.modality);
  const raster = isVolumetric
    ? renderVolumetricSlice({
        size: 160,
        seed,
        slicePosition: 0.5,
        heterogeneity: 0.5,
        lesionScale: 0.5,
        scannerGain: 1,
        character: fixture.modality as 'mri' | 'ct' | 'pet',
        lesionX: 0.2,
        lesionY: -0.1,
      }).raster
    : renderSlideTile({ size: 160, seed, heterogeneity: 0.5, stainHue: 0.2, backgroundFraction: 0.1 }).raster;

  const text = burned.evidence.find((e) => e.startsWith('OCR')) ?? 'PHI DETECTED';
  const payload = text.replace(/^OCR[^"]*"/, '').replace(/"$/, '').slice(0, 22);
  burnText(raster, [payload], 5, 6, 1);
  write(`quarantine/${fixture.sampleId}.png`, raster);
  fileCount++;
}

// ---------------------------------------------------------------- manifest

mkdirSync(join(ROOT, 'public', 'data'), { recursive: true });
writeFileSync(
  join(ROOT, 'public', 'data', 'image-manifest.json'),
  JSON.stringify(
    {
      generatedAt: new Date(0).toISOString(),
      seed: SYNTH_SEED,
      caseSize: CASE_SIZE,
      cases: caseManifest,
      featureMaps: featureManifest,
      evidence: Object.fromEntries(Object.keys(evidenceCrops).map((k) => [k, `/img/evidence/${k}.png`])),
      sites: SITES.map((s) => s.id),
    },
    null,
    2,
  ),
);

console.log(`\nwrote ${fileCount} PNGs + image-manifest.json`);
console.log(`attribution cases: ${caseManifest.length}, of which ${caseManifest.filter((c) => !c.attentionOnTissue).length} have attention off-tissue`);
