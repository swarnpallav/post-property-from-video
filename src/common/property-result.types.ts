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
