import express, { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import * as path from 'path';
import * as fs from 'fs/promises';
import { VideoService, VideoJob } from '../services/videoService';
import { FrameService } from '../services/frameService';
import { GeminiListingAnalyzer } from '../services/geminiListingAnalyzer';
import {
  ExtractedVideoPhoto,
  ListingVideoRoomName,
} from '../common/property-result.types';
import { TimestampFrameResult } from '../services/frameService';
import { createLogger } from '../logger';

const log = createLogger('ExtractRoute');

export type ExtractServices = {
  video: VideoService;
  frames: FrameService;
  analyzer: GeminiListingAnalyzer;
};

type AnalyzeListingVideoBody = {
  videoBase64?: unknown;
  mimeType?: unknown;
};

export function createExtractRouter(services: ExtractServices): express.Router {
  const { video, frames, analyzer } = services;

  const storage = multer.diskStorage({
    destination: (req: Request, file, cb) => {
      const ext = path.extname(file.originalname) || '.mp4';
      const job = video.createJob(ext);
      (req as Request & { videoJob?: VideoJob }).videoJob = job;
      cb(null, path.dirname(job.videoPath));
    },
    filename: (req: Request, _file, cb) => {
      const job = (req as Request & { videoJob?: VideoJob }).videoJob;
      if (!job) {
        cb(new Error('videoJob missing'), '');
        return;
      }
      cb(null, path.basename(job.videoPath));
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: 512 * 1024 * 1024 },
  });

  const router = express.Router();

  router.post(
    '/listings/analyze-video',
    express.json({ limit: '12mb' }),
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = parseAnalyzeListingVideoBody(req.body as AnalyzeListingVideoBody);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }

      try {
        const result = await analyzer.analyze(parsed.videoBase64, parsed.mimeType);
        res.json(result);
      } catch (e) {
        next(e);
      }
    },
  );

  router.post(
    '/extract-property',
    upload.single('video'),
    async (req: Request, res: Response, next: NextFunction) => {
      const job = (req as Request & { videoJob?: VideoJob }).videoJob;
      if (!req.file?.path || !job) {
        res.status(400).json({ error: 'Multipart field "video" with a video file is required' });
        return;
      }

      const { videoPath, framesDir } = job;

      try {
        const fileBuffer = await fs.readFile(videoPath);
        const mimeType = req.file.mimetype || 'video/mp4';
        const analysis = await analyzer.analyzeBuffer(fileBuffer, mimeType);
        const timestampFrames = await frames.extractFramesAtTimestamps(
          videoPath,
          framesDir,
          analysis.rooms.map(({ room, timestamp_seconds: timestampSeconds }) => ({
            room,
            timestampSeconds,
          })),
        );
        const photos = await getExtractedPhotos(timestampFrames);
        const result = analyzer.toLegacyResult(analysis);
        log.log(`result: ${JSON.stringify(result)}`);
        res.json({ ...analysis, ...result, photos });
      } catch (e) {
        next(e);
      } finally {
        await video.cleanup(job);
      }
    },
  );

  return router;
}

async function getExtractedPhotos(frames: TimestampFrameResult[]): Promise<ExtractedVideoPhoto[]> {
  return Promise.all(
    frames.map(async ({ framePath, room, timestampSeconds }, index) => ({
      fileName: `${String(index + 1).padStart(2, '0')}-${toFileSafeRoomName(room)}.jpg`,
      mimeType: 'image/jpeg' as const,
      dataBase64: (await fs.readFile(framePath)).toString('base64'),
      room: room as ListingVideoRoomName,
      timestampSeconds,
    })),
  );
}

function toFileSafeRoomName(room: string): string {
  return room
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function parseAnalyzeListingVideoBody(body: AnalyzeListingVideoBody):
  | { ok: true; videoBase64: string; mimeType: string }
  | { ok: false; error: string } {
  const { videoBase64, mimeType } = body || {};

  if (typeof videoBase64 !== 'string' || videoBase64.length === 0) {
    return { ok: false, error: 'videoBase64 is required' };
  }

  if (typeof mimeType !== 'string' || !mimeType.startsWith('video/')) {
    return { ok: false, error: 'mimeType must be a video MIME type' };
  }

  return { ok: true, videoBase64, mimeType };
}
