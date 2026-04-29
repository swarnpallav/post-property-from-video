import express, { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import * as path from 'path';
import { VideoService, VideoJob } from '../services/videoService';
import { FrameService } from '../services/frameService';
import { VisionService } from '../services/visionService';
import { OcrService } from '../services/ocrService';
import { AudioService } from '../services/audioService';
import { FusionService } from '../services/fusionService';
import { createLogger } from '../logger';

const log = createLogger('ExtractRoute');

export type ExtractServices = {
  video: VideoService;
  frames: FrameService;
  vision: VisionService;
  ocr: OcrService;
  audio: AudioService;
  fusion: FusionService;
};

export function createExtractRouter(services: ExtractServices): express.Router {
  const { video, frames, vision, ocr, audio, fusion } = services;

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
    '/extract-property',
    upload.single('video'),
    async (req: Request, res: Response, next: NextFunction) => {
      const job = (req as Request & { videoJob?: VideoJob }).videoJob;
      if (!req.file?.path || !job) {
        res.status(400).json({ error: 'Multipart field "video" with a video file is required' });
        return;
      }

      const { videoPath, framesDir } = job;
      const audioWorkDir = path.join(framesDir, 'audio_work');

      try {
        const framePaths = await frames.extractFrames(videoPath, framesDir);
        log.log(`frames: count=${framePaths.length}`);

        const visionSummary = await vision.analyzeFrames(framePaths);
        const ocrText = await ocr.runOnFrames(framePaths);
        const transcript = await audio.transcribeVideo(videoPath, audioWorkDir);

        log.log(`ocr: ${ocrText ? `${ocrText.length} chars` : '(empty)'}`);
        log.log(`transcript: ${transcript ? `${transcript.length} chars` : '(empty)'}`);

        const result = fusion.build(visionSummary, ocrText, transcript, framePaths.length);
        log.log(`result: ${JSON.stringify(result)}`);
        res.json(result);
      } catch (e) {
        next(e);
      } finally {
        await video.cleanup(job);
      }
    },
  );

  return router;
}
