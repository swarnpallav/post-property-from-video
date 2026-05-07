export interface PropertyExtractionResult {
  property_type: string;
  bhk: string;
  furnishing: string;
  amenities: string[];
  price: string;
  location: string;
  description: string;
  confidence: number;
}

export type ListingVideoConfidence = 'high' | 'medium' | 'low';

export interface ExtractedVideoPhoto {
  fileName: string;
  mimeType: 'image/jpeg';
  dataBase64: string;
  room: ListingVideoRoomName | null;
  timestampSeconds: number | null;
}

export type ListingVideoRoomName =
  | 'Entrance / Hall'
  | 'Living Room'
  | 'Dining Area'
  | 'Kitchen'
  | 'Master Bedroom'
  | 'Bedroom 1'
  | 'Bedroom 2'
  | 'Bedroom 3'
  | 'Bathroom 1'
  | 'Bathroom 2'
  | 'Balcony'
  | 'Study Room'
  | 'Store Room'
  | 'Terrace'
  | 'Garden'
  | 'Parking';

export interface ListingVideoRoomTimestamp {
  room: ListingVideoRoomName;
  timestamp_seconds: number;
}

export interface AnalyzeListingVideoResponse {
  propertyType: string | null;
  bhk: string | null;
  builtUpArea: number | null;
  areaUnit: string | null;
  furnishType: string | null;
  amenities: string[];
  description: string | null;
  city: string | null;
  locality: string | null;
  confidence: ListingVideoConfidence;
  rooms: ListingVideoRoomTimestamp[];
  photos: ExtractedVideoPhoto[];
}

/** Per-frame output for the heuristic vision pipeline */
export interface VisionFrameResult {
  room: string;
  objects: string[];
}

export interface VisionSummary {
  frames: VisionFrameResult[];
  room_counts: Record<string, number>;
  objects: string[];
}
