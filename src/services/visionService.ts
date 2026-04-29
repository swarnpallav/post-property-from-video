import * as fs from 'fs';
import * as jpeg from 'jpeg-js';
import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import { VisionFrameResult, VisionSummary } from '../common/property-result.types';
import { createLogger } from '../logger';

const log = createLogger('VisionService');

const SCORE_MIN = 0.35;

let modelPromise: Promise<Awaited<ReturnType<typeof cocoSsd.load>> | null> | null = null;

async function loadModel(): Promise<Awaited<ReturnType<typeof cocoSsd.load>> | null> {
  if (!modelPromise) {
    modelPromise = (async () => {
      try {
        await tf.setBackend('cpu');
        await tf.ready();
        return await cocoSsd.load();
      } catch (e) {
        log.warn(`COCO-SSD load failed, vision will stub: ${(e as Error).message}`);
        return null;
      }
    })();
  }
  return modelPromise;
}

function inferRoomFromClasses(classes: string[]): string {
  const s = new Set(classes);
  if (s.has('toilet')) {
    return 'bathroom';
  }
  if (s.has('bed')) {
    return 'bedroom';
  }
  if (s.has('refrigerator') || s.has('oven') || s.has('microwave') || s.has('toaster')) {
    return 'kitchen';
  }
  if (s.has('couch') || s.has('tv') || s.has('remote')) {
    return 'living room';
  }
  if (s.has('dining table')) {
    return 'dining';
  }
  if (s.has('sink') && (s.has('bottle') || s.has('cup') || s.has('bowl'))) {
    return 'kitchen';
  }
  if (s.has('bench') || s.has('chair')) {
    return 'other';
  }
  return classes.length ? 'other' : 'unknown';
}

/**
 * Heuristic vision: COCO-SSD (open weights) + simple room rules. Falls back to empty if model unavailable.
 */
export class VisionService {
  async analyzeFrames(framePaths: string[]): Promise<VisionSummary> {
    const empty: VisionSummary = { frames: [], room_counts: {}, objects: [] };
    if (!framePaths.length) {
      log.warn('vision: no frames');
      return empty;
    }

    const model = await loadModel();
    const frames: VisionFrameResult[] = [];
    const objectSet = new Set<string>();

    for (const p of framePaths) {
      if (!model) {
        frames.push({ room: 'unknown', objects: [] });
        continue;
      }
      try {
        const buf = await fs.promises.readFile(p);
        const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 256 });
        if (!decoded?.data?.length || !decoded.width || !decoded.height) {
          frames.push({ room: 'unknown', objects: [] });
          continue;
        }
        const { width, height, data } = decoded;
        const channels = Math.floor(data.length / (width * height));
        if (channels !== 3 && channels !== 4) {
          frames.push({ room: 'unknown', objects: [] });
          continue;
        }
        const rgb = channels === 4 ? stripAlpha(data, width, height) : new Uint8Array(data);
        const imageTensor = tf.tensor3d(rgb, [height, width, 3]);
        const preds = await model.detect(imageTensor as tf.Tensor3D, 12, SCORE_MIN);
        imageTensor.dispose();

        const classes = preds.map((d) => d.class.toLowerCase());
        const room = inferRoomFromClasses(classes);
        const objects = [...new Set(classes)];
        objects.forEach((o) => objectSet.add(o));
        frames.push({ room, objects });
      } catch (e) {
        log.warn(`vision frame failed ${p}: ${(e as Error).message}`);
        frames.push({ room: 'unknown', objects: [] });
      }
    }

    const room_counts: Record<string, number> = {};
    for (const f of frames) {
      const k = f.room.toLowerCase();
      room_counts[k] = (room_counts[k] ?? 0) + 1;
    }

    const summary: VisionSummary = {
      frames,
      room_counts,
      objects: [...objectSet].sort(),
    };
    log.log(
      `vision: ${frames.length} frame(s); rooms=${JSON.stringify(room_counts)}; objects=${summary.objects.length}`,
    );
    return summary;
  }
}

function stripAlpha(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const px = width * height;
  const rgb = new Uint8Array(px * 3);
  for (let i = 0; i < px; i++) {
    rgb[i * 3] = rgba[i * 4]!;
    rgb[i * 3 + 1] = rgba[i * 4 + 1]!;
    rgb[i * 3 + 2] = rgba[i * 4 + 2]!;
  }
  return rgb;
}
