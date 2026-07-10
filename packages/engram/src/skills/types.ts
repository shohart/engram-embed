export interface Skill {
  id: string;
  name: string;
  description: string;
  version: number;
  status: 'draft' | 'active' | 'deprecated';
  promptTemplate: string;       // actionPayload for prompt_template type
  prerequisites: string[];      // tags/conditions for when to use
  usageStats: {
    totalUses: number;
    successes: number;
    failures: number;
    lastUsed: string | null;
  };
  extractedFrom: string[];      // memory IDs that inspired this skill
  createdAt: string;
  updatedAt: string;
}

export interface SkillSearchResult {
  skill: Skill;
  relevance: number;
}
