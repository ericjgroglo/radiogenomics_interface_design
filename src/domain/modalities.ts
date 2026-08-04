/**
 * Modality registry, .
 *
 * Adding a modality is adding an entry here. a hardcoded modality string in a screen
 * is a bug. Screens ask this registry for labels, colors, viewers, channels, checks and
 * encoder compatibility.
 */
import type {
  EncoderId,
  ModalityClass,
  ModalityId,
  ModalityProfile,
  PreprocessingStep,
} from '@/types/domain';

const step = (
  id: PreprocessingStep['id'],
  label: string,
  required = false,
  params?: PreprocessingStep['params'],
): PreprocessingStep => ({ id, label, required, params });

export const MODALITY_REGISTRY: Record<ModalityId, ModalityProfile> = {
  mri: {
    id: 'mri',
    label: 'MRI',
    klass: 'volumetric',
    channels: ['T1', 'T1CE', 'T2', 'FLAIR'],
    defaultPreprocessing: [
      step('resample_iso', 'Resample to 1mm isotropic', true, { spacing: 1 }),
      step('n4_bias_correction', 'N4 bias field correction', true),
      step('register_to_t1', 'Register channels to T1', true),
      step('skull_strip', 'Skull strip'),
      step('zscore_intensity', 'Z-score intensity within mask', true),
    ],
    compatibleEncoders: ['radiomics_handcrafted', 'resnet3d', 'vit2d', 'user_model'],
    viewer: 'slice_scroll',
    notes:
      'Multi-sequence volumetric. Intensity is not quantitative across scanners, so per-study normalization is required, not optional.',
    colorVar: '--modality-mri',
    glyph: 'MR',
    deidentChecks: ['header_phi', 'private_tags', 'burned_in_text', 'face_removal', 'date_shift', 'id_mapping'],
  },
  ct: {
    id: 'ct',
    label: 'CT',
    klass: 'volumetric',
    channels: ['non-contrast', 'arterial', 'venous'],
    defaultPreprocessing: [
      step('resample_iso', 'Resample to 1mm isotropic', true, { spacing: 1 }),
      step('window_level', 'Apply window/level', true, { window: 400, level: 40 }),
      step('skull_strip', 'Skull strip'),
    ],
    compatibleEncoders: ['radiomics_handcrafted', 'resnet3d', 'vit2d', 'user_model'],
    viewer: 'slice_scroll',
    notes:
      'Hounsfield units are quantitative, so intensity normalization is a window choice rather than a rescale.',
    colorVar: '--modality-ct',
    glyph: 'CT',
    deidentChecks: ['header_phi', 'private_tags', 'burned_in_text', 'face_removal', 'date_shift', 'id_mapping'],
  },
  pet: {
    id: 'pet',
    label: 'PET',
    klass: 'volumetric',
    channels: ['FDG', 'FET'],
    defaultPreprocessing: [
      step('resample_iso', 'Resample to 2mm isotropic', true, { spacing: 2 }),
      step('suv_normalize', 'SUV normalization (body weight)', true),
      step('register_to_t1', 'Register to anatomical reference', true),
    ],
    compatibleEncoders: ['radiomics_handcrafted', 'resnet3d', 'user_model'],
    viewer: 'slice_scroll',
    notes:
      'Low spatial resolution, high functional contrast. SUV depends on uptake time and body weight, both of which must be present in the header.',
    colorVar: '--modality-pet',
    glyph: 'PT',
    deidentChecks: ['header_phi', 'private_tags', 'burned_in_text', 'date_shift', 'id_mapping'],
  },
  he: {
    id: 'he',
    label: 'H&E',
    klass: 'slide',
    channels: ['brightfield'],
    defaultPreprocessing: [
      step('stain_normalize_macenko', 'Stain normalization (Macenko)', true),
      step('tissue_mask', 'Tissue mask (Otsu on optical density)', true),
      step('tile_extract', 'Extract tiles', true, { tile: 256, magnification: '20x' }),
    ],
    compatibleEncoders: ['radiomics_handcrafted', 'vit2d', 'wsi_mil', 'stain_aware_cnn', 'user_model'],
    viewer: 'tile_mosaic',
    notes:
      'Stain intensity varies by lab, batch and scanner. Without normalization a model can learn the laboratory instead of the biology.',
    colorVar: '--modality-slide',
    glyph: 'HE',
    deidentChecks: ['slide_label_strip', 'burned_in_text', 'date_shift', 'id_mapping'],
  },
  ihc: {
    id: 'ihc',
    label: 'IHC',
    klass: 'slide',
    channels: ['Ki67', 'GFAP', 'CD68', 'p53'],
    defaultPreprocessing: [
      step('stain_normalize_macenko', 'Stain normalization (Macenko)', true),
      step('tissue_mask', 'Tissue mask', true),
      step('tile_extract', 'Extract tiles', true, { tile: 256, magnification: '20x' }),
    ],
    compatibleEncoders: ['radiomics_handcrafted', 'vit2d', 'wsi_mil', 'stain_aware_cnn', 'user_model'],
    viewer: 'tile_mosaic',
    notes:
      'Marker-specific chromogen. Quantification depends on antibody clone and protocol, so cross-site pooling needs an explicit caveat.',
    colorVar: '--modality-slide',
    glyph: 'IH',
    deidentChecks: ['slide_label_strip', 'burned_in_text', 'date_shift', 'id_mapping'],
  },
  special_stain: {
    id: 'special_stain',
    label: 'Special stain',
    klass: 'slide',
    channels: ['reticulin', 'trichrome', 'PAS'],
    defaultPreprocessing: [
      step('stain_normalize_macenko', 'Stain normalization (Macenko)', true),
      step('tissue_mask', 'Tissue mask', true),
      step('tile_extract', 'Extract tiles', true, { tile: 256, magnification: '20x' }),
    ],
    compatibleEncoders: ['radiomics_handcrafted', 'vit2d', 'stain_aware_cnn', 'user_model'],
    viewer: 'tile_mosaic',
    notes: 'Structure-highlighting stains. Texture features dominate; color carries little independent signal.',
    colorVar: '--modality-slide',
    glyph: 'SS',
    deidentChecks: ['slide_label_strip', 'burned_in_text', 'date_shift', 'id_mapping'],
  },
  wsi: {
    id: 'wsi',
    label: 'Whole-slide image',
    klass: 'slide',
    channels: ['brightfield'],
    defaultPreprocessing: [
      step('stain_normalize_macenko', 'Stain normalization (Macenko)', true),
      step('tissue_mask', 'Tissue mask', true),
      step('downsample_20x', 'Downsample to 20x', true),
      step('tile_extract', 'Extract tiles', true, { tile: 256, magnification: '20x' }),
    ],
    compatibleEncoders: ['wsi_mil', 'vit2d', 'stain_aware_cnn', 'user_model'],
    viewer: 'tile_mosaic',
    notes:
      'Gigapixel. One slide is a bag of thousands of tiles with a single label, which is why multiple-instance learning is the default here.',
    colorVar: '--modality-slide',
    glyph: 'WS',
    deidentChecks: ['slide_label_strip', 'burned_in_text', 'date_shift', 'id_mapping'],
  },
};

export const ALL_MODALITIES: ModalityId[] = Object.keys(MODALITY_REGISTRY) as ModalityId[];

export function modality(id: ModalityId): ModalityProfile {
  const m = MODALITY_REGISTRY[id];
  if (!m) throw new Error(`Unknown modality '${id}'. Register it in src/domain/modalities.ts.`);
  return m;
}

export function modalityLabel(id: ModalityId): string {
  return modality(id).label;
}

export function modalityColor(id: ModalityId): string {
  return `var(${modality(id).colorVar})`;
}

export function modalityClass(id: ModalityId): ModalityClass {
  return modality(id).klass;
}

/** Encoders valid for *every* selected modality, an intersection, so a mixed set narrows. */
export function compatibleEncoders(ids: ModalityId[]): EncoderId[] {
  if (ids.length === 0) return [];
  const sets = ids.map((id) => new Set(modality(id).compatibleEncoders));
  const intersection = sets.reduce((acc, s) => new Set([...acc].filter((e) => s.has(e))));
  return [...intersection];
}

/** Union of default preprocessing, de-duplicated by step id, required flags OR-ed. */
export function defaultPreprocessingFor(ids: ModalityId[]): PreprocessingStep[] {
  const out = new Map<string, PreprocessingStep>;
  for (const id of ids) {
    for (const s of modality(id).defaultPreprocessing) {
      const existing = out.get(s.id);
      out.set(s.id, existing ? { ...existing, required: existing.required || s.required } : { ...s });
    }
  }
  return [...out.values()];
}

/** The viewer mode for a result set, mixed classes fall back to the mosaic. */
export function viewerFor(ids: ModalityId[]): ModalityProfile['viewer'] {
  const viewers = new Set(ids.map((id) => modality(id).viewer));
  if (viewers.size === 1) return [...viewers][0];
  return 'tile_mosaic';
}

export function checksFor(id: ModalityId) {
  return modality(id).deidentChecks;
}

export const ENCODER_LABELS: Record<EncoderId, { label: string; blurb: string }> = {
  radiomics_handcrafted: {
    label: 'Handcrafted radiomics',
    blurb:
      'A fixed list of shape, intensity and texture measurements. Fast, interpretable, and it does not learn, which makes it the honest baseline every deep model should be beaten against.',
  },
  resnet3d: {
    label: '3D ResNet',
    blurb: 'Convolutional network over the volume. Needs volumetric input and more samples than a radiomics baseline.',
  },
  vit2d: {
    label: '2D Vision Transformer',
    blurb: 'Patch-based transformer over 2D slices or tiles. Strong with pretraining, data-hungry without it.',
  },
  wsi_mil: {
    label: 'MIL over tiles',
    blurb:
      'Multiple-instance learning: the slide is a bag of tiles carrying one label, and the model learns which tiles matter.',
  },
  stain_aware_cnn: {
    label: 'Stain-aware CNN',
    blurb: 'Convolutional network with stain augmentation built in, so it is less able to memorize a laboratory.',
  },
  user_model: {
    label: 'Your model (plug-in)',
    blurb:
      'The in-progress encoder served by the local inference backend. Everything else in the recipe is unchanged, so it is directly comparable to the baselines.',
  },
};
