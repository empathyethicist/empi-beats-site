#!/usr/bin/env node
/**
 * prebuild.js — Transform VPS evidence JSON into Hugo-compatible markdown.
 *
 * Usage: node tools/prebuild.js [--dry-run] [evidence_path]
 * Default path: /opt/empi/evidence
 *
 * Scans sessions/meta.json, reflections (.json+.png pairs), MAP frames
 * (nested empi-primary/<uuid>/frames.jsonl), and best_render_archive/highlights
 * to generate Hugo content pages with YAML frontmatter.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function loadDiscoveryHumanization() {
  const candidates = [
    path.join(__dirname, '..', '..', 'empi-house', 'server', 'shared', 'discovery_humanization.js'),
    '/opt/empi/shared/discovery_humanization.js',
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (_) {}
  }
  throw new Error('discovery_humanization.js could not be resolved');
}

const {
  summarizeDiscoveryTree,
  buildDiscoveryMarkdown,
} = loadDiscoveryHumanization();

const rawArgs = process.argv.slice(2);
const dryRun = rawArgs.includes('--dry-run');
const fullRebuild = rawArgs.includes('--full-rebuild');
const explicitSurfaces = rawArgs.filter((arg) => arg.startsWith('--surface=')).map((arg) => arg.slice('--surface='.length)).filter(Boolean);
const explicitSessionIds = rawArgs.filter((arg) => arg.startsWith('--session-id=')).map((arg) => arg.slice('--session-id='.length)).filter(Boolean);
const evidencePath = rawArgs.filter(a => !a.startsWith('--'))[0] || '/opt/empi/evidence';
const contentDir = path.join(__dirname, '..', 'content');
const queuePath = path.join(evidencePath, 'site_prebuild_dirty_queue.json');
const manifestPath = path.join(__dirname, '..', '.cache', 'prebuild-manifest.json');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJSON(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return null;
  }
}

function readJSONL(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch (e) { return null; } })
      .filter(Boolean);
  } catch (e) {
    return [];
  }
}

function ensureUnique(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || '').trim()).filter(Boolean)));
}

function readManifest() {
  return readJSON(manifestPath) || { version: 1, last_run_at: null, runs: [] };
}

function writeManifest(manifest) {
  if (dryRun) return;
  ensureDir(path.dirname(manifestPath));
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

function fingerprintTargets(targets) {
  return crypto.createHash('sha1').update(JSON.stringify(targets)).digest('hex');
}

function readDirtyQueue() {
  return readJSON(queuePath) || { version: 1, items: [] };
}

function drainDirtyQueue() {
  const payload = readDirtyQueue();
  if (!dryRun) {
    ensureDir(path.dirname(queuePath));
    fs.writeFileSync(queuePath, JSON.stringify({ version: 1, items: [] }, null, 2));
  }
  return payload;
}

function resolveBuildTargets() {
  if (fullRebuild) {
    return { mode: 'full', surfaces: ['journal', 'tests', 'discovery', 'reflections', 'sketches', 'music', 'status'], sessionIds: [] };
  }
  if (explicitSurfaces.length > 0 || explicitSessionIds.length > 0) {
    return {
      mode: 'targeted',
      surfaces: explicitSurfaces.length > 0 ? ensureUnique(explicitSurfaces) : ['journal', 'tests', 'discovery', 'reflections', 'sketches', 'music', 'status'],
      sessionIds: ensureUnique(explicitSessionIds),
    };
  }
  const dirty = drainDirtyQueue();
  const surfaces = ensureUnique((dirty.items || []).flatMap((item) => Array.isArray(item.surfaces) ? item.surfaces : []));
  const sessionIds = ensureUnique((dirty.items || []).map((item) => item.session_id));
  if (surfaces.length === 0 && sessionIds.length === 0) {
    return { mode: 'noop', surfaces: [], sessionIds: [] };
  }
  return { mode: 'incremental', surfaces, sessionIds };
}

function shouldRunSurface(targets, surface) {
  return targets.mode === 'full' || targets.surfaces.includes(surface);
}

function filterSessionDirs(dirs, sessionIds, predicate) {
  const allowed = new Set(ensureUnique(sessionIds));
  return dirs.filter((d) => {
    if (predicate && !predicate(d)) return false;
    if (allowed.size === 0) return true;
    return allowed.has(d);
  });
}

function yamlFrontmatter(obj) {
  let lines = ['---'];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      lines.push(`${k}:`);
      v.forEach(item => lines.push(`  - "${String(item).replace(/"/g, '\\"')}"`));
    } else if (typeof v === 'object') {
      lines.push(`${k}: '${JSON.stringify(v).replace(/'/g, "''")}'`);
    } else if (typeof v === 'string' && (v.includes(':') || v.includes('"') || v.includes('\n'))) {
      lines.push(`${k}: "${v.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`);
    } else {
      lines.push(`${k}: ${v}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

function slugify(str) {
  return String(str).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function summarizeCompositionPhase(meta) {
  const phase = meta && meta.composition_phase_summary;
  if (!phase || typeof phase !== 'object') return null;
  return {
    genre: phase.genre || null,
    template: phase.template_id || null,
    mode: phase.mode || null,
    status: phase.execution_status || null,
    prompt: phase.prompt_context || null,
  };
}

function buildCompositionSection(summary) {
  if (!summary) return '';
  return [
    '## Studio Composition Phase',
    '',
    `- Genre: ${summary.genre || 'unknown'}`,
    `- Template: ${summary.template || 'unknown'}`,
    `- Mode: ${summary.mode || 'unknown'}`,
    `- Status: ${summary.status || 'unknown'}`,
    `- Prompt: ${summary.prompt || 'none'}`,
  ].join('\n');
}

function getPracticeComposition(meta) {
  return (meta && meta.studio_composition)
    || (meta && meta.composition_phase_result && meta.composition_phase_result.composition)
    || null;
}

function hasComponentizedRealizationSpec(meta) {
  const request = meta && meta.realization_request;
  const spec = request && request.realization_spec;
  return !!(spec && Array.isArray(spec.component_ids) && spec.component_ids.length > 0);
}

function hasPatternEnginePlanAdherence(meta) {
  const composition = getPracticeComposition(meta);
  const execution = (meta && meta.studio_composition_execution)
    || (meta && meta.composition_phase_result && meta.composition_phase_result.execution)
    || (meta && meta.realization_request && meta.realization_request.studio_composition_execution)
    || null;
  const compositionSource = (composition && composition.composition_source)
    || (meta && meta.realization_request && meta.realization_request.studio_composition && meta.realization_request.studio_composition.composition_source)
    || null;
  return compositionSource === 'pattern_engine' && execution && execution.mode === 'plan-adherence';
}

function isTestRender(meta) {
  const composition = getPracticeComposition(meta);
  if (composition && composition.motivation === 'qa_probe') return true;
  return hasComponentizedRealizationSpec(meta) && hasPatternEnginePlanAdherence(meta);
}

function removeIfExists(filepath) {
  if (!fs.existsSync(filepath)) return;
  if (dryRun) {
    console.log('[DRY RUN] Would remove:', path.basename(filepath));
    return;
  }
  try { fs.unlinkSync(filepath); } catch (_) {}
}

function collectTestComponentIds(meta) {
  const ids = new Set();
  const request = meta && meta.realization_request;
  const spec = request && request.realization_spec;
  const componentIds = spec && Array.isArray(spec.component_ids) ? spec.component_ids : [];
  componentIds.forEach(id => {
    if (id) ids.add(String(id));
  });
  return Array.from(ids);
}

function buildHumanTestLabel(meta, fallbackId) {
  const composition = getPracticeComposition(meta);
  const raw = (composition && composition.creative_direction) || meta.creative_direction || meta.title || fallbackId;
  let cleaned = String(raw || '')
    .replace(/^compose\s+(a\s+)?deterministic\s+/i, '')
    .replace(/^compose\s+/i, '')
    .replace(/\.\s*keep it nrt-safe.*$/i, '')
    .replace(/\.\s*with no .*$/i, '')
    .replace(/\.\s*no buffer playback.*$/i, '')
    .replace(/\.\s*fully nrt-safe.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.]+$/, '');
  if (!cleaned) cleaned = fallbackId;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function writeFile(filepath, content) {
  if (dryRun) {
    console.log('[DRY RUN] Would write:', path.basename(filepath));
    return;
  }
  fs.writeFileSync(filepath, content);
}

function copyFile(src, dest) {
  if (dryRun) {
    console.log('[DRY RUN] Would copy:', path.basename(src), '→', path.basename(dest));
    return;
  }
  fs.copyFileSync(src, dest);
}

function sweepFailedAttemptEntries(outDir) {
  if (!fs.existsSync(outDir)) return 0;
  let removed = 0;
  const files = fs.readdirSync(outDir).filter(f => f.endsWith('.md'));
  for (const file of files) {
    const filePath = path.join(outDir, file);
    let body = '';
    try { body = fs.readFileSync(filePath, 'utf8'); } catch (_) { continue; }
    if (/^type:\s*attempt\b/m.test(body) || /^render_status:\s*failed\b/m.test(body)) {
      if (dryRun) {
        console.log('[DRY RUN] Would remove failed attempt entry:', file);
      } else {
        try { fs.unlinkSync(filePath); } catch (_) { continue; }
      }
      removed++;
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// 1. Journal — Practice (P*) + Creative Studio (UUID) sessions
// ---------------------------------------------------------------------------

function generateJournal(opts) {
  opts = opts || {};
  const sessionsDir = path.join(evidencePath, 'sessions');
  if (!fs.existsSync(sessionsDir)) {
    console.log('  No sessions directory at', sessionsDir);
    return 0;
  }

  const outDir = path.join(contentDir, 'journal');
  ensureDir(outDir);
  const sweptFailedAttempts = sweepFailedAttemptEntries(outDir);
  if (sweptFailedAttempts > 0) {
    console.log(`  Swept ${sweptFailedAttempts} failed attempt journal entr${sweptFailedAttempts === 1 ? 'y' : 'ies'}`);
  }

  let count = 0;
  const dirs = filterSessionDirs(fs.readdirSync(sessionsDir), opts.sessionIds, (d) => {
    try { return fs.statSync(path.join(sessionsDir, d)).isDirectory(); } catch { return false; }
  });

  for (const dir of dirs) {
    const sessionPath = path.join(sessionsDir, dir);
    const discoveryTree = readJSON(path.join(sessionPath, 'discovery_tree.json'));
    const meta = readJSON(path.join(sessionPath, 'meta.json'));
    if (!meta) continue;

    // Route non-Journal content to their own generators
    if (dir.startsWith('R')) continue;  // Reflections
    if (dir.startsWith('D')) continue;  // Discovery

    // 2026-04-11 filter: skip Slack-driven ephemeral sessions. Slack
    // direction listener + dwell chat create transient /sessions/slack-*
    // directories for every Slack message (including channel description
    // events). These are NOT practice journal entries — they're chat
    // artifacts. Filter them out by the `slack-` basename prefix.
    // See docs/contracts/sentinel/proactive-communication.v1.md §#PC-4
    // (venue inbox is the surface for Slack-driven interactions, not the
    // public journal).
    if (dir.toLowerCase().startsWith('slack-') || dir.toLowerCase().startsWith('slack_')) continue;
    if (isTestRender(meta)) {
      removeIfExists(path.join(outDir, slugify(dir) + '.md'));
      continue;
    }

    // Detect session type by schema
    const hasInteractions = fs.existsSync(path.join(sessionPath, 'interactions.jsonl'));
    const hasSummary = fs.existsSync(path.join(sessionPath, 'summary.md'));
    const hasReflectionJson = fs.existsSync(path.join(sessionPath, 'reflection.json'));
    const isCreativeStudio = hasSummary && hasReflectionJson && !hasInteractions;

    // ── Creative Studio session (UUID-named) ──────────────────────────────
    if (isCreativeStudio) {
      const refl = readJSON(path.join(sessionPath, 'reflection.json')) || {};
      const composition = summarizeCompositionPhase(meta);
      const fiveThings = refl.five_things || {};
      const scores = Object.values(fiveThings);
      const allZero = scores.length > 0 && scores.every(v => v === 0 || v === null || v === undefined);
      const hasOutput = (refl.cycles_reflected || 0) > 0 && !allZero;

      // Filter out learning sessions (no output, all-zero scores)
      if (!hasOutput) continue;

      // Synthetic title from date + type
      const startTime = meta.start_time || meta.started || refl.generated_at;
      const dateStr = startTime
        ? new Date(startTime).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })
        : 'Unknown Date';
      const sessionType = (meta.type || 'session').replace(/_/g, ' ');
      const syntheticTitle = `Creative Session — ${dateStr}, ${sessionType}`;

      // Body from reflection + summary
      const rawMapFrame = refl.map_states_frame || '';
      const mapStatesFrame = rawMapFrame.replace(/<[^>]+>/g, '').trim();
      const mapStates = parseXmlFrameString(rawMapFrame);
      const rationale = refl.five_things_rationale || '';
      let summaryMd = '';
      try { summaryMd = fs.readFileSync(path.join(sessionPath, 'summary.md'), 'utf8'); } catch (_) {}
      const summaryHasCompositionSection = /(^|\n)##\s+Studio Composition Phase\b/i.test(summaryMd);

      const bodyParts = [];
      if (mapStatesFrame) bodyParts.push('## Reflection\n\n' + mapStatesFrame);
      if (rationale) bodyParts.push('## Five Things\n\n' + rationale);
      if (composition && !summaryHasCompositionSection) bodyParts.push(buildCompositionSection(composition));
      if (summaryMd) bodyParts.push('## Summary\n\n' + summaryMd);
      const body = bodyParts.join('\n\n');

      const fm = {
        title: syntheticTitle,
        date: startTime || new Date().toISOString(),
        type: meta.type || '',
        cycles: meta.cycles_completed || 0,
        duration_ms: meta.duration_ms || 0,
        session_id: meta.session_id || dir,
        session_class: 'creative',
      };
      if (mapStates.length > 0) fm.map_states = mapStates;
      if (composition) {
        if (composition.genre) fm.composition_genre = composition.genre;
        if (composition.template) fm.composition_template = composition.template;
        if (composition.mode) fm.composition_mode = composition.mode;
        if (composition.status) fm.composition_status = composition.status;
        if (composition.prompt) fm.composition_prompt = composition.prompt;
      }

      writeFile(path.join(outDir, slugify(dir) + '.md'), yamlFrontmatter(fm) + '\n\n' + body + '\n');
      count++;
      continue;
    }

    // ── NRT Practice session (P*-named) ───────────────────────────────────
    const id = meta.session_id || dir;
    const decision = meta.decision || {};
    const composition = summarizeCompositionPhase(meta);

    const isAttempt = meta.render_ok === false;
    if (isAttempt) continue;

    // Extract journal/prose from interactions
    const interactions = readJSONL(path.join(sessionPath, 'interactions.jsonl'));
    const journal = interactions
      .map(i => i.prose || i.full_response || '')
      .filter(Boolean)
      .join('\n\n');

    // Build fingerprint string if available
    let fingerprint = '';
    const fp = meta.fingerprint_scores || meta.fingerprint;
    if (fp && typeof fp === 'object') {
      fingerprint = [
        fp.pocket, fp.frequency_clarity || fp.freq_clarity,
        fp.density_balance || fp.density_bal,
        fp.timing_intention || fp.timing_int,
        fp.energy_arc, fp.timbral_coherence || fp.timbral_coh
      ].filter(v => v !== undefined).join(',');
    }

    // Audio path
    let audio = '';
    if (meta.wav_filename) {
      audio = '/audio/' + path.basename(meta.wav_filename);
    } else if (meta.audio_file) {
      audio = '/audio/' + path.basename(meta.audio_file);
    }

    const fm = {
      title: meta.title || `Session ${id}`,
      date: meta.started || meta.timestamp || new Date().toISOString(),
      type: meta.type || '',
      domain: meta.domain || '',
      genre: meta.genre || meta.domain || '',
      duration: decision.duration || meta.duration || '',
      intent: decision.intent || '',
      rationale: decision.rationale || '',
      session_id: id,
      session_class: 'practice',
      render_status: 'success',
    };

    if (fingerprint) { fm.fingerprint = fingerprint; fm.hasRadar = true; }
    if (audio) fm.audio = audio;
    if (meta.completed) fm.completed = meta.completed;
    if (meta.intent_stack) fm.intent_stack = meta.intent_stack;
    if (composition) {
      if (composition.genre) fm.composition_genre = composition.genre;
      if (composition.template) fm.composition_template = composition.template;
      if (composition.mode) fm.composition_mode = composition.mode;
      if (composition.status) fm.composition_status = composition.status;
      if (composition.prompt) fm.composition_prompt = composition.prompt;
    }

    const practiceBodyParts = [];
    if (composition) practiceBodyParts.push(buildCompositionSection(composition));
    if (journal) practiceBodyParts.push(journal);
    const practiceBody = practiceBodyParts.join('\n\n');

    writeFile(path.join(outDir, slugify(id) + '.md'), yamlFrontmatter(fm) + '\n\n' + (practiceBody || '') + '\n');
    count++;
  }

  return count;
}

// ---------------------------------------------------------------------------
// 1a. Tests — QA probe sessions (hidden from main site navigation)
// ---------------------------------------------------------------------------

function generateTests(opts) {
  opts = opts || {};
  const sessionsDir = path.join(evidencePath, 'sessions');
  if (!fs.existsSync(sessionsDir)) return 0;

  const outDir = path.join(contentDir, 'tests');
  const audioDir = path.join(__dirname, '..', 'static', 'audio', 'tests');
  ensureDir(outDir);
  ensureDir(audioDir);

  let count = 0;
  const dirs = filterSessionDirs(fs.readdirSync(sessionsDir), opts.sessionIds, (d) => {
    if (!d.startsWith('P')) return false;
    try { return fs.statSync(path.join(sessionsDir, d)).isDirectory(); } catch { return false; }
  });

  for (const sessionId of dirs) {
    const sessionPath = path.join(sessionsDir, sessionId);
    const meta = readJSON(path.join(sessionPath, 'meta.json'));
    if (!meta || !isTestRender(meta)) continue;
    if (meta.render_ok !== true) continue;

    const wavPath = pickCanonicalWav(sessionPath);
    if (!wavPath) continue;

    const mp3Name = sessionId.toLowerCase() + '.mp3';
    const mp3Path = path.join(audioDir, mp3Name);
    if (!convertWavToMp3(wavPath, mp3Path)) continue;

    const composition = getPracticeComposition(meta);
    const componentIds = collectTestComponentIds(meta);
    const brief = buildHumanTestLabel(meta, sessionId);
    const titleLabel = meta.title || brief;
    const interactions = readJSONL(path.join(sessionPath, 'interactions.jsonl'));
    const journal = interactions
      .map(i => i.prose || i.full_response || '')
      .filter(Boolean)
      .join('\n\n');

    const fm = {
      title: `QA Test — ${titleLabel}`,
      description: 'Hidden QA listening page for EMPI render probe verification.',
      date: meta.started || meta.completed || new Date().toISOString(),
      session_id: sessionId,
      genre: (composition && composition.genre) || meta.genre || meta.domain || '',
      audio: '/audio/tests/' + mp3Name,
      render_status: 'success',
      test_label: titleLabel,
      test_brief: brief,
      creative_direction: (composition && composition.creative_direction) || null,
      composition_template: (composition && composition.template_id) || null,
      test_components: componentIds,
      hide_from_home: true,
      noindex: true,
    };

    const bodyParts = [
      '## What This Test Is',
      '',
      brief,
    ];

    if (composition && composition.creative_direction) {
      bodyParts.push('', '## Full Prompt', '', composition.creative_direction);
    }
    if (componentIds.length > 0) {
      bodyParts.push('', '## Selected Components', '', componentIds.map(id => `- ${id}`).join('\n'));
    }
    if (journal) {
      bodyParts.push('', '## Session Notes', '', journal);
    }

    writeFile(path.join(outDir, slugify(sessionId) + '.md'), yamlFrontmatter(fm) + '\n\n' + bodyParts.join('\n') + '\n');
    count++;
  }

  return count;
}

// ---------------------------------------------------------------------------
// 1b. Discovery — listening sessions (D*)
// ---------------------------------------------------------------------------

function generateDiscovery(opts) {
  opts = opts || {};
  const sessionsDir = path.join(evidencePath, 'sessions');
  if (!fs.existsSync(sessionsDir)) return 0;

  const outDir = path.join(contentDir, 'discovery');
  ensureDir(outDir);

  let count = 0;
  const dirs = filterSessionDirs(fs.readdirSync(sessionsDir), opts.sessionIds, (d) => {
    if (!d.startsWith('D')) return false;
    try { return fs.statSync(path.join(sessionsDir, d)).isDirectory(); } catch { return false; }
  });

  for (const dir of dirs) {
    const sessionPath = path.join(sessionsDir, dir);
    const discoveryTree = readJSON(path.join(sessionPath, 'discovery_tree.json'));
    const meta = readJSON(path.join(sessionPath, 'meta.json'));
    if (!meta) continue;

    const interactions = readJSONL(path.join(sessionPath, 'interactions.jsonl'));

    // Extract listening insights from interactions (expanded field set)
    const notes = interactions
      .map(i => i.prose || i.full_response || i.content || i.opinion || i.insight || '')
      .filter(Boolean)
      .join('\n\n');

    // Additional content sources: listening_insights.json
    const listeningInsights = readJSON(path.join(sessionPath, 'listening_insights.json'));
    const trackEntries = [];
    let earSummary = '';

    if (listeningInsights) {
      // listening_insights.json may be an object or array
      const items = Array.isArray(listeningInsights) ? listeningInsights : [listeningInsights];
      for (const item of items) {
        if (item.ear_summary) earSummary = earSummary || item.ear_summary;
        if (item.track || item.title || item.artist) {
          const trackLabel = [item.artist, item.title || item.track].filter(Boolean).join(' — ');
          const opinion = item.opinion || item.insight || '';
          trackEntries.push(trackLabel + (opinion ? ': ' + opinion : ''));
        }
        // Handle nested tracks array
        if (Array.isArray(item.tracks)) {
          for (const t of item.tracks) {
            const tLabel = [t.artist, t.title || t.track].filter(Boolean).join(' — ');
            const tOpinion = t.opinion || t.insight || '';
            trackEntries.push(tLabel + (tOpinion ? ': ' + tOpinion : ''));
          }
        }
      }
    }

    // Additional content sources: individual listening/*.json files
    const listeningDir = path.join(sessionPath, 'listening');
    if (fs.existsSync(listeningDir)) {
      try {
        const listeningFiles = fs.readdirSync(listeningDir).filter(f => f.endsWith('.json'));
        for (const lf of listeningFiles) {
          const ld = readJSON(path.join(listeningDir, lf));
          if (!ld) continue;
          if (ld.ear_summary) earSummary = earSummary || ld.ear_summary;
          const lLabel = [ld.artist, ld.title || ld.track].filter(Boolean).join(' — ');
          const lOpinion = ld.opinion || ld.insight || '';
          if (lLabel) trackEntries.push(lLabel + (lOpinion ? ': ' + lOpinion : ''));
        }
      } catch (_) {}
    }

    // Also extract ear_summary from interactions
    if (!earSummary) {
      for (const i of interactions) {
        if (i.ear_summary) { earSummary = i.ear_summary; break; }
      }
    }

    const discoverySummary = discoveryTree && discoveryTree.human_summary
      ? discoveryTree.human_summary
      : summarizeDiscoveryTree(discoveryTree || {
        session_id: meta.session_id || dir,
        initial_seed: meta.seed_topic || '',
        seed_mode: meta.seed_mode || null,
        entries: [],
        session_summary: {
          total_entries: meta.total_hops || meta.hops || 0,
          termination: meta.termination_reason || meta.termination || '',
        },
      });
    const discoveryNarrative = discoverySummary && discoverySummary.discovery_narrative
      ? discoverySummary.discovery_narrative
      : null;

    const fallbackNotes = trackEntries.length > 0
      ? trackEntries.map(t => '- ' + t).join('\n') + (notes ? '\n\n' + notes : '')
      : notes;
    const publicSummary = Object.assign({}, discoverySummary, {
      brief: (discoveryNarrative && discoveryNarrative.editorial && discoveryNarrative.editorial.public_brief)
        || discoverySummary.public_brief
        || discoverySummary.brief,
      public_brief: (discoveryNarrative && discoveryNarrative.editorial && discoveryNarrative.editorial.public_brief)
        || discoverySummary.public_brief
        || discoverySummary.brief,
    });
    const body = buildDiscoveryMarkdown(publicSummary, fallbackNotes, earSummary);

    const id = meta.session_id || dir;
    const title = meta.title || meta.seed_topic || `Discovery ${id}`;

    const fm = {
      title: title.startsWith('Discovery') ? title : `Discovery: ${title}`,
      date: meta.started || meta.timestamp || new Date().toISOString(),
      session_id: id,
      hops: meta.total_hops || meta.hops || '',
      tracks_listened: meta.tracks_listened || '',
      seed_topic: meta.seed_topic || '',
      termination: meta.termination_reason || meta.termination || '',
      seed_mode: discoverySummary.seed_mode || meta.seed_mode || '',
      seed_mode_label: discoverySummary.seed_mode_label || '',
      summary_brief: publicSummary.public_brief || publicSummary.brief || '',
      next_move: publicSummary.next_move || '',
      liked_topics: discoverySummary.liked_topics || [],
      followed_leads: discoverySummary.followed_leads || [],
      resisted_topics: discoverySummary.resisted_topics || [],
    };

    writeFile(path.join(outDir, slugify(id) + '.md'), yamlFrontmatter(fm) + '\n\n' + (body || '') + '\n');
    count++;
  }

  return count;
}

// ---------------------------------------------------------------------------
// 2. Reflections — written reflections (R*) + creative session reflections
// ---------------------------------------------------------------------------

function generateReflections(opts) {
  opts = opts || {};
  const sessionsDir = path.join(evidencePath, 'sessions');
  if (!fs.existsSync(sessionsDir)) return 0;

  const outDir = path.join(contentDir, 'journal');
  ensureDir(outDir);

  let count = 0;
  const dirs = filterSessionDirs(fs.readdirSync(sessionsDir), opts.sessionIds, (d) => {
    if (!d.startsWith('R')) return false;
    try { return fs.statSync(path.join(sessionsDir, d)).isDirectory(); } catch { return false; }
  });

  for (const dir of dirs) {
    const sessionPath = path.join(sessionsDir, dir);
    const meta = readJSON(path.join(sessionPath, 'meta.json'));
    const reflectionMdPath = path.join(sessionPath, 'reflection.md');
    if (!meta || !fs.existsSync(reflectionMdPath)) continue;

    let body = '';
    try { body = fs.readFileSync(reflectionMdPath, 'utf8'); } catch (_) {}

    const fm = {
      title: meta.title || `Reflection ${dir}`,
      date: meta.started || meta.created || meta.completed || new Date().toISOString(),
      type: 'reflection',
      quality_score: meta.quality_score || '',
      quality_level: meta.quality_level || '',
      session_id: dir,
      reflection_class: 'cross-session',
    };

    if (meta.has_interests_update) fm.has_interests_update = meta.has_interests_update;
    if (meta.has_practice_request) fm.has_practice_request = meta.has_practice_request;

    writeFile(path.join(outDir, slugify(dir) + '.md'), yamlFrontmatter(fm) + '\n\n' + body + '\n');
    count++;
  }

  // ── Creative studio session reflections (per-session, from reflection.json) ──
  const uuidDirs = filterSessionDirs(fs.readdirSync(sessionsDir), opts.sessionIds, (d) => {
    if (d.startsWith('P') || d.startsWith('R') || d.startsWith('D')) return false;
    if (d.startsWith('L') || d.startsWith('C')) return false;
    try { return fs.statSync(path.join(sessionsDir, d)).isDirectory(); } catch { return false; }
  });

  for (const dir of uuidDirs) {
    const sessionPath = path.join(sessionsDir, dir);
    const reflPath = path.join(sessionPath, 'reflection.json');
    if (!fs.existsSync(reflPath)) continue;

    const refl = readJSON(reflPath);
    if (!refl) continue;

    // Strip XML tags from map_states_frame to get clean prose
    const rawFrame = (refl.map_states_frame || '').trim();
    if (!rawFrame || rawFrame.length < 100) continue;

    const cleanText = rawFrame
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const meta = readJSON(path.join(sessionPath, 'meta.json')) || {};
    const rationale = refl.five_things_rationale || '';

    const dateStr = refl.generated_at || meta.start_time || meta.started || '';
    const shortDate = dateStr
      ? new Date(dateStr).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' })
      : 'Session Reflection';

    const mapStates = parseXmlFrameString(rawFrame);

    const fm = {
      title: `Session Reflection — ${shortDate}`,
      date: dateStr || new Date().toISOString(),
      type: 'reflection',
      session_id: dir,
      reflection_class: 'session',
      cycles: refl.cycles_reflected || meta.cycles_completed || 0,
    };
    if (mapStates.length > 0) fm.map_states = mapStates;

    const body = cleanText + (rationale ? '\n\n**Five Things rationale:** ' + rationale : '');

    writeFile(path.join(outDir, slugify('session-' + dir) + '.md'), yamlFrontmatter(fm) + '\n\n' + body + '\n');
    count++;
  }

  return count;
}

// ---------------------------------------------------------------------------
// 2b. Sketches — p5.js visual drawings from legacy reflections dir
// ---------------------------------------------------------------------------

function generateSketches() {
  const sketchesDir = path.join(evidencePath, 'reflections');
  if (!fs.existsSync(sketchesDir)) return 0;

  const outDir = path.join(contentDir, 'sketches');
  ensureDir(outDir);

  const imgDir = path.join(__dirname, '..', 'static', 'img', 'sketches');
  ensureDir(imgDir);

  let count = 0;
  const files = fs.readdirSync(sketchesDir).filter(f => f.endsWith('.json'));

  for (const file of files) {
    const data = readJSON(path.join(sketchesDir, file));
    if (!data) continue;

    const id = data.session_id || path.basename(file, '.json');

    // Strip legacy "Garden Reflection" prefix — it's not canon
    const origTitle = (data.title || '').trim();
    const cleanTitle = origTitle
      .replace(/^Garden Reflection\s*/i, '')
      .replace(/^Reflection\s+/i, '')
      .trim() || id;

    const fm = {
      title: `Sketch ${cleanTitle}`,
      date: data.created || data.timestamp || new Date().toISOString(),
      session_id: id,
    };

    // Flatten nested objects into scalar fields (yamlFrontmatter doesn't serialize maps)
    if (data.intent_stack && typeof data.intent_stack === 'object') {
      if (data.intent_stack.aesthetic) fm.intent_aesthetic = data.intent_stack.aesthetic;
      if (data.intent_stack.operational) fm.intent_operational = data.intent_stack.operational;
      if (data.intent_stack.developmental_category) fm.intent_category = data.intent_stack.developmental_category;
      if (data.intent_stack.self_coherence != null) fm.self_coherence = data.intent_stack.self_coherence;
    }
    if (data.reflection_data_summary && typeof data.reflection_data_summary === 'object') {
      const s = data.reflection_data_summary;
      if (s.rooms_active != null) fm.rooms_active = s.rooms_active;
      if (s.contradictions != null) fm.contradictions = s.contradictions;
      if (s.valence_points != null) fm.valence_points = s.valence_points;
    }

    // Copy PNG to site static/img/sketches/
    const pngName = path.basename(file, '.json') + '.png';
    const pngPath = path.join(sketchesDir, pngName);
    if (fs.existsSync(pngPath)) {
      copyFile(pngPath, path.join(imgDir, pngName));
      fm.image = '/img/sketches/' + pngName;
    }

    writeFile(path.join(outDir, slugify(id) + '.md'), yamlFrontmatter(fm) + '\n');
    count++;
  }

  return count;
}

// ---------------------------------------------------------------------------
// 3. MAP-States helpers (timeline extraction for reflection entries)
// ---------------------------------------------------------------------------

// Parse XML-tagged frame string into list of {state, note} objects.
// Input: "<orientation>toward-tension</orientation>\n<preference>resolution</preference>"
function parseXmlFrameString(str) {
  if (typeof str !== 'string') return [];
  const results = [];
  const matches = str.matchAll(/<([a-z_]+)>([\s\S]*?)<\/\1>/g);
  for (const m of matches) {
    results.push({ state: m[1], note: m[2].trim() });
  }
  return results;
}

// ---------------------------------------------------------------------------
// 4. Music — one canonical WAV per practice session, converted to MP3
// ---------------------------------------------------------------------------

// Get duration in seconds for an audio file (returns 0 on failure).
// Used to filter out test renders (~3s) from the public music archive.
function getAudioDurationSec(audioPath) {
  if (dryRun) return 60;
  try {
    const { spawnSync } = require('child_process');
    const result = spawnSync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ], { timeout: 10000, encoding: 'utf8' });
    return parseFloat(result.stdout) || 0;
  } catch (_) {
    return 0;
  }
}

const MIN_TRACK_DURATION_SEC = 5;

// Get mean volume in dB for a WAV (returns -Infinity on failure)
function getWavMeanDb(wavPath) {
  if (dryRun) return 0; // skip in dry-run
  try {
    const { spawnSync } = require('child_process');
    const result = spawnSync('ffmpeg', [
      '-i', wavPath,
      '-af', 'volumedetect',
      '-f', 'null',
      '-'
    ], { timeout: 30000, encoding: 'utf8' });
    const output = (result.stderr || '') + (result.stdout || '');
    const meanMatch = output.match(/mean_volume:\s*(-?[\d.]+)\s*dB/);
    return meanMatch ? parseFloat(meanMatch[1]) : -Infinity;
  } catch (_) {
    return -Infinity;
  }
}

// Pick the canonical WAV for a session — the loudest viable candidate.
// The "_trim" normalization variant is broken on some sessions (trims away the audio
// and leaves only silence), so we test all candidates and pick the loudest above threshold.
function pickCanonicalWav(sessionDir) {
  const candidates = [];

  // Collect raw WAVs at session root
  let root = [];
  try { root = fs.readdirSync(sessionDir); } catch (_) {}
  for (const f of root) {
    if (f.endsWith('.wav')) candidates.push(path.join(sessionDir, f));
  }

  // Collect normalized variants
  const normalizedDir = path.join(sessionDir, 'normalized');
  if (fs.existsSync(normalizedDir)) {
    let normalized = [];
    try { normalized = fs.readdirSync(normalizedDir); } catch (_) {}
    for (const f of normalized) {
      if (f.endsWith('.wav')) candidates.push(path.join(normalizedDir, f));
    }
  }

  if (candidates.length === 0) return null;

  // In dry-run, just return the first candidate (skip volume analysis)
  if (dryRun) return candidates[0];

  // Test all candidates, return the loudest one above the silence threshold
  let bestPath = null;
  let bestDb = -Infinity;
  for (const c of candidates) {
    const db = getWavMeanDb(c);
    if (db > bestDb) {
      bestDb = db;
      bestPath = c;
    }
  }
  // Only return if at least one candidate is above silence threshold
  if (bestDb < -70) return null;
  return bestPath;
}

// Detect silence/dead-air WAV via ffmpeg volumedetect.
// ffmpeg writes volumedetect output to stderr; we use spawnSync to capture both streams.
function isAudibleWav(wavPath) {
  if (dryRun) return true;
  try {
    const { spawnSync } = require('child_process');
    const result = spawnSync('ffmpeg', [
      '-i', wavPath,
      '-af', 'volumedetect',
      '-f', 'null',
      '-'
    ], { timeout: 30000, encoding: 'utf8' });
    const output = (result.stderr || '') + (result.stdout || '');
    const meanMatch = output.match(/mean_volume:\s*(-?[\d.]+)\s*dB/);
    const maxMatch = output.match(/max_volume:\s*(-?[\d.]+)\s*dB/);
    if (!meanMatch) return false;
    const mean = parseFloat(meanMatch[1]);
    const max = maxMatch ? parseFloat(maxMatch[1]) : -Infinity;
    // Silence threshold: mean below -70dB indicates dead air (real renders are -4 to -50dB)
    if (mean < -70 || max < -40) return false;
    return true;
  } catch (e) {
    return false;
  }
}

// Convert WAV → MP3 with ffmpeg (idempotent — skip if MP3 exists)
function convertWavToMp3(wavPath, mp3Path) {
  if (fs.existsSync(mp3Path)) return true;
  if (dryRun) return true;
  try {
    const { execFileSync } = require('child_process');
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-i', wavPath,
      '-codec:a', 'libmp3lame',
      '-b:a', '128k',
      mp3Path
    ], { timeout: 30000 });
    return true;
  } catch (e) {
    console.warn('  ffmpeg failed for', path.basename(wavPath), '-', e.message);
    return false;
  }
}

function generateMusic(opts) {
  opts = opts || {};
  const sessionsDir = path.join(evidencePath, 'sessions');
  if (!fs.existsSync(sessionsDir)) return 0;

  const outDir = path.join(contentDir, 'music');
  const audioDir = path.join(__dirname, '..', 'static', 'audio');
  ensureDir(outDir);
  ensureDir(audioDir);

  let count = 0;
  let converted = 0;
  let skipped = 0;
  let silent = 0;
  let tooShort = 0;

  const dirs = filterSessionDirs(fs.readdirSync(sessionsDir), opts.sessionIds, (d) => {
    if (!d.startsWith('P')) return false;
    try { return fs.statSync(path.join(sessionsDir, d)).isDirectory(); } catch { return false; }
  });

  for (const sessionId of dirs) {
    const sessionPath = path.join(sessionsDir, sessionId);
    const meta = readJSON(path.join(sessionPath, 'meta.json'));
    if (!meta) continue;
    if (isTestRender(meta)) {
      const slug = slugify(sessionId);
      removeIfExists(path.join(outDir, slug + '.md'));
      removeIfExists(path.join(audioDir, slug + '.mp3'));
      continue;
    }

    // Only include sessions where the render actually succeeded
    if (meta.render_ok !== true) { skipped++; continue; }

    // pickCanonicalWav now tests all candidates and returns the loudest viable one,
    // or null if all candidates are silent. So a null result means silent render.
    const wavPath = pickCanonicalWav(sessionPath);
    if (!wavPath) {
      silent++;
      // Clean up any stale MP3 from a previous run that picked a silent file
      const staleName = sessionId.toLowerCase() + '.mp3';
      const stalePath = path.join(audioDir, staleName);
      if (fs.existsSync(stalePath) && !dryRun) {
        try { fs.unlinkSync(stalePath); } catch (_) {}
      }
      continue;
    }

    // Filter test renders — anything shorter than MIN_TRACK_DURATION_SEC
    // is treated as a test (3-second renders observed during synth probing).
    const durationSec = getAudioDurationSec(wavPath);
    if (durationSec > 0 && durationSec < MIN_TRACK_DURATION_SEC) {
      tooShort++;
      const staleName = sessionId.toLowerCase() + '.mp3';
      const stalePath = path.join(audioDir, staleName);
      if (fs.existsSync(stalePath) && !dryRun) {
        try { fs.unlinkSync(stalePath); } catch (_) {}
      }
      continue;
    }

    // Build MP3 output path: {sessionId}.mp3 in static/audio/
    const mp3Name = sessionId.toLowerCase() + '.mp3';
    const mp3Path = path.join(audioDir, mp3Name);

    if (!convertWavToMp3(wavPath, mp3Path)) continue;
    converted++;

    const decision = meta.decision || {};
    // Disambiguate duplicate titles by appending the date
    const baseTitle = meta.title || `Session ${sessionId}`;
    const dateForTitle = meta.started || meta.completed;
    const dateLabel = dateForTitle
      ? new Date(dateForTitle).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })
      : '';
    const titleWithDate = dateLabel ? `${baseTitle} · ${dateLabel}` : baseTitle;

    const fm = {
      title: titleWithDate,
      date: meta.started || meta.completed || new Date().toISOString(),
      session_id: sessionId,
      domain: meta.domain || '',
      duration: decision.duration || meta.duration || '',
      audio: '/audio/' + mp3Name,
      journal_url: '/journal/' + slugify(sessionId) + '/',
    };

    // Optional fingerprint
    const fp = meta.fingerprint_scores || meta.fingerprint;
    if (fp && typeof fp === 'object') {
      const fpStr = [
        fp.pocket, fp.frequency_clarity, fp.density_balance,
        fp.timing_intention, fp.energy_arc, fp.timbral_coherence
      ].filter(v => v !== undefined).join(',');
      if (fpStr) { fm.fingerprint = fpStr; fm.hasRadar = true; }
    }

    const body = decision.intent ? '> ' + decision.intent + '\n' : '';
    writeFile(path.join(outDir, slugify(sessionId) + '.md'), yamlFrontmatter(fm) + '\n\n' + body);
    count++;
  }

  if (converted > 0) console.log(`  ${converted} MP3s ready in static/audio/`);
  if (silent > 0) console.log(`  ${silent} silent renders skipped`);
  if (tooShort > 0) console.log(`  ${tooShort} short renders skipped (< ${MIN_TRACK_DURATION_SEC}s)`);
  return count;
}

// ---------------------------------------------------------------------------
// Status — CAE live creative state for homepage indicator
// ---------------------------------------------------------------------------

function generateStatus() {
  const dataDir = path.join(__dirname, '..', 'data');
  ensureDir(dataDir);

  const thoughtsPath = path.join(evidencePath, 'daily_thoughts.md');
  const decisionsPath = path.join(evidencePath, 'autonomy_decisions.jsonl');

  const status = {
    updated: null, orientation: null, persistent_threads: [],
    fading: [], next_check_minutes: null, last_motivation: null,
    last_genre: null, is_resting: false, has_data: false,
  };

  try {
    const thoughts = fs.readFileSync(thoughtsPath, 'utf8');
    if (thoughts.trim()) {
      status.has_data = true;
      const updatedMatch = thoughts.match(/\*Last updated:\s*(.+?)\*/);
      if (updatedMatch) {
        const raw = updatedMatch[1].trim();
        const parsed = new Date(raw.replace(/\s+at\s+/, ' ') + ' UTC');
        if (!isNaN(parsed.getTime())) {
          const tz = 'America/Los_Angeles';
          const datePart = parsed.toLocaleDateString('en-US', {
            timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
          });
          const timePart = parsed.toLocaleTimeString('en-US', {
            timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true,
          });
          status.updated = `${datePart} at ${timePart}`;
        } else {
          status.updated = raw;
        }
      }

      const currentMatch = thoughts.match(/## Current State\n([\s\S]*?)(?=\n## |\n*$)/);
      if (currentMatch) {
        const block = currentMatch[1];
        const tagRe = /<(orientation|preference|conflict|shift)>([^<]+)<\/\1>/g;
        let m;
        const orientations = [];
        while ((m = tagRe.exec(block)) !== null) orientations.push(m[2].trim());
        if (orientations.length > 0) {
          status.orientation = orientations[0].replace(/-/g, ' ').replace(/^\w/, c => c.toUpperCase());
        }
        if (block.includes('between-sessions-resting')) {
          status.is_resting = true;
          status.orientation = null;
        }
        const nextCheck = block.match(/next-check-(\d+)-minutes/);
        if (nextCheck) status.next_check_minutes = parseInt(nextCheck[1], 10);
      }

      const persistMatch = thoughts.match(/## Persistent Threads\n([\s\S]*?)(?=\n## |\n*$)/);
      if (persistMatch) {
        for (const line of persistMatch[1].trim().split('\n').filter(Boolean)) {
          const tm = line.match(/<\w+>([^<]+)<\/\w+>/);
          if (tm) status.persistent_threads.push(tm[1].trim().replace(/-/g, ' ').replace(/^\w/, c => c.toUpperCase()));
        }
      }

      const fadingMatch = thoughts.match(/## Fading\n([\s\S]*?)(?=\n## |\n*$)/);
      if (fadingMatch) {
        for (const line of fadingMatch[1].trim().split('\n').filter(Boolean)) {
          const tm = line.match(/<\w+>([^<]+)<\/\w+>/);
          if (tm) status.fading.push(tm[1].trim().replace(/-/g, ' '));
        }
      }
    }
  } catch (_) { /* no daily thoughts yet */ }

  try {
    const lines = fs.readFileSync(decisionsPath, 'utf8').trim().split('\n');
    if (lines.length > 0) {
      const last = JSON.parse(lines[lines.length - 1]);
      if (last.session_opts) {
        status.last_motivation = last.session_opts.motivation || null;
        status.last_genre = last.session_opts.genre || null;
      }
      if (!status.updated && last.timestamp) status.updated = last.timestamp;
      status.has_data = true;
    }
  } catch (_) { /* no decisions yet */ }

  writeFile(path.join(dataDir, 'status.json'), JSON.stringify(status, null, 2));
  console.log('  Status: ' + (status.has_data ? 'generated' : 'no data'));
  return status.has_data ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

console.log('EMPI Beats prebuild');
if (dryRun) console.log('  Mode: DRY RUN (no files will be written)');
console.log('  Evidence:', evidencePath);
console.log('  Output:', contentDir);
console.log('');
const targets = resolveBuildTargets();
const manifest = readManifest();
console.log('  Build mode:', targets.mode);
if (targets.surfaces.length > 0) console.log('  Surfaces:', targets.surfaces.join(', '));
if (targets.sessionIds.length > 0) console.log('  Session IDs:', targets.sessionIds.join(', '));

let journalCount = 0;
let testsCount = 0;
let discoveryCount = 0;
let reflectionCount = 0;
let sketchCount = 0;
let musicCount = 0;
let statusOk = 0;
if (targets.mode !== 'noop') {
  if (shouldRunSurface(targets, 'journal')) journalCount = generateJournal({ sessionIds: targets.sessionIds });
  if (shouldRunSurface(targets, 'tests')) testsCount = generateTests({ sessionIds: targets.sessionIds });
  if (shouldRunSurface(targets, 'discovery')) discoveryCount = generateDiscovery({ sessionIds: targets.sessionIds });
  if (shouldRunSurface(targets, 'reflections')) reflectionCount = generateReflections({ sessionIds: targets.sessionIds });
  if (shouldRunSurface(targets, 'sketches')) sketchCount = generateSketches();
  if (shouldRunSurface(targets, 'music')) musicCount = generateMusic({ sessionIds: targets.sessionIds });
  if (shouldRunSurface(targets, 'status')) statusOk = generateStatus();
}

// Sweep stale music entries: any content/music/*.md whose audio MP3 is missing.
// Generators only write new files — they don't clean up entries that should now be
// excluded (silent, too short, render_ok=false). The sweep keeps the music section
// consistent with what's actually in static/audio/.
const sweptMusic = targets.mode === 'full' ? sweepStaleMusic() : 0;

console.log('');
console.log(`Summary: ${journalCount} journal, ${testsCount} tests, ${discoveryCount} discovery, ${reflectionCount} reflections (→journal), ${sketchCount} sketches, ${musicCount} music, status ${statusOk ? 'ok' : 'no data'}`);
if (sweptMusic > 0) console.log(`  Swept ${sweptMusic} stale music entries`);
if (targets.mode !== 'noop') {
  manifest.version = 1;
  manifest.last_run_at = new Date().toISOString();
  manifest.runs = Array.isArray(manifest.runs) ? manifest.runs : [];
  manifest.runs.push({
    at: manifest.last_run_at,
    mode: targets.mode,
    surfaces: targets.surfaces,
    session_ids: targets.sessionIds,
    target_fingerprint: fingerprintTargets(targets),
    counts: {
      journal: journalCount,
      tests: testsCount,
      discovery: discoveryCount,
      reflections: reflectionCount,
      sketches: sketchCount,
      music: musicCount,
      status: statusOk ? 1 : 0,
    },
  });
  manifest.runs = manifest.runs.slice(-25);
  writeManifest(manifest);
} else {
  console.log('  No dirty content detected — skipping generators');
}

function sweepStaleMusic() {
  const musicContentDir = path.join(contentDir, 'music');
  const audioDir = path.join(__dirname, '..', 'static', 'audio');
  if (!fs.existsSync(musicContentDir)) return 0;

  let swept = 0;
  let entries = [];
  try { entries = fs.readdirSync(musicContentDir); } catch (_) { return 0; }

  for (const entry of entries) {
    if (!entry.endsWith('.md') || entry === '_index.md') continue;
    const slug = entry.replace(/\.md$/, '');
    const mp3Path = path.join(audioDir, slug + '.mp3');
    if (fs.existsSync(mp3Path)) continue;

    const mdPath = path.join(musicContentDir, entry);
    if (!dryRun) {
      try { fs.unlinkSync(mdPath); swept++; }
      catch (_) {}
    } else {
      swept++;
    }
  }
  return swept;
}
