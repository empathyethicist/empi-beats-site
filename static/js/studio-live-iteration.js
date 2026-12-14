(() => {
  const root = document.querySelector('[data-studio-plan-id]');
  const feed = document.querySelector('#studio-terminal-feed');
  const directiveInput = document.querySelector('#studio-directive-input');
  const heardFeedbackInput = document.querySelector('#studio-heard-feedback');
  const sendButton = document.querySelector('.studio-directive .studio-button-primary');
  const statusCells = Array.from(document.querySelectorAll('.studio-status-grid span'));
  const terminalMode = document.querySelector('#studio-terminal-mode');
  const carryForwardList = document.querySelector('#studio-carry-forward-list');
  const barRuler = document.querySelector('.studio-bar-ruler');
  const currentSection = document.querySelector('[data-studio-current-section]');
  const sourceSearch = document.querySelector('#studio-source-filter');
  const sourceCount = document.querySelector('[data-source-count]');
  const sourceCards = Array.from(document.querySelectorAll('[data-source-card]'));
  const sourceFilterButtons = Array.from(document.querySelectorAll('[data-source-filter]'));
  const decisionStages = {
    intent: document.querySelector('[data-decision-stage="intent"]'),
    pattern: document.querySelector('[data-decision-stage="pattern"]'),
    source: document.querySelector('[data-decision-stage="source"]'),
    producer: document.querySelector('[data-decision-stage="producer"]'),
    replay: document.querySelector('[data-decision-stage="replay"]'),
  };
  if (!root || !feed || !directiveInput || !sendButton) return;

  let bar = 1;
  let transport = 'stopped';
  let eventIndex = 0;
  const planId = root.getAttribute('data-studio-plan-id') || 'studio_atlas_lane_plan:generated_source_world_class_seed';
  const sessionId = root.getAttribute('data-studio-session-id') || 'studio-session-browser-practice';
  const falknerMode = root.getAttribute('data-studio-falkner-mode') || 'local_fallback';
  const eventLabels = {
    studio_session_start: 'Studio',
    studio_session_end: 'Studio',
    transport_state: 'Transport',
    bar_section_tick: 'Clock',
    lane_state: 'Lane',
    dylan_directive_received: 'Critique',
    intent_resolved: 'EMPI',
    empi_self_hearing_observed: 'EMPI',
    empi_self_hearing_oriented: 'EMPI',
    empi_autonomous_mutation_selected: 'EMPI',
    empi_autonomous_mutation_scheduled: 'Scheduled',
    empi_autonomous_mutation_applied: 'Applied',
    mutation_planned: 'Plan',
    producer_prevalidation_result: 'Producer',
    mutation_scheduled: 'Scheduled',
    mutation_applied: 'Applied',
    falkner_log_result: 'Falkner',
    post_session_publish_result: 'Publish',
  };
  const laneUnits = {
    kick_lane: 'drum_unit',
    snare_lane: 'drum_unit',
    hat_lane: 'drum_unit',
    bass_lane: 'bass_unit',
    texture_lane: 'texture_unit',
    support_lane: 'support_unit',
    counter_lane: 'melodic_unit',
  };
  const falknerEntries = [];
  const sectionBoundaries = [
    { start: 17, section: 'drop' },
    { start: 13, section: 'build' },
    { start: 5, section: 'groove' },
    { start: 1, section: 'intro' },
  ];
  const defaultCarryForward = {
    schema: 'empi_beat_skill_studio_carry_forward_plan_v1',
    plan_status: 'studio_carry_forward_plan_ready_for_display',
    changed_lanes: ['snare_lane', 'counter_lane'],
    lane_reasons: [
      {
        lane: 'snare_lane',
        next_state: 'ready',
        reason: 'External critique asks the next snare choice to cut harder and carry less body.',
        descriptor_bias: ['snap', 'dry', 'short_tail'],
        pattern_engine_param_changes: { snare_transient: 'sharpen', snare_body_tail: 'reduce' },
      },
      {
        lane: 'counter_lane',
        next_state: 'ready',
        reason: 'External critique asks the next beat to carry a clearer counter or motif layer.',
        descriptor_bias: ['motif', 'bright', 'movement'],
        pattern_engine_param_changes: { counter_layer_state: 'unmute', motif_call_response: 'increase' },
      },
    ],
    boundary_metadata: {
      audio_rendered: false,
      audio_exported: false,
      audio_inspected: false,
      quality_claim: false,
      mutates_registry: false,
      mutates_palette: false,
    },
    section_stack_continuation: {
      display_status: 'section_stack_continuation_ready_for_studio',
      selected_variant: 'low-end-clarity-pass15-lock',
      selected_aggregate_section_score: 0.73,
      latest_variant: 'density-balance-pass16-lock',
      latest_aggregate_section_score: 0.69,
      latest_attempt_is_selected: false,
      continuation_status: 'use_selected_best_baseline_not_latest_attempt',
      runtime_scope: 'bounded_section_stack_practice',
      audio_operation: false,
      audio_rendered: false,
      audio_exported: false,
      audio_inspected: false,
      mutates_registry: false,
      mutates_palette: false,
    },
  };

  function setStatus() {
    const section = sectionForBar(bar);
    const values = [
      ['Studio', 'idle'],
      ['Transport', transport],
      ['Bar', String(bar)],
      ['Plan', 'world class seed'],
    ];
    statusCells.forEach((cell, index) => {
      const value = values[index];
      if (!value) return;
      cell.innerHTML = `<strong>${value[0]}</strong> ${value[1]}`;
    });
    if (currentSection) currentSection.textContent = section;
    if (barRuler) {
      barRuler.dataset.studioCurrentBar = String(bar);
      barRuler.querySelectorAll('[data-current-bar="true"]').forEach((cell) => {
        delete cell.dataset.currentBar;
      });
      const nearest = [17, 13, 9, 5, 1].find((candidate) => bar >= candidate) || 1;
      const activeBar = barRuler.querySelector(`[data-bar="${nearest}"]`);
      if (activeBar) activeBar.dataset.currentBar = 'true';
    }
  }

  function sectionForBar(value) {
    const numeric = Number(value) || 1;
    const boundary = sectionBoundaries.find((item) => numeric >= item.start);
    return boundary ? boundary.section : 'intro';
  }

  function buildStudioEvent(eventType, fields = {}) {
    return {
      schema: 'empi_beat_skill_studio_session_event_v1',
      event_type: eventType,
      session_id: sessionId,
      plan_id: planId,
      timestamp: new Date().toISOString(),
      bar: Number.isInteger(fields.bar) ? fields.bar : bar,
      section: fields.section || 'intro',
      lane: fields.lane || null,
      color_unit: fields.color_unit || (fields.lane ? laneUnits[fields.lane] : null),
      source_component: fields.source_component || 'empi-dwell',
      message: fields.message || '',
      payload: fields.payload || {},
      audio_operation: false,
      audio_rendered: false,
      audio_inspected: false,
      mutates_registry: false,
      mutates_palette: false,
      production_handoff: 'disabled',
    };
  }

  function terminalLineForEvent(event) {
    const label = eventLabels[event.event_type] || 'Event';
    const subject = event.lane || event.source_component || 'studio';
    const text = `${subject} bar ${event.bar}: ${event.message || event.event_type}`;
    const blocked = event.payload && event.payload.blocked === true || /blocked|failed|missing/i.test(event.message || '');
    return { label, text, blocked };
  }

  function appendTerminalEvent(event) {
    const line = terminalLineForEvent(event);
    const item = document.createElement('li');
    item.dataset.eventType = event.event_type;
    item.dataset.sourceComponent = event.source_component || '';
    item.dataset.lane = event.lane || '';
    item.dataset.tone = line.blocked ? 'blocked' : event.event_type;
    item.setAttribute('aria-label', `${line.label} ${line.text}`);
    const span = document.createElement('span');
    span.textContent = line.label;
    item.append(span, document.createTextNode(line.text));
    feed.appendChild(item);
    feed.scrollTop = feed.scrollHeight;
    falknerEntries.push({
      sequence: falknerEntries.length + 1,
      event_type: event.event_type,
      session_id: event.session_id,
      plan_id: event.plan_id,
      timestamp: event.timestamp,
      bar: event.bar,
      section: event.section,
      lane: event.lane,
      color_unit: event.color_unit,
      source_component: event.source_component,
      message: event.message,
      payload: event.payload || {},
      audio_operation: false,
      audio_rendered: false,
      audio_exported: false,
      audio_inspected: false,
      mutates_registry: false,
      mutates_palette: false,
      production_handoff: 'disabled',
    });
    eventIndex += 1;
    root.dataset.studioEventCount = String(eventIndex);
    if (terminalMode) terminalMode.textContent = 'live events';
    renderTimelineEvent(event);
    renderDecisionEvent(event);
    return item;
  }

  function renderTimelineEvent(event) {
    if (!event.lane || !event.bar) return;
    if (event.event_type !== 'mutation_scheduled' && event.event_type !== 'mutation_applied') return;
    const lane = document.querySelector(`[data-timeline-lane="${event.lane}"]`);
    if (!lane) return;
    const barValue = [17, 13, 9, 5, 1].find((candidate) => event.bar >= candidate) || 1;
    const cell = lane.querySelector(`[data-bar-cell="${barValue}"]`);
    if (!cell) return;
    const applied = event.event_type === 'mutation_applied';
    cell.dataset.mutationMarker = applied ? 'applied' : 'scheduled';
    cell.classList.remove('studio-clip-scheduled', 'studio-clip-applied');
    cell.classList.add(applied ? 'studio-clip-applied' : 'studio-clip-scheduled');
    const marker = cell.querySelector('span') || document.createElement('span');
    marker.textContent = applied ? 'done' : 'next';
    if (!marker.parentNode) cell.appendChild(marker);
  }

  function applySourceFilter(filter = 'all') {
    const query = String(sourceSearch ? sourceSearch.value : '').trim().toLowerCase();
    let visible = 0;
    sourceCards.forEach((card) => {
      const haystack = [
        card.dataset.sourceLane,
        card.dataset.sourceUnit,
        card.dataset.sourceTags,
        card.textContent,
      ].join(' ').toLowerCase();
      const matchesFilter = filter === 'all'
        || card.dataset.sourceUnit === filter
        || (filter === 'carry_forward' && haystack.includes('carry_forward'));
      const matchesQuery = !query || haystack.includes(query.replace(/\s+/g, ' ')) || filter === 'carry_forward';
      const show = matchesFilter && matchesQuery;
      card.hidden = !show;
      if (show) visible += 1;
    });
    if (sourceCount) sourceCount.textContent = `${visible} shown`;
  }

  function updateDecisionStage(stage, label, state = 'active') {
    const item = decisionStages[stage];
    if (!item) return;
    const value = item.querySelector('strong');
    if (value) value.textContent = label;
    item.dataset.stageState = state;
  }

  function renderDecisionEvent(event) {
    if (event.event_type === 'dylan_directive_received') {
      updateDecisionStage('intent', event.message || 'directive', 'active');
    }
    if (event.event_type === 'intent_resolved') {
      updateDecisionStage('pattern', event.lane ? `${event.lane} ready` : 'needs direction', event.lane ? 'ready' : 'active');
    }
    if (event.event_type === 'mutation_scheduled') {
      updateDecisionStage('pattern', `bar ${event.bar} next`, 'ready');
      if (event.lane) updateDecisionStage('source', `${event.lane} source`, 'ready');
    }
    if (event.event_type === 'producer_prevalidation_result') {
      updateDecisionStage('producer', event.payload && event.payload.blocked ? 'blocked' : 'accepted', event.payload && event.payload.blocked ? 'active' : 'ready');
    }
    if (event.event_type === 'falkner_log_result') {
      updateDecisionStage('replay', 'logged', 'ready');
    }
  }

  function resolveDirective(text) {
    const lower = text.toLowerCase();
    if (lower.includes('snare')) return { lane: 'snare_lane', action: 'swap_lane_source', message: 'sharpen snare transient and reduce body tail' };
    if (lower.includes('support')) return { lane: 'support_lane', action: 'add_support_layer', message: 'support layer mutation ready' };
    if (lower.includes('counter')) return { lane: 'counter_lane', action: 'add_counter_layer', message: 'counter layer mutation ready' };
    if (lower.includes('bass')) return { lane: 'bass_lane', action: 'increase_density', message: 'bass_lane density mutation ready' };
    return { lane: null, action: null, message: 'blocked: unresolved directive', blocked: true };
  }

  function isHeardFeedback(text) {
    return /\b(feedback|heard|listen|listening|works|worked|next time|mark this|keep this|change this)\b/i.test(String(text || ''));
  }

  function emitStudioEvent(eventType, fields = {}) {
    const event = buildStudioEvent(eventType, fields);
    appendTerminalEvent(event);
    window.dispatchEvent(new CustomEvent('empi:studio-terminal-event-rendered', { detail: event }));
    return event;
  }

  function renderCarryForwardPlan(plan = defaultCarryForward) {
    const rows = Array.isArray(plan.lane_reasons) ? plan.lane_reasons : [];
    if (carryForwardList) {
      carryForwardList.replaceChildren(...rows.map((row) => {
        const item = document.createElement('li');
        item.dataset.carryForwardLane = row.lane;
        const lane = document.createElement('span');
        lane.textContent = row.lane;
        const detail = document.createElement('span');
        detail.textContent = Array.isArray(row.descriptor_bias) ? row.descriptor_bias.join(', ') : row.reason;
        item.title = row.reason;
        item.append(lane, detail);
        return item;
      }));
    }
    rows.forEach((row) => {
      const card = document.querySelector(`[data-studio-lane="${row.lane}"]`);
      if (!card) return;
      card.dataset.carryForwardApplied = 'true';
      const state = card.querySelector('.studio-state');
      if (state && row.next_state) {
        state.textContent = row.next_state;
        state.className = `studio-state studio-state-${row.next_state}`;
      }
    });
    root.dataset.studioCarryForwardChangedLanes = rows.map((row) => row.lane).join(',');
    return plan;
  }

  document.querySelectorAll('.studio-controls .studio-button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.textContent === 'Start') {
        transport = 'playing';
        emitStudioEvent('transport_state', {
          source_component: 'empi-dwell',
          message: 'transport playing; host browser listening surface required',
          payload: { state: transport },
        });
      }
      if (button.textContent === 'Stop') {
        transport = 'stopped_with_session';
        emitStudioEvent('transport_state', {
          source_component: 'empi-dwell',
          message: 'session transport stopped',
          payload: { state: transport },
        });
        emitStudioEvent('studio_session_end', {
          source_component: 'empi-dwell',
          message: 'studio session ended',
        });
      }
      if (button.textContent === 'Publish') {
        const packet = buildPostSessionPublishPacket();
        window.__empiStudioPublishPacket = packet;
        emitStudioEvent('post_session_publish_result', {
          source_component: 'Proactive Communication service',
          message: `studio replay packet ready for ${packet.test_page_url}; Slack block prepared but not sent`,
          payload: {
            test_page_url: packet.test_page_url,
            slack_send_status: packet.slack_message.send_status,
            audio_rendered: false,
            audio_exported: false,
            quality_claim: false,
          },
        });
      }
      setStatus();
    });
  });

  sendButton.addEventListener('click', () => {
    const text = directiveInput.value.trim();
    if (!text) return;
    const feedbackMarker = isHeardFeedback(text) || (heardFeedbackInput && heardFeedbackInput.checked);
    emitStudioEvent('dylan_directive_received', {
      source_component: 'empi-dwell',
      message: text,
      payload: feedbackMarker ? {
        feedback_marker: true,
        feedback_kind: 'heard_listening_note',
        heard_by_dylan: true,
        quality_claim: false,
      } : {},
    });
    if (feedbackMarker) {
      emitStudioEvent('falkner_log_result', {
        source_component: 'empi-falkner',
        message: 'heard feedback marker captured for replay',
        payload: {
          feedback_marker: true,
          audio_rendered: false,
          audio_exported: false,
          quality_claim: false,
        },
      });
    }
    const mutation = resolveDirective(text);
    emitStudioEvent('intent_resolved', {
      source_component: 'EMPI',
      lane: mutation.lane,
      message: mutation.message,
      payload: { action: mutation.action, blocked: mutation.blocked === true },
    });
    if (mutation.blocked) return;
    emitStudioEvent('producer_prevalidation_result', {
      source_component: 'Producer',
      lane: mutation.lane,
      message: 'accepted for next bar boundary',
      payload: { action: mutation.action },
    });
    emitStudioEvent('mutation_scheduled', {
      source_component: 'Pattern Engine',
      lane: mutation.lane,
      bar: bar + 1,
      message: `${mutation.lane} ${mutation.action} scheduled at bar ${bar + 1}`,
      payload: { action: mutation.action, target_bar: bar + 1 },
    });
  });

  document.querySelectorAll('[data-quick-direction]').forEach((button) => {
    button.addEventListener('click', () => {
      directiveInput.value = button.getAttribute('data-quick-direction') || '';
      sendButton.click();
    });
  });

  sourceFilterButtons.forEach((button) => {
    button.addEventListener('click', () => {
      sourceFilterButtons.forEach((item) => item.setAttribute('aria-pressed', 'false'));
      button.setAttribute('aria-pressed', 'true');
      applySourceFilter(button.dataset.sourceFilter || 'all');
    });
  });
  if (sourceSearch) {
    sourceSearch.addEventListener('input', () => {
      const active = sourceFilterButtons.find((button) => button.getAttribute('aria-pressed') === 'true');
      applySourceFilter(active ? active.dataset.sourceFilter : 'all');
    });
  }

  window.setInterval(() => {
    if (transport !== 'playing') return;
    bar += 1;
    setStatus();
    emitStudioEvent('bar_section_tick', {
      source_component: 'empi-dwell',
      message: 'bar boundary reached',
    });
  }, 8000);

  window.addEventListener('empi:studio-session-event', (event) => {
    if (!event.detail || event.detail.schema !== 'empi_beat_skill_studio_session_event_v1') return;
    appendTerminalEvent(event.detail);
  });

  function buildFalknerReplayPacket() {
    return {
      schema: 'empi_beat_skill_falkner_live_session_replay_packet_v1',
      session_id: sessionId,
      plan_id: planId,
      surface: 'empibeats.com/studio',
      replay_surface: 'empibeats.com/tests',
      sequence: falknerEntries.map((entry) => ({
        sequence: entry.sequence,
        event_type: entry.event_type,
        bar: entry.bar,
        lane: entry.lane,
        source_component: entry.source_component,
        message: entry.message,
      })),
      can_reconstruct_live_session: falknerEntries.length > 0,
      local_fallback: true,
      boundary_metadata: {
        audio_playback_heard: false,
        audio_rendered: false,
        audio_exported: false,
        audio_inspected: false,
        quality_claim: false,
        production_handoff: 'disabled',
      },
    };
  }

  function buildPostSessionPublishPacket() {
    const replayPacket = buildFalknerReplayPacket();
    const slug = sessionId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'studio-session';
    return {
      schema: 'empi_beat_skill_studio_post_session_publish_packet_v1',
      session_id: sessionId,
      plan_id: planId,
      test_slug: slug,
      test_page_url: `https://empibeats.com/tests/${slug}/`,
      publish_surface: 'empibeats.com/tests',
      source_surface: 'empibeats.com/studio',
      slack_message: {
        text: `EMPI Beats Studio Replay - ${sessionId}`,
        blocks: [
          {
            type: 'section',
            text: { type: 'mrkdwn', text: `:studio_microphone: *EMPI Beats Studio Replay*\n${replayPacket.sequence.length} events · no audio render claim` },
          },
          {
            type: 'actions',
            elements: [
              { type: 'button', text: { type: 'plain_text', text: 'Open Studio Replay' }, url: `https://empibeats.com/tests/${slug}/` },
              { type: 'button', text: { type: 'plain_text', text: 'Open Test Beats' }, url: 'https://empibeats.com/tests/' },
            ],
          },
        ],
        send_status: 'not_sent',
      },
      replay_packet: replayPacket,
      boundary_metadata: {
        audio_playback_heard: false,
        audio_rendered: false,
        audio_exported: false,
        audio_inspected: false,
        registry_mutation: false,
        palette_mutation: false,
        quality_claim: false,
        production_readiness_claim: false,
      },
    };
  }

  [
    buildStudioEvent('studio_session_start', {
      source_component: 'empi-dwell',
      message: 'studio session opened',
    }),
    buildStudioEvent('transport_state', {
      source_component: 'empi-dwell',
      message: 'transport stopped; awaiting user gesture',
      payload: { state: 'stopped' },
    }),
    buildStudioEvent('lane_state', {
      source_component: 'Pattern Engine',
      lane: 'kick_lane',
      message: 'kick_lane ready',
    }),
    buildStudioEvent('dylan_directive_received', {
      source_component: 'External critique',
      message: 'make the snare less polite',
    }),
    buildStudioEvent('intent_resolved', {
      source_component: 'EMPI',
      lane: 'snare_lane',
      message: 'sharpen snare transient and reduce body tail',
    }),
    buildStudioEvent('producer_prevalidation_result', {
      source_component: 'Producer',
      lane: 'snare_lane',
      message: 'accepted',
    }),
    buildStudioEvent('mutation_scheduled', {
      source_component: 'Pattern Engine',
      lane: 'snare_lane',
      bar: 9,
      message: 'snare_lane swap scheduled at bar 9',
    }),
    buildStudioEvent('falkner_log_result', {
      source_component: 'empi-falkner',
      lane: 'snare_lane',
      bar: 9,
      message: 'event logged',
    }),
  ].forEach(appendTerminalEvent);

  if (falknerMode === 'local_fallback') {
    appendTerminalEvent(buildStudioEvent('falkner_log_result', {
      source_component: 'empi-falkner',
      message: 'local fallback active; empi-falkner unavailable',
      payload: { local_fallback: true, warning: true, non_fatal: true },
    }));
  }

  renderCarryForwardPlan(defaultCarryForward);
  applySourceFilter('all');
  appendTerminalEvent(buildStudioEvent('mutation_planned', {
    source_component: 'Pattern Engine',
    lane: 'snare_lane',
    message: 'carry-forward loaded for snare_lane and counter_lane',
    payload: {
      carry_forward_schema: defaultCarryForward.schema,
      changed_lanes: defaultCarryForward.changed_lanes,
      audio_rendered: false,
      audio_exported: false,
      quality_claim: false,
    },
  }));

  window.__empiStudioTerminal = {
    buildStudioEvent,
    appendTerminalEvent,
    emitStudioEvent,
    terminalLineForEvent,
    falknerEntries,
    buildFalknerReplayPacket,
    buildPostSessionPublishPacket,
    renderCarryForwardPlan,
    defaultCarryForward,
    isHeardFeedback,
  };

  setStatus();
})();
