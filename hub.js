'use strict';

const { randomBytes, randomUUID } = require('node:crypto');

class SetupError extends Error {}

// Hub 1.2.8 has no plugin API for adding an account with a route. This adapter
// hands this plugin the live host for one action. Other actions use stock dispatch.
function bindHost(PluginHost, owner, actions) {
  const original = PluginHost.prototype.runAction;
  function runAction(id, name, arg) {
    const plugin = this.plugins.get(id);
    if (id !== 'zsb-account-setup' || !Object.hasOwn(actions, name) || plugin?.mod !== owner || plugin.state !== 'running') {
      return original.call(this, id, name, arg);
    }
    return actions[name](this);
  }
  PluginHost.prototype.runAction = runAction;
  return () => {
    if (PluginHost.prototype.runAction === runAction) PluginHost.prototype.runAction = original;
  };
}

// Save the account and both route fields together with the live Store's atomic
// writer. The account is paused if the normal Hub start refuses it.
function addPinned(host, routeId, identity, partition) {
  const { store, engine } = host;
  if (!engine.hasRoute(routeId) || engine.routeDown(routeId)) throw new SetupError('The selected route is unavailable.');
  if (store.accounts.some(account => account.userId === identity.userId)) {
    throw new SetupError('This account is already in Hub. Choose a new account or cancel setup.');
  }
  let id;
  do { id = randomBytes(2).toString('hex'); } while (store.get(id));
  const account = {
    id, userId: identity.userId, name: identity.name || 'Account ' + (store.accounts.length + 1),
    token: identity.token, partition, route: routeId, routePin: routeId,
    type: 'auto', addedAt: Date.now(), wasRunning: false, lastClickAt: 0,
  };
  store.accounts.push(account);
  try {
    store.saveAccounts();
  } catch {
    store.accounts.pop();
    throw new SetupError('Hub could not save the account. Retry Add to Hub.');
  }
  // A persisted account remains usable when farming needs a free slot or a main account.
  let started;
  try {
    if (engine.settings.main?.userId && engine.hasRoom(routeId)) started = engine.start(id);
  } catch {
    // Keep the successful handoff even if Hub cannot start the farmer.
  }
  // The account is already committed; UI listeners cannot undo the handoff.
  try { engine.emit('change'); } catch {}
  return { id, name: account.name, started: started?.ok === true };
}

async function enrollAutoGrind(host, ctx, id) {
  if (ctx.shared.get('auto-grind/enrollment')?.version !== 1) {
    return ' Enable Auto Grind in Plugins, then choose this account in Farming → Auto Grind.';
  }
  const ticket = randomUUID();
  ctx.shared.set('auto-grind-enrollment', { id, ticket, at: Date.now() });
  try {
    const result = await host.runAction('auto-grind', 'enroll-from-setup', ticket);
    if (result?.ok) return ' ' + result.message;
    return ' Auto Grind could not start this plan. ' + (result?.error || 'Check Farming → Auto Grind.');
  } catch {
    return ' Auto Grind could not save the plan. Select this account in Farming → Auto Grind.';
  } finally {
    ctx.shared.set('auto-grind-enrollment', null);
  }
}

module.exports = { addPinned, bindHost, enrollAutoGrind, SetupError };
