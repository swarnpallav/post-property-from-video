import express, { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { env } from './env';
import { createLogger } from './logger';
import { createExtractRouter } from './routes/extract';
import { VideoService } from './services/videoService';
import { FrameService } from './services/frameService';
import { GeminiListingAnalyzer } from './services/geminiListingAnalyzer';

const log = createLogger('Server');

function createApp() {
  const video = new VideoService();
  video.ensureDirs();

  const services = {
    video,
    frames: new FrameService(),
    analyzer: new GeminiListingAnalyzer(),
  };

  const app = express();
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestOrigin = req.header('origin');
    const allowedOrigin = getAllowedCorsOrigin(requestOrigin);
    const requestedHeaders = req.header('access-control-request-headers');

    if (allowedOrigin) {
      res.header('Access-Control-Allow-Origin', allowedOrigin);
    }
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.header('Access-Control-Allow-Headers', requestedHeaders || 'Content-Type, Authorization');
    res.header('Access-Control-Allow-Credentials', 'true');

    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }

    next();
  });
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

function getAllowedCorsOrigin(requestOrigin?: string): string | undefined {
  if (!requestOrigin) {
    return env.corsOrigin === '*' ? '*' : env.corsOrigin.split(',')[0]?.trim();
  }

  if (env.corsOrigin === '*') {
    return requestOrigin;
  }

  const allowedOrigins = env.corsOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return allowedOrigins.includes(requestOrigin) ? requestOrigin : undefined;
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
