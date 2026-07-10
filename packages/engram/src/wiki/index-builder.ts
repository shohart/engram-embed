export async function buildIndex(db: any): Promise<string> {
  const now = new Date().toISOString();
  const lines: string[] = [];

  lines.push('# Memory Index');
  lines.push('');
  lines.push(`Generated: ${now}`);
  lines.push('');

  // Recent log entries (last 5)
  let logEntries: any[] = [];
  try {
    logEntries = await db.all(
      `SELECT * FROM digest_log ORDER BY created_at DESC LIMIT 5`
    );
  } catch {
    // digest_log table may not exist yet
  }

  if (logEntries.length > 0) {
    lines.push('## Recent Activity');
    for (const entry of logEntries) {
      lines.push(`- ${entry.created_at}: ${entry.event_type} | ${entry.summary}`);
    }
    lines.push('');
  }

  // All current digests grouped by subtype
  const currentDigests = await db.all(
    `SELECT d.*,
       (SELECT COUNT(*) FROM memories m
        WHERE m.content LIKE '%' || d.slug || '%') as mention_count
     FROM digests d
     WHERE d.status = 'current'
     ORDER BY d.subtype, d.updated_at DESC`
  );

  const bySubtype: Record<string, any[]> = {};
  for (const d of currentDigests) {
    const st: string = d.subtype;
    if (!bySubtype[st]) bySubtype[st] = [];
    bySubtype[st].push(d);
  }

  const subtypeLabels: Record<string, string> = {
    entity: 'Entities',
    topic: 'Topics',
    source: 'Sources',
    synthesis: 'Synthesis',
  };

  for (const [subtype, digests] of Object.entries(bySubtype)) {
    const label = subtypeLabels[subtype] ?? subtype;
    lines.push(`## ${label} (${digests.length})`);
    lines.push(`| Slug | Mentions | Last Updated | Confidence |`);
    lines.push(`|------|----------|--------------|------------|`);
    for (const d of digests) {
      lines.push(
        `| ${d.slug} | ${d.mention_count ?? 0} | ${d.updated_at} | ${((d.confidence ?? 0.5) * 100).toFixed(0)}% |`
      );
    }
    lines.push('');
  }

  // Stale digests
  const staleDigests = await db.all(
    `SELECT * FROM digests WHERE status = 'stale' ORDER BY updated_at DESC`
  );

  if (staleDigests.length > 0) {
    lines.push('## Stale Digests');
    for (const d of staleDigests) {
      lines.push(`- ${d.slug} (last updated: ${d.updated_at})`);
    }
    lines.push('');
  }

  // Source memories with no digest (not referenced by any digest's source_refs)
  let unreferencedMemories: any[] = [];
  try {
    unreferencedMemories = await db.all(
      `SELECT m.id, m.timestamp, m.content
       FROM memories m
       WHERE NOT EXISTS (
         SELECT 1 FROM digests d
         WHERE d.source_refs LIKE '%' || m.id || '%'
           AND d.status = 'current'
       )
       ORDER BY m.timestamp DESC
       LIMIT 20`
    );
  } catch {
    // memories table may not exist in edge cases
  }

  if (unreferencedMemories.length > 0) {
    lines.push('## Sources Pending Digest');
    for (const m of unreferencedMemories) {
      const preview = (m.content as string).slice(0, 80).replace(/\n/g, ' ');
      lines.push(`- memory_id: ${m.id} (${m.timestamp}, "${preview}...")`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
