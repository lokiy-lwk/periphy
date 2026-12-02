import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextImmediate } from 'node:timers/promises';
import {
  MAX_WEBHOOK_SECRET, WebhookEngine, normalizeWebhookUrl, sanitizeWebhookEndpoints, signWebhook, validateWebhookUrl
} from '../src/main/features/integrations/webhooks';
import {
  HomeAssistantClient, homeAssistantEntities, normalizeHomeAssistantUrl, sanitizeEntityPrefix,
  validateHomeAssistantUrl
} from '../src/main/features/integrations/home-assistant';
import { BridgeRuntime } from '../src/main/features/integrations/bridge';
import { HttpEventApi, parseEvent } from '../src/main/features/integrations/http-api';
import { defaultConfig, FeaturesConfigStore, sanitizeConfig } from '../src/main/features/config';
import type {
  IntegrationsConfig, IntegrationsWebhookEndpoint, IntegrationsWebhooksConfig
} from '../src/shared/app-features';

interface FetchCall { url: string; init: RequestInit }

function recordingFetch(handler: (call: FetchCall, index: number) => Promise<Response> | Response): {
  fetch: typeof fetch; calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  return { fetch: impl, calls };
}

function endpoint(patch: Partial<IntegrationsWebhookEndpoint> = {}): IntegrationsWebhookEndpoint {
  return {
    id: 'wh-1', name: 'Receiver', url: 'https://hooks.example/periphy', enabled: true,
    events: ['device', 'profile', 'lighting', 'mic', 'battery', 'feature'], secret: 's3cret', ...patch
  };
}

function webhookConfig(patch: Partial<IntegrationsWebhooksConfig> = {}): IntegrationsWebhooksConfig {
  return { enabled: true, endpoints: [endpoint()], timeoutMs: 5000, attempts: 3, ...patch };
}

function integrations(patch: Partial<IntegrationsConfig> = {}): IntegrationsConfig {
  return { ...defaultConfig().integrations, ...patch };
}

// ---- Webhook URLs and sanitisation ------------------------------------------------------------

test('webhook URLs require https except on loopback', () => {
  assert.equal(validateWebhookUrl('https://example.com/hook'), null);
  assert.equal(validateWebhookUrl('http://127.0.0.1:9000/hook'), null);
  assert.equal(validateWebhookUrl('http://localhost/hook'), null);
  assert.equal(validateWebhookUrl('http://evil.example/hook'), 'protocol');
  assert.equal(validateWebhookUrl('ftp://example.com/hook'), 'protocol');
  assert.equal(validateWebhookUrl('https://user:pass@example.com/hook'), 'credentials');
  assert.equal(validateWebhookUrl('not a url'), 'invalid');
  assert.equal(validateWebhookUrl('  '), 'empty');
  assert.equal(validateWebhookUrl(`https://example.com/${'a'.repeat(600)}`), 'toolong');
  assert.equal(normalizeWebhookUrl('https://example.com/hook#frag'), 'https://example.com/hook');
});

test('webhook endpoints are sanitised: limits, ids, event allow-list and prototype keys', () => {
  const raw = JSON.parse(`[
    {"id":"a","name":" A ","url":"https://ok.example/hook","events":["device","device","nope","__proto__"],"secret":"${'s'.repeat(300)}","enabled":true,"extra":"ignored"},
    {"id":"a","name":"dup","url":"http://127.0.0.1:9000/x","events":["mic"]},
    {"id":"b","name":"remote http","url":"http://evil.example/x"},
    {"id":"c","name":"creds","url":"https://user:pass@x.example"},
    {"id":"d","name":"ftp","url":"ftp://x"},
    {"__proto__":{"polluted":true},"url":"https://ok.example/proto"}
  ]`);
  const list = sanitizeWebhookEndpoints(raw);
  assert.equal(list.length, 3);
  assert.equal(list[0].name, 'A');
  assert.deepEqual(list[0].events, ['device']);
  assert.equal(list[0].secret.length, MAX_WEBHOOK_SECRET);
  assert.equal(Object.hasOwn(list[0], 'extra'), false);
  assert.notEqual(list[1].id, 'a');
  assert.equal(list[1].url, 'http://127.0.0.1:9000/x');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  const many = sanitizeWebhookEndpoints(Array.from({ length: 20 }, (_, i) => ({ url: `https://e${i}.example/x` })));
  assert.equal(many.length, 8);

  // An empty URL is an in-progress editor row, not a receiver.
  const drafts = sanitizeWebhookEndpoints([{ id: 'draft', name: 'New', url: '', events: ['device'] }]);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].url, '');
  assert.deepEqual(drafts[0].events, ['device']);
});

test('webhook config sanitisation clamps attempts and timeout', () => {
  const cfg = sanitizeConfig({
    integrations: {
      webhooks: { enabled: true, attempts: 99, timeoutMs: 1, endpoints: [{ url: 'https://example.com/x' }] },
      homeAssistant: {
        enabled: true, baseUrl: 'http://ha.example:8123', token: 'tok\u0000en',
        entityPrefix: '..My Prefix!!', publishIntervalMs: 1
      }
    }
  });
  assert.equal(cfg.integrations.webhooks.attempts, 5);
  assert.equal(cfg.integrations.webhooks.timeoutMs, 1000);
  assert.equal(cfg.integrations.webhooks.endpoints.length, 1);
  // A remote http:// Home Assistant URL is not usable and is dropped.
  assert.equal(cfg.integrations.homeAssistant.baseUrl, '');
  assert.equal(cfg.integrations.homeAssistant.token, 'token');
  assert.equal(cfg.integrations.homeAssistant.entityPrefix, 'my_prefix');
  assert.equal(cfg.integrations.homeAssistant.publishIntervalMs, 5000);
  // Loopback http is accepted.
  const loopback = sanitizeConfig({ integrations: { homeAssistant: { baseUrl: 'http://127.0.0.1:8123/' } } });
  assert.equal(loopback.integrations.homeAssistant.baseUrl, 'http://127.0.0.1:8123');
});

test('config patches keep webhook endpoints when another section is saved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'td-bridge-'));
  try {
    const store = new FeaturesConfigStore(dir);
    store.set({ integrations: { webhooks: webhookConfig() } });
    store.set({ integrations: { homeAssistant: { token: 'tok' } } });
    const cfg = store.get();
    assert.equal(cfg.integrations.webhooks.endpoints.length, 1);
    assert.equal(cfg.integrations.webhooks.endpoints[0].secret, 's3cret');
    assert.equal(cfg.integrations.homeAssistant.token, 'tok');
    store.flush();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- Webhook engine ---------------------------------------------------------------------------

test('webhook dispatch signs the exact body and sends the event envelope', async () => {
  const { fetch, calls } = recordingFetch(() => new Response('{}', { status: 200 }));
  const engine = new WebhookEngine({
    fetch, version: '1.2.3', now: () => Date.UTC(2026, 0, 1),
    sleep: async () => { throw new Error('no retry expected'); }, log: () => undefined
  });
  engine.configure(webhookConfig());
  const results = await engine.dispatch('battery', { battery: { level: 76, charging: false } });

  assert.equal(results.length, 1);
  assert.equal(results[0].ok, true);
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, 'https://hooks.example/periphy');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  const headers = init.headers as Record<string, string>;
  assert.equal(headers['content-type'], 'application/json');
  assert.equal(headers['x-periphy-event'], 'battery');
  assert.match(headers['x-periphy-delivery'], /^[0-9a-f-]{36}$/);
  const body = String(init.body);
  assert.equal(headers['x-periphy-signature-256'], signWebhook('s3cret', body));
  const expected = createHmac('sha256', 's3cret').update(body).digest('hex');
  assert.equal(headers['x-periphy-signature-256'], `sha256=${expected}`);
  const envelope = JSON.parse(body) as Record<string, unknown>;
  assert.equal(envelope.app, 'periphy');
  assert.equal(envelope.version, '1.2.3');
  assert.equal(envelope.event, 'battery');
  assert.equal(envelope.at, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(envelope.data, { battery: { level: 76, charging: false } });
  assert.equal(engine.status().delivered, 1);
});

test('webhooks respect the endpoint event selection and the global enable flag', async () => {
  const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
  const engine = new WebhookEngine({ fetch, sleep: async () => undefined });
  engine.configure(webhookConfig({
    endpoints: [
      endpoint({ id: 'd', events: ['device'] }),
      endpoint({ id: 'm', events: ['mic'] }),
      endpoint({ id: 'off', events: ['battery'], enabled: false })
    ]
  }));
  const sent = await engine.dispatch('battery', { battery: null });
  assert.equal(sent.length, 0);
  assert.equal(calls.length, 0);
  await engine.dispatch('device', { device: null });
  assert.equal(calls.length, 1);
  assert.equal((calls[0].init.headers as Record<string, string>)['x-periphy-event'], 'device');

  engine.configure(webhookConfig({ enabled: false }));
  assert.deepEqual(await engine.dispatch('device', {}), []);
});

test('transient webhook failures retry with exponential backoff', async () => {
  const statuses = [500, 502];
  const { fetch, calls } = recordingFetch(() => new Response('', { status: statuses.shift() ?? 200 }));
  const sleeps: number[] = [];
  const engine = new WebhookEngine({
    fetch, random: () => 0.5, sleep: async (ms) => { sleeps.push(ms); }, log: () => undefined
  });
  engine.configure(webhookConfig());
  const [result] = await engine.dispatch('device', { device: null });

  assert.equal(result.ok, true);
  assert.equal(result.attempts, 3);
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [500, 1000]);
  assert.equal(engine.status().delivered, 1);
  assert.equal(engine.status().failed, 0);
});

test('changing the webhook config cancels an in-flight retry loop', async () => {
  let fetches = 0;
  const engine = new WebhookEngine({
    fetch: (async () => { fetches++; return new Response('', { status: 500 }); }) as typeof fetch,
    sleep: async () => { engine.configure(webhookConfig({ timeoutMs: 6000 })); },
    log: () => undefined
  });
  engine.configure(webhookConfig({ attempts: 5 }));
  const [result] = await engine.dispatch('device', { device: null });
  assert.equal(fetches, 1);
  assert.equal(result.error, 'cancelled');
  assert.equal(engine.status().failed, 0);
});

test('non-transient webhook failures are final and reported without the secret', async () => {
  const logs: string[] = [];
  const { fetch, calls } = recordingFetch(() => new Response('', { status: 400 }));
  const engine = new WebhookEngine({ fetch, sleep: async () => undefined, log: (m) => logs.push(m) });
  engine.configure(webhookConfig({ attempts: 5 }));
  const [result] = await engine.dispatch('device', { device: null });

  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(calls.length, 1);
  assert.equal(engine.status().failed, 1);
  assert.equal(engine.status().state, 'error');
  assert.ok(logs.every((line) => !line.includes('s3cret')));
});

test('webhook timeouts are retried and the test button sends one unsigned-capable request', async () => {
  const abort = (): never => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
  const { fetch, calls } = recordingFetch(abort);
  const sleeps: number[] = [];
  const engine = new WebhookEngine({
    fetch, random: () => 0, sleep: async (ms) => { sleeps.push(ms); }, log: () => undefined
  });
  engine.configure(webhookConfig({ attempts: 2 }));
  const [result] = await engine.dispatch('device', { device: null });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'timeout');
  assert.equal(calls.length, 2);
  assert.equal(sleeps.length, 1);

  const ok = recordingFetch(() => new Response('', { status: 202 }));
  const testEngine = new WebhookEngine({ fetch: ok.fetch, sleep: async () => undefined });
  testEngine.configure(webhookConfig({ enabled: false }));
  const tested = await testEngine.test('wh-1');
  assert.equal(tested.ok, true);
  assert.equal(ok.calls.length, 1);
  assert.equal((ok.calls[0].init.headers as Record<string, string>)['x-periphy-event'], 'test');
  assert.deepEqual(await testEngine.test('missing'), { ok: false, message: 'unknown endpoint' });
});

// ---- Home Assistant ---------------------------------------------------------------------------

test('Home Assistant URLs and entity prefixes follow the same rules', () => {
  assert.equal(validateHomeAssistantUrl('https://ha.example:8123'), null);
  assert.equal(validateHomeAssistantUrl('http://127.0.0.1:8123'), null);
  assert.equal(validateHomeAssistantUrl('http://ha.example:8123'), 'protocol');
  assert.equal(validateHomeAssistantUrl('https://ha.example/?q=1'), 'invalid');
  assert.equal(validateHomeAssistantUrl('https://user:pass@ha.example'), 'credentials');
  assert.equal(normalizeHomeAssistantUrl('https://ha.example:8123/'), 'https://ha.example:8123');
  assert.equal(normalizeHomeAssistantUrl('https://ha.example/hass/'), 'https://ha.example/hass');
  assert.equal(sanitizeEntityPrefix(' Desk One '), 'desk_one');
  assert.equal(sanitizeEntityPrefix(''), 'periphy');
});

test('Home Assistant entity mapping covers missing and present state', () => {
  const entities = homeAssistantEntities('desk', {
    device: { name: 'Arctis Nova 3' }, profile: { name: 'FPS' }, muted: true,
    battery: { level: 76.4, charging: false }
  });
  const byId = Object.fromEntries(entities.map((e) => [e.entityId, e]));
  assert.equal(byId['sensor.desk_battery'].state, '76');
  assert.equal(byId['sensor.desk_battery'].attributes.unit_of_measurement, '%');
  assert.equal(byId['sensor.desk_charging'].state, 'off');
  assert.equal(byId['sensor.desk_device'].state, 'Arctis Nova 3');
  assert.equal(byId['sensor.desk_profile'].state, 'FPS');
  assert.equal(byId['sensor.desk_muted'].state, 'on');

  const empty = Object.fromEntries(homeAssistantEntities('x', {
    device: null, profile: null, muted: undefined, battery: null
  }).map((e) => [e.entityId, e]));
  assert.equal(empty['sensor.x_battery'].state, 'unavailable');
  assert.equal(empty['sensor.x_charging'].state, 'unavailable');
  assert.equal(empty['sensor.x_muted'].state, 'unavailable');
  assert.equal(empty['sensor.x_device'].state, 'none');
});

test('Home Assistant publishing posts each entity, dedupes and never logs the token', async () => {
  const logs: string[] = [];
  const { fetch, calls } = recordingFetch(() => new Response('{}', { status: 200 }));
  const client = new HomeAssistantClient({ fetch, now: () => 1234, log: (m) => logs.push(m) });
  client.configure({
    enabled: true, baseUrl: 'https://ha.example:8123/', token: 'tok-abc',
    entityPrefix: 'Desk', publishIntervalMs: 30_000
  });
  const snapshot = {
    device: { name: 'Arctis' }, profile: { name: 'FPS' }, muted: false,
    battery: { level: 50, charging: true }
  };
  assert.equal(await client.publish(snapshot), true);
  assert.equal(calls.length, 5);
  assert.ok(calls.every((c) => c.url.startsWith('https://ha.example:8123/api/states/sensor.desk_')));
  assert.ok(calls.every((c) => (c.init.headers as Record<string, string>).authorization === 'Bearer tok-abc'));
  const batteryCall = calls.find((c) => c.url.endsWith('_battery'));
  assert.ok(batteryCall);
  assert.deepEqual(JSON.parse(String(batteryCall.init.body)).state, '50');
  assert.equal(client.status().state, 'ready');
  assert.equal(client.status().published, 1);

  // Unchanged snapshot: no extra request.
  await client.publish(snapshot);
  assert.equal(calls.length, 5);
  // Forced interval republish always sends.
  await client.publish(snapshot, { force: true });
  assert.equal(calls.length, 10);
  assert.ok(logs.every((line) => !line.includes('tok-abc')));
});

test('Home Assistant auth failures surface a token hint without the token', async () => {
  const logs: string[] = [];
  const { fetch, calls } = recordingFetch(() => new Response('', { status: 401 }));
  const client = new HomeAssistantClient({ fetch, log: (m) => logs.push(m) });
  client.configure({
    enabled: true, baseUrl: 'https://ha.example', token: 'tok-secret', entityPrefix: 'periphy', publishIntervalMs: 30_000
  });
  assert.equal(await client.publish({ device: null, profile: null, muted: undefined, battery: null }), false);
  assert.equal(calls.length, 1);
  assert.equal(client.status().state, 'error');
  assert.match(client.status().lastError ?? '', /token/);
  assert.ok(logs.every((line) => !line.includes('tok-secret')));
  const tested = await client.test();
  assert.equal(tested.ok, false);
  assert.equal(tested.status, 401);
});

// ---- Bridge lifecycle -------------------------------------------------------------------------

test('bridge debounces bursts and delivers one event per changed field type', async () => {
  const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
  const bridge = new BridgeRuntime({
    config: integrations({ webhooks: webhookConfig({ endpoints: [endpoint({ events: ['device', 'battery', 'mic'] })] }) }),
    version: '1.0.0', log: () => undefined, debounceMs: 60_000, fetch
  });
  try {
    bridge.setDevice({ id: '1', name: 'First', model: 'm' });
    bridge.setDevice({ id: '2', name: 'Second', model: 'm' });
    bridge.setBattery({ level: 10, charging: false });
    bridge.setMuted(true);
    assert.equal(calls.length, 0, 'the debounce window must hold the events');
    await bridge.flush();
    assert.equal(calls.length, 3);
    const events = calls.map((c) => (c.init.headers as Record<string, string>)['x-periphy-event']).sort();
    assert.deepEqual(events, ['battery', 'device', 'mic']);
    const deviceBody = calls.find((c) => (c.init.headers as Record<string, string>)['x-periphy-event'] === 'device');
    assert.ok(deviceBody);
    assert.deepEqual(JSON.parse(String(deviceBody.init.body)).data.device, { id: '2', name: 'Second', model: 'm' });
  } finally { bridge.dispose(); }
});

test('bridge debounce timer fires without an explicit flush', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
  const bridge = new BridgeRuntime({
    config: integrations({ webhooks: webhookConfig() }),
    version: '1.0.0', log: () => undefined, debounceMs: 10, fetch
  });
  try {
    bridge.setDevice({ id: '1', name: 'One', model: 'm' });
    assert.equal(calls.length, 0);
    t.mock.timers.tick(9);
    assert.equal(calls.length, 0);
    t.mock.timers.tick(1);
    // Let the dispatch promise chain settle; no wall-clock delay is involved.
    await nextImmediate();
    await nextImmediate();
    assert.equal(calls.length, 1);
  } finally {
    bridge.dispose();
    t.mock.timers.reset();
  }
});

test('bridge emits feature events with section names and stops after dispose', async () => {
  const { fetch, calls } = recordingFetch(() => new Response('', { status: 200 }));
  const bridge = new BridgeRuntime({
    config: integrations({ webhooks: webhookConfig({ endpoints: [endpoint({ events: ['feature', 'device'] })] }) }),
    version: '1.0.0', log: () => undefined, debounceMs: 60_000, fetch
  });
  bridge.featuresChanged(['osd', 'scene']);
  await bridge.flush();
  assert.equal(calls.length, 1);
  assert.equal((calls[0].init.headers as Record<string, string>)['x-periphy-event'], 'feature');
  const body = JSON.parse(String(calls[0].init.body)) as { data: { sections: string[] } };
  assert.deepEqual(body.data.sections, ['osd', 'scene']);
  assert.equal(String(calls[0].init.body).includes('s3cret'), false);

  bridge.dispose();
  bridge.setDevice({ id: '1', name: 'One', model: 'm' });
  await bridge.flush();
  assert.equal(calls.length, 1, 'no delivery after dispose');
});

test('bridge publishes Home Assistant state and reports status without secrets', async () => {
  const { fetch, calls } = recordingFetch(() => new Response('{}', { status: 200 }));
  const bridge = new BridgeRuntime({
    config: integrations({
      webhooks: webhookConfig({ enabled: false }),
      homeAssistant: {
        enabled: true, baseUrl: 'https://ha.example', token: 'tok-abc',
        entityPrefix: 'desk', publishIntervalMs: 30_000
      }
    }),
    version: '1.0.0', log: () => undefined, debounceMs: 0, fetch,
    state: {
      device: { id: '1', name: 'Arctis', model: 'm' },
      profile: { id: 'p', name: 'FPS', model: 'm' },
      muted: true,
      battery: { level: 90, charging: false }
    }
  });
  try {
    await bridge.flush();
    assert.equal(calls.length, 5);
    const status = bridge.status();
    assert.equal(status.homeAssistant.state, 'ready');
    assert.equal(status.homeAssistant.published, 1);
    assert.equal(JSON.stringify(status).includes('tok-abc'), false);
    assert.equal(JSON.stringify(status).includes('s3cret'), false);
    assert.deepEqual(bridge.snapshot().battery, { level: 90, charging: false });
    await bridge.testHomeAssistant();
  } finally { bridge.dispose(); }
});

// ---- Inbound event API -----------------------------------------------------------------------

test('inbound parsing accepts Home Assistant service calls and sanitises scenes', () => {
  assert.deepEqual(parseEvent({ service: 'periphy.set_profile', data: { profile: 'FPS' } }), { type: 'profile', profile: 'FPS' });
  assert.deepEqual(parseEvent({ action: 'set_profile', profile: 'FPS', model: 'm1' }), { type: 'profile', profile: 'FPS', model: 'm1' });
  assert.deepEqual(parseEvent({ type: 'service', service: 'notify', data: { title: 'Hi', detail: 'There' } }), { type: 'osd', title: 'Hi', detail: 'There' });
  assert.deepEqual(
    parseEvent({ type: 'lighting', scene: { effect: 'static', color1: '#FF0000', brightness: 500, speed: 0, junk: true } }),
    { type: 'lighting', scene: { effect: 'static', color1: '#ff0000', brightness: 100, speed: 1 } }
  );
  assert.equal(parseEvent({ type: 'lighting', scene: { junk: true } }), null);
  assert.equal(parseEvent({ service: 'delete_everything' }), null);
  assert.equal(parseEvent({ type: 'profile', profile: '' }), null);
});

test('inbound API keeps the bearer token and loopback checks on every endpoint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'td-api-'));
  const received: unknown[] = [];
  const api = new HttpEventApi({
    portFile: join(dir, 'port.txt'), getToken: () => 'secret-token-123456',
    onEvent: (e) => { received.push(e); },
    getState: () => ({ profile: 'FPS', battery: 80 })
  });
  const port = await api.start();
  try {
    const base = `http://127.0.0.1:${port}`;
    const auth = { authorization: 'Bearer secret-token-123456' };
    assert.equal((await fetch(`${base}/v1/state`)).status, 401);
    assert.equal((await fetch(`${base}/v1/service`, { method: 'POST', body: '{}' })).status, 401);
    const state = await fetch(`${base}/v1/state`, { headers: auth });
    assert.equal(state.status, 200);
    assert.deepEqual((await state.json() as { state: unknown }).state, { profile: 'FPS', battery: 80 });

    const service = await fetch(`${base}/v1/service`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ service: 'set_profile', data: { profile: 'FPS' } })
    });
    assert.equal(service.status, 200);
    assert.deepEqual(received, [{ type: 'profile', profile: 'FPS' }]);

    const event = await fetch(`${base}/v1/events`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({ type: 'service', service: 'notify', data: { title: 'Hi' } })
    });
    assert.equal(event.status, 200);
    assert.deepEqual(received[1], { type: 'osd', title: 'Hi', detail: undefined });

    assert.equal((await fetch(`${base}/v1/service`, {
      method: 'POST', headers: auth, body: JSON.stringify({ service: 'nope' })
    })).status, 400);
    assert.equal((await fetch(`${base}/v1/state`, {
      headers: { ...auth, origin: 'http://evil.example' }
    })).status, 403);
  } finally {
    api.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
