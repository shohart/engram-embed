/**
 * Keyword-based theme detection.
 * Scores text against ~25 predefined theme categories.
 */

export interface DetectedTheme {
  name: string;
  score: number;
  matched_keywords: string[];
}

interface ThemeDef {
  name: string;
  keywords: string[];
}

const THEMES: ThemeDef[] = [
  {
    name: 'product_development',
    keywords: ['feature', 'roadmap', 'sprint', 'release', 'launch', 'v1', 'mvp',
      'product', 'backlog', 'milestone', 'prototype', 'beta', 'alpha', 'iterate',
      'user story', 'requirement', 'scope', 'build', 'ship'],
  },
  {
    name: 'federal_contracting',
    keywords: ['sam.gov', 'gsa', 'solicitation', 'proposal', 'far', 'dfars', 'naics',
      'rfp', 'rfi', 'sources sought', 'contract', 'federal', 'government', 'dod',
      'cage code', 'uei', 'set-aside', 'small business', 'prime contractor'],
  },
  {
    name: 'technical_infrastructure',
    keywords: ['deploy', 'server', 'database', 'api', 'docker', 'kubernetes', 'cloud',
      'aws', 'gcp', 'azure', 'ci/cd', 'pipeline', 'devops', 'infrastructure',
      'microservice', 'nginx', 'redis', 'postgres', 'sqlite', 'migration'],
  },
  {
    name: 'ai_ml',
    keywords: ['model', 'llm', 'embedding', 'fine-tune', 'inference', 'training',
      'prompt', 'rag', 'vector', 'semantic', 'claude', 'gpt', 'openai', 'anthropic',
      'transformer', 'neural', 'dataset', 'benchmark', 'evaluation', 'agent'],
  },
  {
    name: 'competitive_analysis',
    keywords: ['competitor', 'competition', 'market', 'pricing', 'alternative',
      'comparison', 'vs', 'versus', 'better than', 'advantage', 'disadvantage',
      'feature gap', 'differentiate', 'moat', 'positioning'],
  },
  {
    name: 'personal_growth',
    keywords: ['learn', 'improve', 'goal', 'habit', 'practice', 'skill', 'growth',
      'develop', 'progress', 'achieve', 'challenge', 'overcome', 'mindset',
      'discipline', 'focus', 'productivity', 'routine'],
  },
  {
    name: 'business_strategy',
    keywords: ['strategy', 'vision', 'mission', 'kpi', 'revenue', 'monetize',
      'customer', 'market fit', 'pivot', 'scale', 'growth', 'acquisition',
      'retention', 'churn', 'ltv', 'cac', 'burn rate', 'runway', 'fundraise'],
  },
  {
    name: 'relationships',
    keywords: ['friend', 'family', 'partner', 'colleague', 'team', 'client',
      'conversation', 'meeting', 'call', 'email', 'message', 'relationship',
      'trust', 'conflict', 'collaboration', 'work with'],
  },
  {
    name: 'health_wellness',
    keywords: ['health', 'exercise', 'workout', 'diet', 'sleep', 'stress',
      'mental health', 'wellness', 'keto', 'nutrition', 'calories', 'weight',
      'anxiety', 'therapy', 'medication', 'doctor', 'energy'],
  },
  {
    name: 'financial',
    keywords: ['money', 'budget', 'expense', 'income', 'invoice', 'payment',
      'invest', 'savings', 'debt', 'tax', 'profit', 'loss', 'cash flow',
      'cost', 'price', 'fee', 'rate', 'salary'],
  },
  {
    name: 'research',
    keywords: ['research', 'study', 'paper', 'arxiv', 'publication', 'experiment',
      'hypothesis', 'data', 'analysis', 'finding', 'result', 'benchmark',
      'literature', 'review', 'investigate', 'explore'],
  },
  {
    name: 'creative_work',
    keywords: ['design', 'write', 'create', 'art', 'music', 'photo', 'video',
      'creative', 'story', 'content', 'brand', 'figma', 'ui', 'ux',
      'visual', 'aesthetic', 'prototype'],
  },
  {
    name: 'planning',
    keywords: ['plan', 'schedule', 'calendar', 'deadline', 'timeline', 'next week',
      'tomorrow', 'today', 'priority', 'todo', 'task', 'agenda', 'prepare',
      'organize', 'session', 'meeting'],
  },
  {
    name: 'learning',
    keywords: ['read', 'book', 'course', 'tutorial', 'video', 'podcast', 'article',
      'documentation', 'learn', 'understand', 'study', 'knowledge', 'educate'],
  },
  {
    name: 'emotional_processing',
    keywords: ['feel', 'feeling', 'emotion', 'frustrated', 'happy', 'sad', 'anxious',
      'excited', 'worried', 'overwhelmed', 'proud', 'disappointed', 'grateful',
      'stressed', 'relieved', 'angry', 'upset', 'calm'],
  },
  {
    name: 'debugging',
    keywords: ['bug', 'error', 'fix', 'issue', 'problem', 'crash', 'fail', 'broken',
      'debug', 'trace', 'log', 'exception', 'stack trace', 'reproduce', 'patch'],
  },
  {
    name: 'knowledge_management',
    keywords: ['note', 'memory', 'remember', 'document', 'obsidian', 'notion',
      'wiki', 'knowledge base', 'archive', 'organize', 'tag', 'search',
      'recall', 'retrieve', 'store'],
  },
  {
    name: 'mcp_integration',
    keywords: ['mcp', 'model context protocol', 'tool', 'server', 'client',
      'stdio', 'sse', 'plugin', 'integration', 'connect', 'invoke'],
  },
  {
    name: 'security',
    keywords: ['auth', 'authentication', 'authorization', 'token', 'secret',
      'credential', 'password', 'oauth', 'jwt', 'permission', 'rbac',
      'vulnerability', 'security', 'encrypt', 'ssl', 'https'],
  },
  {
    name: 'bootstrapped',
    keywords: ['bootstrap', 'indie', 'solo', 'self-funded', 'founder', 'startup',
      'side project', 'saas', 'launch', 'revenue', 'customer'],
  },
];

const MIN_THEME_SCORE = 0.15;

export function detectThemes(text: string, topN = 3): DetectedTheme[] {
  const lower = text.toLowerCase();
  const wordCount = lower.split(/\s+/).length;

  const scored: DetectedTheme[] = [];

  for (const theme of THEMES) {
    const matched: string[] = [];
    for (const kw of theme.keywords) {
      if (lower.includes(kw)) matched.push(kw);
    }
    if (matched.length === 0) continue;

    // Score = matched / total keywords, boosted by keyword density
    const rawScore = matched.length / theme.keywords.length;
    const density = matched.length / Math.max(wordCount / 10, 1);
    const score = Math.min(1.0, rawScore * 0.6 + density * 0.4);

    if (score >= MIN_THEME_SCORE) {
      scored.push({ name: theme.name, score, matched_keywords: matched });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
}

export function themeNames(text: string, topN = 3): string[] {
  return detectThemes(text, topN).map(t => t.name);
}
