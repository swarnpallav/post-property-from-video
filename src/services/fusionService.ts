import { PropertyExtractionResult, VisionSummary } from '../common/property-result.types';
import { createLogger } from '../logger';

const log = createLogger('FusionService');

const PRICE_PATTERNS: RegExp[] = [
  /₹\s*[\d,.]+(?:\s*(?:lac|lakh|lk|crore|cr|million|mn))?\b/i,
  /\brs\.?\s*[\d,.]+(?:\s*(?:lac|lakh|lk|crore|cr))?\b/i,
  /[\d,.]+\s*(?:lakh|lac|lk|crores?|cr)\b/i,
  /[\d,.]+\s*(?:million|mn)\b/i,
];

const PROPERTY_KEYWORDS: { type: string; words: RegExp[] }[] = [
  { type: 'apartment', words: [/\bapartment\b/i, /\bflat\b/i, /\bapt\.?\b/i] },
  { type: 'villa', words: [/\bvilla\b/i, /\bbungalow\b/i] },
  { type: 'penthouse', words: [/\bpenthouse\b/i] },
  { type: 'studio', words: [/\bstudio\b/i] },
  { type: 'plot', words: [/\bplot\b/i, /\bland\b/i] },
  { type: 'house', words: [/\bindependent house\b/i, /\brow house\b/i, /\bhouse\b/i] },
];

const LOCATION_HINTS =
  /\b(Bangalore|Bengaluru|Mumbai|Delhi|Noida|Gurgaon|Gurugram|Hyderabad|Pune|Chennai|Kolkata|Whitefield|Indiranagar|Koramangala|HSR|Electronic City|Sarjapur|Marathahalli|JP Nagar|Jayanagar)\b/gi;

const AMENITY_FROM_OBJECTS: { match: RegExp; amenity: string }[] = [
  { match: /\b(refrigerator|oven|microwave)\b/i, amenity: 'modular kitchen' },
  { match: /\b(bed|couch|sofa)\b/i, amenity: 'furnished layout' },
  { match: /\b(tv|remote)\b/i, amenity: 'TV area' },
  { match: /\b(dining table)\b/i, amenity: 'dining space' },
  { match: /\b(toilet|sink)\b/i, amenity: 'sanitary fittings' },
];

const AMENITY_TEXT: { match: RegExp; amenity: string }[] = [
  { match: /\bbalcony\b/i, amenity: 'balcony' },
  { match: /\bmodular kitchen\b/i, amenity: 'modular kitchen' },
  { match: /\bparking\b/i, amenity: 'parking' },
  { match: /\bgym\b/i, amenity: 'gym' },
  { match: /\bpool\b/i, amenity: 'pool' },
  { match: /\bclub\s*house\b/i, amenity: 'clubhouse' },
];

/**
 * Rule-based fusion: regex + keyword rules, no LLM APIs.
 */
export class FusionService {
  build(vision: VisionSummary, ocrText: string, transcript: string, frameCount: number): PropertyExtractionResult {
    const combined = `${ocrText}\n${transcript}`.replace(/\s+/g, ' ').trim();
    const bhkOcr = extractBhk(ocrText);
    const bhkTr = extractBhk(transcript);
    const bhk = pickBhk(bhkOcr, bhkTr);

    const priceOcr = extractPrice(ocrText);
    const priceTr = extractPrice(transcript);
    const price = pickPrice(priceOcr, priceTr);

    const property_type = inferPropertyType(combined, vision);
    const location = extractLocation(combined);
    const amenities = dedupeAmenities(buildAmenities(vision, combined));
    const furnishing = inferFurnishing(vision, combined);
    const description = buildDescription(vision, property_type, bhk, amenities, frameCount);
    const confidence = computeConfidence(frameCount, bhkOcr, bhkTr, priceOcr, priceTr, vision);

    const result: PropertyExtractionResult = {
      property_type,
      bhk,
      furnishing,
      amenities,
      price,
      location,
      description,
      confidence,
    };

    log.log(
      `fusion: type=${property_type} bhk=${bhk} price=${price || '—'} loc=${location} conf=${confidence.toFixed(2)}`,
    );
    return result;
  }
}

function extractBhk(text: string): string | null {
  if (!text) {
    return null;
  }
  if (/\bstudio\b/i.test(text)) {
    return 'Studio';
  }
  const bhk = text.match(/\b(\d+(?:\.\d+)?)\s*[-/]?\s*BHK\b/i);
  if (bhk?.[1]) {
    return `${bhk[1]}BHK`;
  }
  const br = text.match(/\b(\d+)\s*BR\b/i);
  if (br?.[1]) {
    return `${br[1]}BHK`;
  }
  return null;
}

function pickBhk(a: string | null, b: string | null): string {
  if (a && b && normalizeBhk(a) === normalizeBhk(b)) {
    return a.toUpperCase().includes('STUDIO') ? 'Studio' : a;
  }
  return a || b || 'unknown';
}

function normalizeBhk(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase();
}

function extractPrice(text: string): string | null {
  if (!text) {
    return null;
  }
  for (const re of PRICE_PATTERNS) {
    const m = text.match(re);
    if (m?.[0]) {
      return m[0].replace(/\s+/g, ' ').trim();
    }
  }
  return null;
}

function pickPrice(a: string | null, b: string | null): string {
  if (a && b && normalizePrice(a) === normalizePrice(b)) {
    return a;
  }
  return a || b || '';
}

function normalizePrice(s: string): string {
  return s.toLowerCase().replace(/[₹,\s]/g, '');
}

function inferPropertyType(combined: string, vision: VisionSummary): string {
  for (const { type, words } of PROPERTY_KEYWORDS) {
    for (const w of words) {
      if (w.test(combined)) {
        return type;
      }
    }
  }
  const topRoom = Object.entries(vision.room_counts).sort((x, y) => y[1] - x[1])[0]?.[0];
  if (topRoom === 'bedroom' || topRoom === 'living room' || topRoom === 'kitchen') {
    return 'apartment';
  }
  if (topRoom === 'other') {
    return 'house';
  }
  return 'unknown';
}

function extractLocation(text: string): string {
  if (!text) {
    return 'unknown';
  }
  const hits = [...text.matchAll(LOCATION_HINTS)].map((m) => m[1]).filter(Boolean) as string[];
  if (!hits.length) {
    return 'unknown';
  }
  return [...new Set(hits)].slice(0, 3).join(', ');
}

function buildAmenities(vision: VisionSummary, combined: string): string[] {
  const out: string[] = [];
  const blob = `${vision.objects.join(' ')} ${combined}`;
  for (const { match, amenity } of AMENITY_FROM_OBJECTS) {
    if (match.test(blob)) {
      out.push(amenity);
    }
  }
  for (const { match, amenity } of AMENITY_TEXT) {
    if (match.test(combined)) {
      out.push(amenity);
    }
  }
  return out;
}

function dedupeAmenities(a: string[]): string[] {
  return [...new Set(a.map((x) => x.toLowerCase().trim()).filter(Boolean))];
}

function inferFurnishing(vision: VisionSummary, combined: string): string {
  const m = /\b(semi[-\s]?furnished|fully\s+furnished|unfurnished|bare\s+shell)\b/i.exec(combined);
  if (m?.[1]) {
    const raw = m[1].toLowerCase();
    if (raw.includes('fully')) {
      return 'furnished';
    }
    if (raw.includes('semi')) {
      return 'semi-furnished';
    }
    return 'unfurnished';
  }
  const objs = vision.objects;
  const has = (s: RegExp) => objs.some((o) => s.test(o));
  if (has(/\b(bed|couch|tv|refrigerator)\b/i)) {
    return 'semi-furnished';
  }
  if (objs.length === 0) {
    return 'unknown';
  }
  return 'unfurnished';
}

function buildDescription(
  vision: VisionSummary,
  property_type: string,
  bhk: string,
  amenities: string[],
  frameCount: number,
): string {
  const topRooms = Object.entries(vision.room_counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k} (${v})`)
    .join(', ');
  const objSample = vision.objects.slice(0, 6).join(', ');
  const amen = amenities.slice(0, 6).join(', ') || 'not inferred from rules';
  return (
    `Auto-generated summary from ${frameCount} sampled frame(s). ` +
    `Inferred ${property_type !== 'unknown' ? `property type “${property_type}”` : 'property type (uncertain)'} ` +
    `${bhk !== 'unknown' ? `with ${bhk}` : ''}. ` +
    `Dominant visual areas: ${topRooms || 'unknown'}. ` +
    `Detected objects (sample): ${objSample || 'none'}. ` +
    `Amenities (heuristic): ${amen}.`
  );
}

function computeConfidence(
  frameCount: number,
  bhkOcr: string | null,
  bhkTr: string | null,
  priceOcr: string | null,
  priceTr: string | null,
  vision: VisionSummary,
): number {
  let c = Math.min(1, frameCount / 20) * 0.35;
  if (bhkOcr || bhkTr) {
    c += 0.12;
  }
  if (bhkOcr && bhkTr && normalizeBhk(bhkOcr) === normalizeBhk(bhkTr)) {
    c += 0.18;
  }
  if (priceOcr || priceTr) {
    c += 0.12;
  }
  if (priceOcr && priceTr && normalizePrice(priceOcr) === normalizePrice(priceTr)) {
    c += 0.15;
  }
  if (vision.objects.length > 0) {
    c += 0.1;
  }
  return Math.min(0.92, Math.max(0.12, Number(c.toFixed(2))));
}
