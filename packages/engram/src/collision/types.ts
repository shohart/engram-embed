export type InsightType = 'semantic_bridge' | 'dormant_revival' | 'contradiction_detection';

export interface Insight {
  id: string;
  sessionId: string;
  type: InsightType;
  content: string;
  memoryIds: string[];    // source memories that generated this
  strategy: string;
  noveltyScore: number;   // 0-1
  userRating: number | null; // 1-5 if rated
  createdAt: string;
}

export interface CollisionOptions {
  strategy?: InsightType | 'auto';  // default: 'auto' (weighted random)
  limit?: number;                    // max insights to generate (default: 5)
}
