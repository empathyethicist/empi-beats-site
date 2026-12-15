// EMPI Studio Engine — the plugin slot: Web Audio Modules 2 (webaudiomodules.com, MIT), the open
// browser plugin standard. A WAM loads by URL; an instrument plays as a live lane (mixed, metered,
// muted and soloed like the rest), an effect can sit on the master after the engine.

import type { StudioEngine } from './engine.ts';

interface WamInstance { audioNode: AudioNode; }
interface WamConstructor { createInstance(groupId: string, ctx: BaseAudioContext, state?: unknown): Promise<WamInstance>; }

export interface LoadedPlugin { url: string; instance: WamInstance; lane: number | null; role: 'instrument' | 'master' }

const groups = new WeakMap<BaseAudioContext, Promise<[string, string]>>();

/** Load a WAM from `url` into the engine. */
export async function loadPlugin(engine: StudioEngine, url: string, base: string, opts: { name?: string; role?: 'instrument' | 'master' } = {}): Promise<LoadedPlugin> {
  const ctx = engine.ctx;
  if (!groups.has(ctx)) groups.set(ctx, import(`${base}wam/sdk.js`).then((sdk) => sdk.initializeWamHost(ctx)));
  const [groupId] = await groups.get(ctx)!;
  const mod = await import(new URL(url, globalThis.location?.href ?? base).href);
  const WAM = mod.default as WamConstructor;
  const instance = await WAM.createInstance(groupId, ctx);
  const role = opts.role || 'instrument';
  if (role === 'master') {
    // engine → plugin → speakers
    engine.node.disconnect(); engine.node.connect(instance.audioNode); instance.audioNode.connect(ctx.destination);
    return { url, instance, lane: null, role };
  }
  return { url, instance, lane: engine.live(instance.audioNode, opts.name || 'plugin'), role };
}
