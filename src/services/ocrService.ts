import { createWorker, Worker } from 'tesseract.js';
import { createLogger } from '../logger';

const log = createLogger('OcrService');

/**
 * Tesseract.js on each frame, sequentially (MVP).
 */
export class OcrService {
  private workerPromise: Promise<Worker> | null = null;

  private async getWorker(): Promise<Worker> {
    if (!this.workerPromise) {
      this.workerPromise = createWorker('eng');
    }
    return this.workerPromise;
  }

  async runOnFrames(framePaths: string[]): Promise<string> {
    if (!framePaths.length) {
      log.log('ocr: no frames');
      return '';
    }

    const texts: string[] = [];
    for (const p of framePaths) {
      try {
        const worker = await this.getWorker();
        const {
          data: { text },
        } = await worker.recognize(p);
        texts.push((text || '').trim());
      } catch (e) {
        log.warn(`ocr failed for ${p}: ${(e as Error).message}`);
        texts.push('');
      }
    }

    const merged = mergeAndDedupe(texts.filter(Boolean));
    log.log(`ocr: merged length=${merged.length} chars`);
    return merged;
  }
}

function mergeAndDedupe(chunks: string[]): string {
  const lines = new Set<string>();
  for (const c of chunks) {
    for (const line of c.split(/\r?\n/)) {
      const t = line.replace(/\s+/g, ' ').trim();
      if (t.length > 2) {
        lines.add(t);
      }
    }
  }
  return [...lines].join('\n');
}
