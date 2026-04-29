import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { env } from '../env';
import { createLogger } from '../logger';

const execFileAsync = promisify(execFile);
const log = createLogger('AudioService');

/**
 * FFmpeg extracts 16 kHz mono WAV, then whisper.cpp CLI (local, no paid APIs).
 * Set WHISPER_CPP_MODEL to a ggml/gguf model path; binary from WHISPER_CPP_BIN.
 */
export class AudioService {
  async transcribeVideo(videoPath: string, workDir: string): Promise<string> {
    if (!env.whisperCppModel) {
      log.warn('audio: WHISPER_CPP_MODEL not set; skipping whisper.cpp');
      return '';
    }

    await fs.promises.mkdir(workDir, { recursive: true });
    const wavPath = path.join(workDir, 'audio_16k_mono.wav');

    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        videoPath,
        '-vn',
        '-acodec',
        'pcm_s16le',
        '-ar',
        '16000',
        '-ac',
        '1',
        wavPath,
      ]);
    } catch (e) {
      log.warn(`audio: ffmpeg extract failed: ${(e as Error).message}`);
      return '';
    }

    try {
      const st = await fs.promises.stat(wavPath);
      if (st.size < 256) {
        log.warn('audio: wav too small; skipping whisper');
        await fs.promises.unlink(wavPath).catch(() => undefined);
        return '';
      }

      // whisper.cpp builds vary; try common invocations (stdout text).
      const argsList: string[][] = [
        ['-m', env.whisperCppModel, '-f', wavPath, '-l', 'en', '-nt'],
        ['-m', env.whisperCppModel, '-f', wavPath, '-l', 'en'],
      ];

      let stdout = '';
      let lastErr = '';
      for (const args of argsList) {
        try {
          const r = await execFileAsync(env.whisperCppBin, args, {
            maxBuffer: 32 * 1024 * 1024,
            timeout: 20 * 60 * 1000,
          });
          stdout = (r.stdout || '').trim();
          if (stdout) {
            break;
          }
          lastErr = (r.stderr || '').slice(0, 500);
        } catch (e) {
          lastErr = (e as Error).message;
        }
      }

      if (!stdout) {
        const sidecar = `${wavPath}.txt`;
        try {
          stdout = (await fs.promises.readFile(sidecar, 'utf8')).trim();
        } catch {
          // ignore
        }
      }

      await fs.promises.unlink(wavPath).catch(() => undefined);
      if (!stdout) {
        log.warn(`audio: whisper produced no text (${lastErr.slice(0, 200)})`);
        return '';
      }
      log.log(`audio: transcript length=${stdout.length}`);
      return stdout;
    } catch (e) {
      log.warn(`audio: whisper failed: ${(e as Error).message}`);
      await fs.promises.unlink(wavPath).catch(() => undefined);
      return '';
    }
  }
}
