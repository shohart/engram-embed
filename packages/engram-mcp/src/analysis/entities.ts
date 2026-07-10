/**
 * Lightweight regex-based NER — no LLM required.
 * Extracts entities with type classification and confidence scores.
 */

export interface ExtractedEntity {
  name: string;
  type: EntityType;
  confidence: number;
}

export type EntityType = 'person' | 'project' | 'technology' | 'concept' | 'location' | 'unknown';

// Words that appear capitalized but are not entities
const STOP_WORDS = new Set([
  'I', 'The', 'A', 'An', 'It', 'This', 'That', 'These', 'Those', 'My', 'Your',
  'His', 'Her', 'Our', 'Their', 'We', 'You', 'He', 'She', 'They', 'Is', 'Are',
  'Was', 'Were', 'Be', 'Been', 'Being', 'Have', 'Has', 'Had', 'Do', 'Does', 'Did',
  'Will', 'Would', 'Could', 'Should', 'May', 'Might', 'Must', 'Can', 'Shall',
  'Not', 'No', 'Yes', 'Ok', 'Okay', 'So', 'But', 'And', 'Or', 'If', 'When',
  'Where', 'What', 'Which', 'Who', 'Whose', 'How', 'Why', 'Then', 'Now', 'Just',
  'Also', 'Both', 'Each', 'Few', 'More', 'Most', 'Other', 'Some', 'Such', 'Than',
  'Too', 'Very', 'With', 'As', 'At', 'By', 'For', 'From', 'In', 'Of', 'On',
  'To', 'Up', 'After', 'Before', 'Between', 'Into', 'Through', 'During', 'Above',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December',
]);

// Heuristics for person names: common English name patterns
const PERSON_CONTEXT_WORDS = ['said', 'told', 'asked', 'mentioned', 'wants', 'needs',
  'thinks', 'believes', 'loves', 'hates', 'created', 'built', 'wrote', 'emailed',
  'called', 'texted', 'messaged'];

// Tech/project signal words
const TECH_SUFFIXES = ['js', 'ts', 'py', 'db', 'ai', 'ml', 'ui', 'api', 'sdk', 'cli',
  'mcp', 'gpt', 'llm'];
const TECH_CONTEXT_WORDS = ['using', 'built with', 'runs on', 'framework', 'library',
  'package', 'repo', 'github', 'npm', 'deployed', 'version', 'model'];

// Location signals
const LOCATION_CONTEXT = ['in', 'at', 'from', 'near', 'to', 'city', 'state', 'country'];

export function extractEntities(text: string): ExtractedEntity[] {
  const entities: Map<string, ExtractedEntity> = new Map();
  const lower = text.toLowerCase();

  // --- Pass 1: CamelCase identifiers (GovScout, GitNexus, OpenAI, MemoryDB) ---
  const camelPattern = /\b([A-Z][a-z]+(?:[A-Z][a-z0-9]+)+)\b/g;
  let m: RegExpExecArray | null;
  while ((m = camelPattern.exec(text)) !== null) {
    const name = m[1]!;
    if (!STOP_WORDS.has(name)) {
      const type = classifyCamel(name, lower);
      upsert(entities, name, type, 0.90);
    }
  }

  // --- Pass 2: Multi-word proper nouns (Jeff Smith, New York, Federal Aviation) ---
  const multiWordPattern = /\b([A-Z][a-z]{1,20}(?:\s[A-Z][a-z]{1,20}){1,3})\b/g;
  while ((m = multiWordPattern.exec(text)) !== null) {
    const name = m[1]!;
    const words = name.split(' ');
    if (words.every(w => !STOP_WORDS.has(w))) {
      const type = classifyMultiWord(name, lower);
      upsert(entities, name, type, 0.88);
    }
  }

  // --- Pass 3: Single capitalized proper nouns (not at sentence start) ---
  const singlePattern = /(?<=[.!?]\s{1,2}|^|\n)(?![A-Z]).*?\b([A-Z][a-z]{2,15})\b/g;
  // Simpler: find capitalized words that aren't the first word of a sentence
  const sentences = text.split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    // Skip first word of each sentence, check the rest
    const words = sentence.trim().split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const word = words[i]!.replace(/[^A-Za-z]/g, '');
      if (word.length >= 3 && /^[A-Z][a-z]{2,}$/.test(word) && !STOP_WORDS.has(word)) {
        const type = classifySingle(word, lower);
        if (type !== 'unknown') {
          upsert(entities, word, type, 0.70);
        }
      }
    }
  }

  // --- Pass 4: @mentions and #tags ---
  const mentionPattern = /@([A-Za-z][A-Za-z0-9_-]{1,30})/g;
  while ((m = mentionPattern.exec(text)) !== null) {
    upsert(entities, m[1]!, 'person', 0.92);
  }

  const tagPattern = /#([A-Za-z][A-Za-z0-9_-]{1,30})/g;
  while ((m = tagPattern.exec(text)) !== null) {
    upsert(entities, m[1]!, 'concept', 0.85);
  }

  // --- Pass 5: Version strings (v1.2.3, v0.7.0-alpha) ---
  const versionPattern = /\b(v\d+\.\d+(?:\.\d+)?(?:-[a-z]+)?)\b/gi;
  while ((m = versionPattern.exec(text)) !== null) {
    upsert(entities, m[1]!.toLowerCase(), 'technology', 0.80);
  }

  // Boost confidence for entities that appear multiple times
  for (const [name, entity] of entities) {
    const count = countOccurrences(lower, name.toLowerCase());
    if (count > 1) {
      entities.set(name, { ...entity, confidence: Math.min(0.99, entity.confidence + count * 0.02) });
    }
  }

  return Array.from(entities.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 20); // cap at 20 entities per memory
}

function upsert(map: Map<string, ExtractedEntity>, name: string, type: EntityType, confidence: number): void {
  const existing = map.get(name);
  if (!existing || existing.confidence < confidence) {
    map.set(name, { name, type, confidence });
  }
}

function classifyCamel(name: string, context: string): EntityType {
  const lower = name.toLowerCase();
  // Common tech suffixes
  if (TECH_SUFFIXES.some(s => lower.endsWith(s)) || lower.includes('db') || lower.includes('api')) {
    return 'technology';
  }
  // Common project patterns
  if (lower.includes('scout') || lower.includes('nexus') || lower.includes('gram') ||
      lower.includes('claw') || lower.includes('brain') || lower.includes('hub')) {
    return 'project';
  }
  // If mentioned near tech context words
  if (TECH_CONTEXT_WORDS.some(w => context.includes(w))) return 'technology';
  return 'project'; // CamelCase is most likely a project/product
}

function classifyMultiWord(name: string, context: string): EntityType {
  const lower = name.toLowerCase();
  const idx = context.indexOf(lower);
  if (idx === -1) return 'unknown';

  const before = context.slice(Math.max(0, idx - 30), idx);
  const after = context.slice(idx + lower.length, idx + lower.length + 30);
  const window = before + ' ' + after;

  if (PERSON_CONTEXT_WORDS.some(w => window.includes(w))) return 'person';
  if (LOCATION_CONTEXT.some(w => before.trim().endsWith(w))) return 'location';
  if (TECH_CONTEXT_WORDS.some(w => window.includes(w))) return 'technology';

  // Two capitalized words with common first names = person
  const words = name.split(' ');
  if (words.length === 2 && isLikelyFirstName(words[0]!)) return 'person';

  return 'concept';
}

function classifySingle(word: string, context: string): EntityType {
  const lower = word.toLowerCase();
  const idx = context.indexOf(lower);
  if (idx === -1) return 'unknown';

  const before = context.slice(Math.max(0, idx - 20), idx);
  const after = context.slice(idx + lower.length, idx + lower.length + 20);
  const window = before + ' ' + after;

  if (PERSON_CONTEXT_WORDS.some(w => window.includes(w))) return 'person';
  if (LOCATION_CONTEXT.some(w => before.trim().endsWith(w))) return 'location';

  // Known tech names
  if (['react', 'sqlite', 'postgres', 'docker', 'redis', 'python', 'typescript',
       'claude', 'openai', 'ollama', 'qdrant'].includes(lower)) return 'technology';

  return 'unknown'; // single words are too ambiguous without stronger signals
}

function isLikelyFirstName(word: string): boolean {
  // Very basic - common short English first names pattern
  return word.length >= 2 && word.length <= 12 && /^[A-Z][a-z]+$/.test(word);
}

function countOccurrences(text: string, term: string): number {
  let count = 0;
  let pos = 0;
  while ((pos = text.indexOf(term, pos)) !== -1) {
    count++;
    pos += term.length;
  }
  return count;
}

/**
 * Map entity type to a relation name for graph storage
 */
export function entityRelation(type: EntityType): string {
  switch (type) {
    case 'person': return 'involves_person';
    case 'project': return 'mentions_project';
    case 'technology': return 'uses_technology';
    case 'location': return 'located_in';
    case 'concept': return 'relates_to_concept';
    default: return 'related_to';
  }
}
