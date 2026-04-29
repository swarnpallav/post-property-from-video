import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { createLogger } from '../logger';

const execFileAsync = promisify(execFile);
const log = createLogger('FrameService');

const MAX_FRAMES = 20;
const FRAME_INTERVAL_SEC = 2;

/**
 * FFmpeg: one JPEG every 2 seconds, hard cap MAX_FRAMES (MVP).
 */
export class FrameService {
  async extractFrames(videoPath: string, outputDir: string): Promise<string[]> {
    await fs.promises.mkdir(outputDir, { recursive: true });
    const pattern = path.join(outputDir, 'frame_%04d.jpg');

    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        videoPath,
        '-vf',
        `fps=1/${FRAME_INTERVAL_SEC}`,
        '-frames:v',
        String(MAX_FRAMES),
        '-q:v',
        '3',
        pattern,
      ]);
    } catch (e) {
      log.warn(`ffmpeg frame extract failed: ${(e as Error).message}`);
      return [];
    }

    const files = (await fs.promises.readdir(outputDir))
      .filter((f) => f.endsWith('.jpg'))
      .sort()
      .map((f) => path.join(outputDir, f));

    log.log(`extracted ${files.length} frame(s)`);
    return files;
  }
}
