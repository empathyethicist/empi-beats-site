// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.
// EMPI Studio Engine — the plugin slot: Web Audio Modules 2 (webaudiomodules.com, MIT), the open
// browser plugin standard. A WAM loads by URL; an instrument plays as a live lane (mixed, metered,
// muted and soloed like the rest), an effect can sit on the master after the engine.

                                                

                                               
                                                                                                                           

                                                                                                                        

const groups = new WeakMap                                             ();

/** Load a WAM from `url` into the engine. */
export async function loadPlugin(engine              , url        , base        , opts                                                    = {})                        {
  const ctx = engine.ctx;
  if (!groups.has(ctx)) groups.set(ctx, import(`${base}wam/sdk.js`).then((sdk) => sdk.initializeWamHost(ctx)));
  const [groupId] = await groups.get(ctx) ;
  const mod = await import(new URL(url, globalThis.location?.href ?? base).href);
  const WAM = mod.default                  ;
  const instance = await WAM.createInstance(groupId, ctx);
  const role = opts.role || 'instrument';
  if (role === 'master') {
    // engine → plugin → speakers
    engine.node.disconnect(); engine.node.connect(instance.audioNode); instance.audioNode.connect(ctx.destination);
    return { url, instance, lane: null, role };
  }
  return { url, instance, lane: engine.live(instance.audioNode, opts.name || 'plugin'), role };
}
