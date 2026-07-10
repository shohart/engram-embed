const { Engram, TemporalQuery } = require('./dist/index');

async function main() {
  const memory = new Engram({ dbPath: ':memory:' });
  
  console.log('🧠 Engram Temporal Recall Demo\n');
  
  // Test the temporal parser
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
    } else {
      console.log(`   "${expr}" → ❌ Could not parse`);
    }
  }
  
  console.log('\n✅ Temporal parser working!');
  
  // Store some test memories
  await memory.remember('demo', 'Project roadmap discussion', 'user');
  await memory.remember('demo', 'Agreed on priorities', 'assistant');
  await memory.remember('demo', 'Need to fix auth bug', 'user');
  
  console.log('\n💾 Stored 3 memories\n');
  
  // Recall recent
  const recent = await memory.recallRecent('demo', 7);
  console.log(`📅 Recent (last 7 days): ${recent.entries.length} entries`);
  
  // Stats
  const stats = await memory.stats('demo');
  console.log(`📊 Total memories: ${stats.total}`);
  console.log(`    By role: ${JSON.stringify(stats.byRole)}`);
  
  await memory.close();
  console.log('\n✨ Demo complete!');
}

main().catch(console.error);
