import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { createLogger } from '../logger';

const execFileAsync = promisify(execFile);
const log = createLogger('FrameService');

const MAX_FRAMES = 20;
const FRAME_INTERVAL_SEC = 2;
const MAX_TIMESTAMP_FRAMES = 8;

export type TimestampFrameRequest = {
  room: string;
  timestampSeconds: number;
};

export type TimestampFrameResult = TimestampFrameRequest & {
  framePath: string;
};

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
        `fps=1/${FRAME_INTERVAL_SEC},scale='min(1500,iw)':-2`,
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

  async extractFramesAtTimestamps(
    videoPath: string,
    outputDir: string,
    requests: TimestampFrameRequest[],
  ): Promise<TimestampFrameResult[]> {
    await fs.promises.mkdir(outputDir, { recursive: true });
    const selectedRequests = requests
      .filter(({ timestampSeconds }) => Number.isFinite(timestampSeconds) && timestampSeconds >= 0)
      .slice(0, MAX_TIMESTAMP_FRAMES);
    const results: TimestampFrameResult[] = [];

    for (const [index, request] of selectedRequests.entries()) {
      const framePath = path.join(outputDir, `room_${String(index + 1).padStart(2, '0')}.jpg`);

      try {
        await execFileAsync('ffmpeg', [
          '-y',
          '-ss',
          String(request.timestampSeconds),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          `scale='min(1500,iw)':-2`,
          '-q:v',
          '3',
          framePath,
        ]);
        results.push({ ...request, framePath });
      } catch (e) {
        log.warn(
          `ffmpeg timestamp frame extract failed at ${request.timestampSeconds}s: ${
            (e as Error).message
          }`,
        );
      }
    }

    log.log(`extracted ${results.length} timestamp frame(s)`);
    return results;
  }
}
