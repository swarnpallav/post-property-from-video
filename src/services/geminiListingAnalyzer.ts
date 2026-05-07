import { env } from '../env';
import { createLogger } from '../logger';
import {
  AnalyzeListingVideoResponse,
  ListingVideoConfidence,
  ListingVideoRoomName,
  PropertyExtractionResult,
} from '../common/property-result.types';

const log = createLogger('GeminiListingAnalyzer');

const MAX_INLINE_BYTES = 18 * 1024 * 1024;
const FILE_PROCESSING_POLL_ATTEMPTS = 30;
const FILE_PROCESSING_POLL_DELAY_MS = 2000;

const PROPERTY_TYPES = [
  'Apartment',
  'Independent House',
  'Duplex',
  'Independent Floor',
  'Villa',
  'Penthouse',
  'Studio',
  'Farm House',
] as const;

const BHK_VALUES = ['1 RK', '1 BHK', '1.5 BHK', '2 BHK', '3+ BHK'] as const;

const FURNISH_TYPES = ['Fully Furnished', 'Semi Furnished', 'Unfurnished'] as const;

const AREA_UNITS = ['sq. ft.', 'sq. m.'] as const;

const AMENITIES = [
  'Dining Table',
  'Washing Machine',
  'Cupboard',
  'Sofa',
  'Microwave',
  'Stove',
  'Fridge',
  'Water Purifier',
  'Gas Pipeline',
  'Chimney',
  'Modular Kitchen',
  'Fan',
  'Light',
  'AC',
  'Wardrobe',
  'TV',
  'Bed',
  'Geyser',
  'Power Backup',
  'Swimming Pool',
  'Lift',
  'Gym',
  'Intercom',
  'Garden',
  'Sports',
  'Kids Area',
  'CCTV',
  'Gated Community',
  'Club House',
  'Community Hall',
  'Regular Water Supply',
  'Attached Balcony',
  'Parking',
] as const;

const AMENITIES_PROMPT_LIST = AMENITIES.map((amenity) => `"${amenity}"`).join(', ');

const ROOM_NAMES = [
  'Entrance / Hall',
  'Living Room',
  'Dining Area',
  'Kitchen',
  'Master Bedroom',
  'Bedroom 1',
  'Bedroom 2',
  'Bedroom 3',
  'Bathroom 1',
  'Bathroom 2',
  'Balcony',
  'Study Room',
  'Store Room',
  'Terrace',
  'Garden',
  'Parking',
] as const;

const PROMPT = `You are helping an Indian property owner finish a Housing.com listing after the pre-login flow.
The owner has already created the listing and has landed on the Photos step. The video is meant to replace the remaining manual forms, so analyze the property tour and infer details the owner can verify before final submission.

Focus on details visible or clearly mentioned in the video:
- Photos/video walkthrough evidence: room types, furnishing, fixtures, amenities, parking, lift, security, club facilities.
- Remaining form details after photos: property type, BHK, built-up area, furnishing, amenities, additional details, location hints and a listing description.
- Do not invent price, exact area, city, locality, floor or other facts unless visible on-screen or spoken in audio.

Return a JSON object with ONLY these fields. Use null for anything you cannot determine and [] when no amenities are confidently visible.
IMPORTANT: Use the EXACT string values listed below. Do not use snake_case, abbreviations, markdown, comments, or any other format.

{
  "propertyType": exactly one of: "Apartment", "Independent House", "Duplex", "Independent Floor", "Villa", "Penthouse", "Studio", "Farm House" - or null,
  "bhk": exactly one of: "1 RK", "1 BHK", "1.5 BHK", "2 BHK", "3+ BHK" - or null. If 3 bedrooms or more are visible/mentioned, use "3+ BHK",
  "builtUpArea": number or null. Use numeric value only if visible or spoken,
  "areaUnit": exactly "sq. ft." or "sq. m." or null,
  "furnishType": exactly one of: "Fully Furnished", "Semi Furnished", "Unfurnished" - or null,
  "amenities": array of strings from exactly this list: [${AMENITIES_PROMPT_LIST}]. Include only amenities visible, spoken, or shown in text,
  "description": a polished 2-3 sentence property description based only on the video. Mention rooms, furnishing, light/ventilation, kitchen, bathrooms, balcony, parking, society amenities or other visible strengths when present,
  "city": city name if visible or mentioned or null,
  "locality": area or locality name if visible or mentioned or null,
  "confidence": one of "high", "medium", "low",
  "rooms": an array of objects, one per distinct room or area you can clearly see.
    Rules:
    - Include 4-8 rooms maximum.
    - For each room, pick the single BEST moment in the video: camera is as still as possible, the room is fully in frame, well-lit, and no one is blocking the view.
    - Use EXACTLY these room names, including numbered variants for multiples: "Entrance / Hall", "Living Room", "Dining Area", "Kitchen", "Master Bedroom", "Bedroom 1", "Bedroom 2", "Bedroom 3", "Bathroom 1", "Bathroom 2", "Balcony", "Study Room", "Store Room", "Terrace", "Garden", "Parking".
    - List in the order they appear in the video.
    - timestamp_seconds must be a floating-point number of seconds from the video start.
    Example:
    [
      {"room": "Living Room", "timestamp_seconds": 8.5},
      {"room": "Kitchen", "timestamp_seconds": 22.0},
      {"room": "Bedroom 1", "timestamp_seconds": 41.3}
    ]
}

Return ONLY the JSON object, no additional text.`;

type GeminiPart = {
  text?: string;
};

type GeminiResponse = {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
};

type GeminiFileResponse = {
  file?: {
    name?: string;
    uri?: string;
    mimeType?: string;
    state?: string;
  };
};

export class GeminiListingAnalyzer {
  async analyze(
    videoBase64: string,
    mimeType: string,
  ): Promise<AnalyzeListingVideoResponse> {
    if (!env.geminiApiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const videoBuffer = Buffer.from(videoBase64, 'base64');
    if (videoBuffer.length > MAX_INLINE_BYTES) {
      return this.analyzeUploadedFile(videoBuffer, mimeType);
    }

    return this.generateFromParts([
      {
        inline_data: {
          mime_type: mimeType,
          data: videoBase64,
        },
      },
      { text: PROMPT },
    ]);
  }

  async analyzeBuffer(
    videoBuffer: Buffer,
    mimeType: string,
  ): Promise<AnalyzeListingVideoResponse> {
    if (videoBuffer.length > MAX_INLINE_BYTES) {
      return this.analyzeUploadedFile(videoBuffer, mimeType);
    }

    return this.analyze(videoBuffer.toString('base64'), mimeType);
  }

  async analyzeUploadedFile(
    videoBuffer: Buffer,
    mimeType: string,
  ): Promise<AnalyzeListingVideoResponse> {
    if (!env.geminiApiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const file = await uploadGeminiFile(videoBuffer, mimeType);
    if (!file.uri) {
      throw new Error('Gemini file upload did not return a file URI');
    }

    await waitForFileProcessing(file.name);

    return this.generateFromParts([
      {
        file_data: {
          mime_type: mimeType,
          file_uri: file.uri,
        },
      },
      { text: PROMPT },
    ]);
  }

  async generateFromParts(parts: Array<Record<string, unknown>>): Promise<AnalyzeListingVideoResponse> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.geminiModel}:generateContent?key=${env.geminiApiKey}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        generationConfig: {
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      log.error(`gemini failed: status=${response.status} body=${errorBody}`);
      throw new Error('Gemini video analysis failed');
    }

    const body = (await response.json()) as GeminiResponse;
    const text =
      body.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') ||
      '{}';
    const extracted = parseJsonObject(text);

    return normalizeAnalyzeResponse(extracted);
  }

  toLegacyResult(result: AnalyzeListingVideoResponse): PropertyExtractionResult {
    const location = [result.locality, result.city].filter(Boolean).join(', ');

    return {
      property_type: result.propertyType || '',
      bhk: result.bhk || '',
      furnishing: result.furnishType || '',
      amenities: result.amenities,
      price: '',
      location,
      description: result.description || '',
      confidence: confidenceToNumber(result.confidence),
    };
  }
}

async function uploadGeminiFile(
  videoBuffer: Buffer,
  mimeType: string,
): Promise<NonNullable<GeminiFileResponse['file']>> {
  const startResponse = await fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': env.geminiApiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(videoBuffer.length),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      file: {
        display_name: 'property-tour-video',
      },
    }),
  });

  if (!startResponse.ok) {
    const errorBody = await startResponse.text();
    log.error(`gemini upload start failed: status=${startResponse.status} body=${errorBody}`);
    throw new Error('Gemini file upload failed');
  }

  const uploadUrl = startResponse.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini file upload URL missing');
  }

  const uploadResponse = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(videoBuffer.length),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: new Uint8Array(videoBuffer),
  });

  if (!uploadResponse.ok) {
    const errorBody = await uploadResponse.text();
    log.error(`gemini upload failed: status=${uploadResponse.status} body=${errorBody}`);
    throw new Error('Gemini file upload failed');
  }

  const uploadBody = (await uploadResponse.json()) as GeminiFileResponse;
  return getFileFromResponse(uploadBody);
}

async function waitForFileProcessing(fileName?: string): Promise<void> {
  if (!fileName) return;

  for (let attempt = 0; attempt < FILE_PROCESSING_POLL_ATTEMPTS; attempt++) {
    const file = await getGeminiFile(fileName);
    if (file.state === 'ACTIVE' || !file.state) {
      return;
    }

    if (file.state === 'FAILED') {
      throw new Error('Gemini file processing failed');
    }

    await delay(FILE_PROCESSING_POLL_DELAY_MS);
  }

  throw new Error('Gemini file processing timed out');
}

async function getGeminiFile(fileName: string): Promise<NonNullable<GeminiFileResponse['file']>> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${env.geminiApiKey}`,
  );

  if (!response.ok) {
    const errorBody = await response.text();
    log.error(`gemini file get failed: status=${response.status} body=${errorBody}`);
    throw new Error('Gemini file status check failed');
  }

  const body = (await response.json()) as GeminiFileResponse;
  return getFileFromResponse(body);
}

function getFileFromResponse(body: GeminiFileResponse): NonNullable<GeminiFileResponse['file']> {
  return body.file || (body as NonNullable<GeminiFileResponse['file']>);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) {
      log.warn(`failed to parse gemini json: ${text}`);
      return {};
    }

    try {
      return JSON.parse(match[0]) as Record<string, unknown>;
    } catch {
      log.warn(`failed to parse gemini json object: ${match[0]}`);
      return {};
    }
  }
}

function normalizeAnalyzeResponse(
  extracted: Record<string, unknown>,
): AnalyzeListingVideoResponse {
  return {
    propertyType: pickString(extracted.propertyType, PROPERTY_TYPES),
    bhk: pickString(extracted.bhk, BHK_VALUES),
    builtUpArea: pickNumber(extracted.builtUpArea),
    areaUnit: pickString(extracted.areaUnit, AREA_UNITS),
    furnishType: pickString(extracted.furnishType, FURNISH_TYPES),
    amenities: pickStringArray(extracted.amenities, AMENITIES),
    description: typeof extracted.description === 'string' ? extracted.description : null,
    city: typeof extracted.city === 'string' ? extracted.city : null,
    locality: typeof extracted.locality === 'string' ? extracted.locality : null,
    confidence: pickConfidence(extracted.confidence),
    rooms: pickRooms(extracted.rooms),
    photos: [],
  };
}

function pickString<T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | null {
  return typeof value === 'string' && allowed.includes(value) ? value : null;
}

function pickStringArray<T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number][] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(
    (item): item is T[number] => typeof item === 'string' && allowed.includes(item),
  );
}

function pickNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function pickConfidence(value: unknown): ListingVideoConfidence {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'low';
}

function pickRooms(value: unknown): AnalyzeListingVideoResponse['rooms'] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seenRooms = new Set<ListingVideoRoomName>();
  return value
    .map((roomCandidate) => {
      if (!roomCandidate || typeof roomCandidate !== 'object') {
        return null;
      }

      const room = pickString(
        (roomCandidate as { room?: unknown }).room,
        ROOM_NAMES,
      ) as ListingVideoRoomName | null;
      const timestampSeconds = pickNumber(
        (roomCandidate as { timestamp_seconds?: unknown }).timestamp_seconds,
      );

      if (!room || timestampSeconds === null || seenRooms.has(room) || timestampSeconds < 0) {
        return null;
      }

      seenRooms.add(room);
      return {
        room,
        timestamp_seconds: timestampSeconds,
      };
    })
    .filter((room): room is AnalyzeListingVideoResponse['rooms'][number] => Boolean(room))
    .slice(0, 8);
}

function confidenceToNumber(confidence: ListingVideoConfidence): number {
  if (confidence === 'high') return 0.9;
  if (confidence === 'medium') return 0.6;
  return 0.3;
}
