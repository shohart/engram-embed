import { Engram, TemporalQuery } from '../dist/index';

async function main() {
  // Create in-memory instance for demo
  const memory = new Engram({ dbPath: ':memory:' });
  
  console.log('🧠 Engram Temporal Recall Demo\n');
  
  // Seed some memories with different timestamps
  const now = new Date();
  
  // Create memories spread across different days
  const memories = [
    { content: 'Discussed project roadmap for Q1', daysAgo: 0, role: 'user' as const },
    { content: 'Agreed on priorities: auth, billing, dashboard', daysAgo: 0, role: 'assistant' as const },
    { content: 'Need to fix the authentication bug', daysAgo: 1, role: 'user' as const },
    { content: 'Bug is in the JWT validation middleware', daysAgo: 1, role: 'assistant' as const },
    { content: 'Launched the new landing page', daysAgo: 2, role: 'user' as const },
    { content: 'Great work on the design! Conversion up 15%', daysAgo: 2, role: 'assistant' as const },
    { content: 'Weekly team meeting notes', daysAgo: 5, role: 'user' as const },
    { content: 'Reviewed sprint progress, on track for launch', daysAgo: 5, role: 'assistant' as const },
    { content: 'User feedback: need dark mode', daysAgo: 7, role: 'user' as const },
    { content: 'Added to backlog for next sprint', daysAgo: 7, role: 'assistant' as const },
  ];
  
  // Store memories with adjusted timestamps
  for (const m of memories) {
    const timestamp = new Date(now);
    timestamp.setDate(timestamp.getDate() - m.daysAgo);
    timestamp.setHours(14, 30, 0, 0); // 2:30 PM for consistency
    
    // @ts-ignore - manually setting timestamp for demo
    const entry = await memory.remember('demo_session', m.content, m.role);
    // Override timestamp for demo purposes
    await memory['db'].run(
      'UPDATE memories SET timestamp = ? WHERE id = ?',
      [timestamp.getTime(), entry.id]
    );
  }
  
  console.log('✅ Seeded 10 memories across the last 7 days\n');
  
  // Demo 1: Yesterday's memories
  console.log('📅 Yesterday:');
  const yesterday = await memory.recallByTime('demo_session', 'yesterday');
  console.log(`   Found ${yesterday.entries.length} entries from ${yesterday.range.description}`);
  for (const entry of yesterday.entries.reverse()) {
    console.log(`   • [${entry.role}] ${entry.content}`);
  }
  console.log();
  
  // Demo 2: Last 3 days
  console.log('📅 Last 3 days:');
  const recent = await memory.recallRecent('demo_session', 3);
  console.log(`   Found ${recent.entries.length} entries`);
  console.log(`   Since: ${recent.since.toDateString()}\n`);
  
  // Demo 3: Search within time range
  console.log('🔍 "bug" mentions in the last week:');
  const bugMentions = await memory.recallByTime('demo_session', 'last week', 'bug');
  console.log(`   Found ${bugMentions.entries.length} entries`);
  for (const entry of bugMentions.entries) {
    console.log(`   • ${entry.timestamp.toDateString()}: ${entry.content}`);
  }
  console.log();
  
  // Demo 4: Daily summary
  console.log('📊 Daily Activity Summary:');
  const summary = await memory.dailySummary('demo_session', 7);
  for (const day of summary) {
    console.log(`   ${day.date.toDateString()}: ${day.count} entries`);
  }
  console.log();
  
  // Demo 5: Temporal parser standalone
  console.log('🔧 Temporal Parser Examples:');
  const parser = new TemporalQuery();
  const examples = [
    'today',
    'yesterday', 
    '3 days ago',
    'last week',
    'this week',
    'last monday',
    'recent',
  ];
  
  for (const expr of examples) {
    const range = parser.parse(expr);
    if (range) {
      console.log(`   "${expr}" → ${range.start.toDateString()} to ${range.end.toDateString()}`);
    }
  }
  console.log();
  
  // Demo 6: Temporal stats
  console.log('📈 Temporal Statistics:');
  const stats = await memory.temporalStats('demo_session', 7);
  for (const day of stats.slice(0, 5)) {
    const roles = Object.entries(day.byRole)
      .map(([r, c]) => `${r}:${c}`)
      .join(', ');
    console.log(`   ${day.date}: ${day.count} entries (${roles})`);
  }
  
  await memory.close();
  console.log('\n✨ Demo complete!');
}

main().catch(console.error);
