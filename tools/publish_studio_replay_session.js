#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

function slugify(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'studio-session';
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function yamlFrontmatter(obj) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      lines.push(`${key}:`);
      value.forEach((item) => lines.push(`  - "${String(item).replace(/"/g, '\\"')}"`));
    } else if (typeof value === 'object') {
      lines.push(`${key}: '${JSON.stringify(value).replace(/'/g, "''")}'`);
    } else if (typeof value === 'string' && (value.includes(':') || value.includes('"') || value.includes('\n'))) {
      lines.push(`${key}: "${value.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`);
    } else {
      lines.push(`${key}: ${value}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

function formatSequence(packet) {
  const sequence = Array.isArray(packet && packet.sequence) ? packet.sequence : [];
  return sequence.map((entry) => {
    const lane = entry.lane ? ` ${entry.lane}` : '';
    const bar = Number.isInteger(entry.bar) ? ` bar ${entry.bar}` : '';
    return `- ${entry.sequence}. ${entry.source_component || entry.event_type}${lane}${bar}: ${entry.message || entry.event_type}`;
  }).join('\n');
}

function buildStudioReplayMarkdown(packet) {
  const sessionId = packet.session_id || 'studio-session';
  const title = `Studio Replay - ${sessionId}`;
  const sequence = formatSequence(packet);
  const body = [
    '## What This Test Is',
    '',
    'Post-session replay packet from `empibeats.com/studio`.',
    '',
    'This page is for reviewing the studio decision sequence. It does not claim audio render, export, inspection, production readiness, or heard quality.',
    '',
    '## Replay Sequence',
    '',
    sequence || '- No replay events recorded.',
    '',
    '## Boundaries',
    '',
    '- Audio rendered: false',
    '- Audio exported: false',
    '- Audio inspected: false',
    '- Heard quality claim: false',
  ].join('\n');
  const fm = {
    title,
    description: 'Hidden studio replay page for EMPI Beats live iteration review.',
    date: new Date().toISOString(),
    session_id: sessionId,
    studio_replay: true,
    render_status: 'not_rendered',
    audio_rendered: false,
    audio_exported: false,
    audio_inspected: false,
    quality_claim: false,
    hide_from_home: true,
    noindex: true,
  };
  return `${yamlFrontmatter(fm)}\n\n${body}\n`;
}

function buildStudioReplayHtml(packet) {
  const sessionId = packet.session_id || 'studio-session';
  const title = `Studio Replay - ${sessionId}`;
  const sequence = Array.isArray(packet.sequence) ? packet.sequence : [];
  const rows = sequence.map((entry) => `<li><span>${escapeHtml(entry.source_component || entry.event_type)}</span> ${escapeHtml(entry.lane || 'studio')} bar ${escapeHtml(entry.bar)}: ${escapeHtml(entry.message || entry.event_type)}</li>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <main class="container">
    <article class="single session-detail container">
      <header>
        <h1>${escapeHtml(title)}</h1>
        <div class="session-meta">
          <span class="badge badge-stage">Studio Replay</span>
          <span class="badge badge-stage">No audio render claim</span>
        </div>
      </header>
      <p class="link-journal"><a href="/tests/">Back to all listening tests</a></p>
      <section class="studio-terminal" aria-label="Studio replay sequence">
        <div class="studio-terminal-head"><span>Replay Sequence</span><span>${sequence.length} events</span></div>
        <ol>${rows || '<li><span>Replay</span> no events recorded</li>'}</ol>
      </section>
    </article>
  </main>
</body>
</html>`;
}

function publishStudioReplay(packetPath, contentRoot, distRoot) {
  const packet = readJson(packetPath);
  const sessionId = packet.session_id || 'studio-session';
  const slug = slugify(sessionId);
  const testsContentDir = path.join(contentRoot, 'tests');
  const testsDistDir = path.join(distRoot, 'tests', slug);
  ensureDir(testsContentDir);
  ensureDir(testsDistDir);
  fs.writeFileSync(path.join(testsContentDir, `${slug}.md`), buildStudioReplayMarkdown(packet), 'utf8');
  fs.writeFileSync(path.join(testsDistDir, 'index.html'), buildStudioReplayHtml(packet), 'utf8');
  return {
    schema: 'empi_beat_skill_studio_replay_publish_result_v1',
    session_id: sessionId,
    slug,
    content_path: path.join(testsContentDir, `${slug}.md`),
    dist_path: path.join(testsDistDir, 'index.html'),
    url_path: `/tests/${slug}/`,
    audio_rendered: false,
    audio_exported: false,
    audio_inspected: false,
    quality_claim: false,
  };
}

function main() {
  const packetPath = process.argv[2];
  const contentRoot = process.argv[3] || path.join(__dirname, '..', 'content');
  const distRoot = process.argv[4] || path.join(__dirname, '..', 'public');
  if (!packetPath) {
    console.error('Usage: node tools/publish_studio_replay_session.js <replay_packet_json> [content_root] [dist_root]');
    process.exit(2);
  }
  const result = publishStudioReplay(packetPath, contentRoot, distRoot);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (require.main === module) main();

module.exports = {
  buildStudioReplayHtml,
  buildStudioReplayMarkdown,
  publishStudioReplay,
};
