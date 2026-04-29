import express, { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { env } from './env';
import { createLogger } from './logger';
import { createExtractRouter } from './routes/extract';
import { VideoService } from './services/videoService';
import { FrameService } from './services/frameService';
import { VisionService } from './services/visionService';
import { OcrService } from './services/ocrService';
import { AudioService } from './services/audioService';
import { FusionService } from './services/fusionService';

const log = createLogger('Server');

function createApp() {
  const video = new VideoService();
  video.ensureDirs();

  const services = {
    video,
    frames: new FrameService(),
    vision: new VisionService(),
    ocr: new OcrService(),
    audio: new AudioService(),
    fusion: new FusionService(),
  };

  const app = express();
  app.use(createExtractRouter(services));

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(status).json({ error: err.message, code: err.code });
      return;
    }
    log.error(err.message, err.stack);
    res.status(500).json({ error: err.message });
  });

  return app;
}

export async function startServer(): Promise<void> {
  const app = createApp();
  await new Promise<void>((resolve) => {
    app.listen(env.port, () => {
      log.log(`Listening on http://localhost:${env.port}`);
      resolve();
    });
  });
}
