#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPath = path.join(root, 'public/studio/index.html');
const jsPath = path.join(root, 'public/js/studio-live-iteration.js');

let html = fs.readFileSync(htmlPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8');

html = html.replace(/\s([a-zA-Z_:][\w:.-]*)=([^\s"'<>`]+)/g, ' $1="$2"');

const canonicalLanes = [
  'kick_lane',
  'snare_lane',
  'hat_lane',
  'bass_lane',
  'texture_lane',
  'support_lane',
  'counter_lane',
];

function count(pattern) {
  return (html.match(pattern) || []).length;
}

for (const region of ['transport', 'workspace', 'source-browser', 'arrangement', 'inspector', 'mixer']) {
  assert.match(html, new RegExp(`data-studio-region=["']?${region}["']?`), `missing Studio DAW region ${region}`);
}

for (const lane of canonicalLanes) {
  assert.equal(
    count(new RegExp(`class=["']?studio-lane-card studio-track-row["']?[^>]+data-studio-lane=["']?${lane}["']?`, 'g')),
    1,
    `${lane} must appear once in the central track surface`
  );
  assert.equal(
    count(new RegExp(`class=["']?studio-mixer-strip["']?[^>]+data-studio-lane=["']?${lane}["']?`, 'g')),
    1,
    `${lane} must appear once in the mixer surface`
  );
}

assert.match(html, /data-studio-lane=["']?support_lane["']?[^>]+data-color-unit=["']?support_unit["']?/, 'support_lane must keep support_unit ownership');
assert.match(html, /data-studio-lane=["']?counter_lane["']?[^>]+data-color-unit=["']?melodic_unit["']?/, 'counter_lane must keep melodic_unit ownership');
assert.doesNotMatch(html, /data-studio-lane=["']?support_lane["']?[^>]+data-color-unit=["']?texture_unit["']?/, 'support_lane must not collapse into texture_unit');
assert.doesNotMatch(html, /data-studio-lane=["']?counter_lane["']?[^>]+data-color-unit=["']?texture_unit["']?/, 'counter_lane must not collapse into texture_unit');

for (const label of ['Bounce', 'Pocket', 'Space', 'Hook', 'Build']) {
  assert.match(html, new RegExp(`>${label}<`), `missing Five Things label ${label}`);
}
for (const stage of ['intent', 'pattern', 'source', 'producer', 'replay']) {
  assert.match(html, new RegExp(`data-decision-stage="${stage}"`), `missing decision stage ${stage}`);
}

assert.match(html, /studio-source-browser/, 'missing DAW source browser');
assert.ok(count(/data-source-card/g) > canonicalLanes.length, 'source browser must expose selected sources plus alternates');
assert.match(html, /data-source-filter="carry_forward"/, 'source browser must expose carry-forward filter');
assert.match(js, /applySourceFilter/, 'source browser filters must be testable without runtime audio');
assert.match(html, /Channel Rack/, 'source browser should use music-tool language');
assert.match(html, />Playlist</, 'arrangement should use music-tool language');
assert.match(html, /studio-step-rack/, 'Channel Rack must expose drum step sequencing');
assert.equal(count(/class="studio-step-row"/g), 3, 'drum step sequencer must expose kick, snare, and hat rows');
assert.equal(count(/aria-label="[^"]+ steps"/g), 3, 'step rows must be labeled');
assert.match(html, /data-studio-loop-grid="empi_step_loop_grid_v1"/, 'Studio must expose the step-loop grid contract');
assert.match(html, /class="studio-pattern-language"/, 'Studio must show compact pattern notation beside the grid');
assert.match(html, /class="studio-groove-strip"/, 'Studio must show groove controls separate from score steps');
assert.equal(count(/data-groove-control="/g), 3, 'Studio must expose compact groove indicators');
assert.match(html, /studio-bar-ruler/, 'missing timeline bar ruler');
assert.match(html, /data-studio-current-section/, 'missing current section display');
assert.match(html, /data-arrangement-skeleton="empi_arrangement_skeleton_v1"/, 'Studio must expose arrangement skeleton sections');
assert.equal(count(/data-section-role="/g), 5, 'Studio must show five visible skeleton sections');
assert.equal(count(/data-bar-cell="/g), canonicalLanes.length * 5, 'each lane must expose five visual bar cells');
assert.equal(count(/data-loop-pattern="/g), canonicalLanes.length * 5, 'each visible clip must carry loop pattern identity');
assert.match(html, /data-mutation-marker="scheduled"/, 'missing visible scheduled mutation marker');
assert.match(html, /data-relation-check="kick_bass_lock"/, 'Studio must expose kick/bass relational check');
assert.match(html, /data-relation-check="snare_pocket"/, 'Studio must expose snare pocket relational check');
assert.match(html, /data-relation-check="hat_motion"/, 'Studio must expose hat motion relational check');
assert.match(html, /data-autonomous-practice="empi_self_hearing_microloop_v1"/, 'Studio must expose EMPI autonomous practice loop');
assert.equal(count(/data-microloop-stage="/g), 5, 'autonomous practice loop must expose five compact microloop stages');
assert.match(html, /Autonomous Practice/, 'Studio must label the autonomous practice display');
assert.match(html, /EMPI active/, 'Studio must show EMPI as active artist in autonomous practice');
assert.match(html, /data-section-baseline="empi_section_stack_best_baseline_runtime_handoff_v1"/, 'Studio must expose selected section baseline continuation');
assert.equal(count(/data-section-baseline-field="/g), 4, 'section baseline panel must expose four compact fields');
assert.match(html, /Section Baseline/, 'Studio must label the selected section baseline display');
assert.match(html, /low-end clarity/, 'Studio must show selected section baseline as the continuation source');
assert.match(html, /density balance/, 'Studio must keep the latest section attempt visible separately');
assert.match(html, /External critique/, 'external critique must remain available without driving the primary loop');
assert.doesNotMatch(html, /waiting for Dylan/i, 'Studio must not frame EMPI as waiting for Dylan');
assert.match(html, /data-pattern-etude=["']?empi_pattern_etude_catalog_v1["']?/, 'Studio must expose the pattern etude catalog surface');
assert.equal(count(/data-etude-field="/g), 5, 'Studio etude panel must expose five compact practice fields');
assert.match(html, /Pattern Etude/, 'Studio must label the current pattern etude');
assert.match(html, /trap_hat_roll_etude/, 'Studio must show the current known-form etude');
assert.match(html, /house_four_on_floor_etude/, 'Studio must show the curriculum next etude');
assert.match(html, /data-etude-hearing-loop=["']?empi_etude_hearing_replay_packet_v1["']?/, 'Studio must expose runtime-backed etude hearing loop status');
assert.equal(count(/data-etude-runtime-field="/g), 5, 'Studio etude runtime panel must expose five compact status fields');
assert.match(html, /Etude Runtime/, 'Studio must label the runtime-backed etude status');
assert.match(html, /data-etude-runtime-field="source-roles"/, 'Studio must show generated-source role binding');
assert.match(html, /data-etude-runtime-field="runtime"/, 'Studio must show runtime ready or blocker state');
assert.match(html, /data-etude-runtime-field="mutation"/, 'Studio must show current etude mutation state');
assert.match(html, /data-etude-runtime-field="replay"/, 'Studio must show replay status');
assert.match(html, /studio-quick-directions/, 'missing quick direction controls');
assert.equal(count(/data-quick-direction="/g), 8, 'Studio must expose eight quick musical direction controls');
assert.match(html, /id="studio-heard-feedback"/, 'missing heard feedback marker control');
assert.match(html, /Event Feed/, 'raw event feed must remain secondary and available');
assert.match(js, /data-quick-direction/, 'quick directions must route through the studio directive input');
assert.match(js, /heardFeedbackInput/, 'heard feedback marker must participate in replay/carry-forward capture');
assert.match(js, /renderTimelineEvent/, 'timeline must respond to mutation events');
assert.match(js, /sectionForBar/, 'current section must derive from the transport bar');
assert.match(js, /renderDecisionEvent/, 'decision inspector must respond to Studio events');
assert.match(js, /empi_self_hearing_observed/, 'Studio event feed must understand self-hearing observed events');
assert.match(js, /empi_autonomous_mutation_selected/, 'Studio event feed must understand autonomous mutation events');
assert.match(js, /section_stack_continuation_ready_for_studio/, 'Studio fixture must carry selected section baseline continuation');
assert.match(js, /low-end-clarity-pass15-lock/, 'Studio fixture must preserve selected section baseline variant');
assert.match(js, /density-balance-pass16-lock/, 'Studio fixture must preserve latest section attempt variant');
assert.match(js, /latest_attempt_is_selected: false/, 'Studio fixture must not collapse latest attempt into selected baseline');
assert.doesNotMatch(js, /source_component: 'MAPH'/, 'Studio script must not expose agent harness labels as musical components');
assert.match(html, /data-mixer-role="master"/, 'mixer must include a master strip');
assert.equal(count(/class="studio-fader"/g), canonicalLanes.length + 1, 'mixer must expose one volume fader per lane plus master');
assert.equal(count(/class="studio-pan-control"/g), canonicalLanes.length + 1, 'mixer must expose one pan control per lane plus master');
assert.equal(count(/>VOL</g), canonicalLanes.length + 1, 'mixer volume controls must be explicitly labeled');
assert.equal(count(/>PAN</g), canonicalLanes.length + 1, 'mixer pan controls must be explicitly labeled');
assert.doesNotMatch(html, /MAPH/, 'agent harness labels must not appear in the primary Studio UI');
assert.match(js, /audio_rendered: false/, 'Studio UI script must preserve no-render boundary');
assert.match(js, /quality_claim: false/, 'Studio UI script must preserve no-quality-claim boundary');

console.log('studio daw ui contract ok');
