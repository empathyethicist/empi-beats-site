const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildStudioReplayMarkdown,
  buildStudioReplayHtml,
  publishStudioReplay,
} = require('./publish_studio_replay_session');

function samplePacket() {
  return {
    schema: 'empi_beat_skill_falkner_live_session_replay_packet_v1',
    session_id: 'studio-session-browser-practice',
    plan_id: 'studio_atlas_lane_plan:generated_source_world_class_seed',
    sequence: [
      {
        sequence: 1,
        event_type: 'studio_session_start',
        bar: 1,
        lane: null,
        source_component: 'empi-dwell',
        message: 'studio session opened',
      },
      {
        sequence: 2,
        event_type: 'post_session_publish_result',
        bar: 8,
        lane: null,
        source_component: 'Proactive Communication service',
        message: 'studio replay packet ready',
      },
    ],
    can_reconstruct_live_session: true,
    local_fallback: true,
  };
}

test('publish studio replay builds markdown without audio claims', () => {
  const markdown = buildStudioReplayMarkdown(samplePacket());

  assert.match(markdown, /studio_replay: true/);
  assert.match(markdown, /render_status: not_rendered/);
  assert.match(markdown, /Audio rendered: false/);
  assert.doesNotMatch(markdown, /<audio/i);
});

test('publish studio replay builds direct HTML replay page without audio player', () => {
  const html = buildStudioReplayHtml(samplePacket());

  assert.match(html, /Studio Replay/);
  assert.match(html, /No audio render claim/);
  assert.doesNotMatch(html, /<audio/i);
});

test('publish studio replay writes tests content and dist page', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'empi-studio-replay-'));
  const packetPath = path.join(tmp, 'packet.json');
  const contentRoot = path.join(tmp, 'content');
  const distRoot = path.join(tmp, 'public');
  fs.writeFileSync(packetPath, JSON.stringify(samplePacket(), null, 2));

  const result = publishStudioReplay(packetPath, contentRoot, distRoot);

  assert.equal(result.schema, 'empi_beat_skill_studio_replay_publish_result_v1');
  assert.equal(result.url_path, '/tests/studio-session-browser-practice/');
  assert.equal(result.audio_rendered, false);
  assert.equal(fs.existsSync(result.content_path), true);
  assert.equal(fs.existsSync(result.dist_path), true);
});
