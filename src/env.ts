import 'dotenv/config';
import * as path from 'path';
import * as os from 'os';

const tmpBase = process.env.TMP_BASE?.trim() || path.join(os.tmpdir(), 'post-property-from-video');

export const env = {
  port: Number(process.env.PORT) || 3000,
  corsOrigin: process.env.CORS_ORIGIN?.trim() || '*',
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-pro',
  tmpBase,
  videosDir: path.join(tmpBase, 'videos'),
  framesRoot: path.join(tmpBase, 'frames'),
  /** whisper.cpp / whisper-cli binary on PATH or absolute path */
  whisperCppBin: process.env.WHISPER_CPP_BIN?.trim() || 'whisper-cli',
  /** Path to ggml model (e.g. ggml-base.bin). If empty, transcription is skipped. */
  whisperCppModel: process.env.WHISPER_CPP_MODEL?.trim() || '',
};
