import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { env } from '../env';
import { createLogger } from '../logger';

const log = createLogger('VideoService');

export type VideoJob = {
  videoId: string;
  videoPath: string;
  framesDir: string;
};

/**
 * Temp storage under TMP_BASE (default: os tmp + post-property-from-video).
 * Videos: .../videos, frames: .../frames/{videoId}
 */
export class VideoService {
  ensureDirs(): void {
    fs.mkdirSync(env.videosDir, { recursive: true });
    fs.mkdirSync(env.framesRoot, { recursive: true });
    log.log(`videos=${env.videosDir} framesRoot=${env.framesRoot}`);
  }

  createJob(fileExt = '.mp4'): VideoJob {
    const videoId = randomUUID();
    const safeExt = fileExt.startsWith('.') ? fileExt : `.${fileExt}`;
    const videoPath = path.join(env.videosDir, `${videoId}${safeExt}`);
    const framesDir = path.join(env.framesRoot, videoId);
    fs.mkdirSync(framesDir, { recursive: true });
    return { videoId, videoPath, framesDir };
  }

  async cleanup(job: Pick<VideoJob, 'videoPath' | 'framesDir'>): Promise<void> {
    await fs.promises.rm(job.framesDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.promises.unlink(job.videoPath).catch(() => undefined);
  }
}
