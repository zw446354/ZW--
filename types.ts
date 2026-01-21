
export interface ProcessingResult {
  originalUrl: string;
  processedUrl: string;
  centeredUrl?: string; 
  history: string[];
}

export enum AppTab {
  STUDIO = 'STUDIO',
  BATCH = 'BATCH',
  EXCEL = 'EXCEL',
  DASHBOARD = 'DASHBOARD',
  COMPOSITION = 'COMPOSITION'
}

export enum EditorMode {
  IDLE = 'IDLE',
  PREPARING = 'PREPARING', 
  PROCESSING = 'PROCESSING',
  PREVIEW = 'PREVIEW',
  COMPOSING = 'COMPOSING'
}

export type Language = 'zh' | 'en';

export type OutputResolution = 'original' | '1080p' | '2k' | '4k';

export interface BgPreset {
  id: string;
  name: { zh: string; en: string };
  prompt: string;
  thumbnail: string;
}

export const BG_PRESETS: BgPreset[] = [
  { id: 'white', name: { zh: '纯白', en: 'White' }, prompt: 'pure solid white background', thumbnail: 'https://picsum.photos/seed/white/100/100' },
  { id: 'wood', name: { zh: '木纹', en: 'Wood' }, prompt: 'high-quality textured dark wooden table with soft lighting', thumbnail: 'https://picsum.photos/seed/wood/100/100' },
  { id: 'marble', name: { zh: '大理石', en: 'Marble' }, prompt: 'clean white marble surface with elegant reflections', thumbnail: 'https://picsum.photos/seed/marble/100/100' },
  { id: 'studio', name: { zh: '摄影棚', en: 'Studio' }, prompt: 'professional photography studio backdrop with soft shadows', thumbnail: 'https://picsum.photos/seed/studio/100/100' },
  { id: 'nature', name: { zh: '自然', en: 'Nature' }, prompt: 'blurred natural garden background with sunlight', thumbnail: 'https://picsum.photos/seed/nature/100/100' }
];

// --- 批量处理相关类型 ---

export type BatchTaskStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface BatchTask {
  id: string;
  file: File;
  originalPreview: string;
  originalWidth: number;
  originalHeight: number;
  status: BatchTaskStatus;
  resultUrl?: string;
  processedFileName?: string;
  processedWidth?: number;
  processedHeight?: number;
  error?: string;
}

export type BatchResizeMode = 'width_ratio' | 'height_ratio' | 'custom_canvas' | 'percentage';

export type BatchProcessMode = 'basic' | 'ai_cutout';

export interface BatchConfig {
  mode: BatchProcessMode;
  resizeMode: BatchResizeMode;
  targetWidth: number;
  targetHeight: number;
  resizePercentage: number; 
  enableRename: boolean;
  renamePrefix: string;
  renameSeparator: string;
  renameStartSeq: string; 
  format: 'original' | 'png' | 'jpeg' | 'webp';
  quality: number; 
  paddingColor: string;
  enableStitching: boolean; 
  stitchLimit2MB: boolean; 
}
