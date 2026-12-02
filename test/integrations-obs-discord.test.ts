import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ObsClient, isRecord, obsAuthResponse, obsAuthString, reconnectDelay, validateObsUrl,
  type ObsClientOptions, type WebSocketLike
} from '../src/main/features/integrations/obs';
import {
  DiscordRpc, OP_FRAME, OP_HANDSHAKE, OP_PING, OP_PONG, decodeFrames, discordIpcPaths, encodeFrame,
  sanitizeActivity, sanitizeButtons, type DiscordActivity, type DiscordFrame, type DiscordSocketLike
} from '../src/main/features/integrations/discord';
import {
  IntegrationController, renderTemplate, sanitizeControllerConfig,
  type ActiveGame, type ControllerError, type ObsControllerTarget, type PresenceControllerTarget
} from '../src/main/features/integrations/controller';

/** Let promise continuations run without waiting on a wall clock. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

// ---- OBS fake WebSocket -----------------------------------------------------------------------
class FakeSocket implements WebSocketLike {
  readonly sent: Array<Record<string, unknown>> = [];
  readonly closes: Array<{ code?: number; reason?: string }> = [];
  readonly url: string;
  readyState = 0;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(url: string) { this.url = url; }

  send(data: string): void { this.sent.push(JSON.parse(data) as Record<string, unknown>); }

  close(code?: number, reason?: string): void {
    this.closes.push({ code, reason });
    this.emit('close', { code, reason });
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set<(event: unknown) => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }

  message(payload: unknown): void { this.emit('message', { data: JSON.stringify(payload) }); }
}

function obsFactory(instances: FakeSocket[]): (url: string) => FakeSocket {
  return (url) => {
    const socket = new FakeSocket(url);
    instances.push(socket);
    return socket;
  };
}

function obsClient(instances: FakeSocket[], options: Partial<ObsClientOptions> = {}): ObsClient {
  return new ObsClient({
    socketFactory: obsFactory(instances),
    requestTimeoutMs: 150,
    backoff: { baseMs: 5, factor: 2, maxMs: 20, jitter: 0 },
    ...options
  });
}

function hello(socket: FakeSocket, auth = false): void {
  socket.message({
    op: 0,
    d: {
      obsWebSocketVersion: '5.4.2',
      rpcVersion: 1,
      ...(auth ? { authentication: { challenge: 'challenge456', salt: 'salt123' } } : {})
    }
  });
}

function identified(socket: FakeSocket): void {
  socket.message({ op: 2, d: { negotiatedRpcVersion: 1 } });
}

async function readyObs(client: ObsClient, instances: FakeSocket[]): Promise<FakeSocket> {
  const ready = client.connect();
  const socket = instances[0];
  assert.ok(socket, 'the OBS factory runs synchronously');
  hello(socket);
  identified(socket);
  await ready;
  return socket;
}

function requests(socket: FakeSocket): Array<Record<string, unknown>> {
  return socket.sent.filter((message) => message.op === 6);
}

function requestData(socket: FakeSocket, index: number): Record<string, unknown> {
  const message = requests(socket)[index];
  return message && isRecord(message.d) ? message.d : {};
}

function respond(socket: FakeSocket, request: Record<string, unknown>, data: Record<string, unknown> = {}): void {
  socket.message({
    op: 7,
    d: {
      requestType: request.requestType,
      requestId: request.requestId,
      requestStatus: { result: true, code: 100 },
      responseData: data
    }
  });
}

test('OBS URL validation only accepts loopback ws:// URLs', () => {
  assert.equal(validateObsUrl('ws://127.0.0.1:4455'), 'ws://127.0.0.1:4455');
  assert.equal(validateObsUrl('ws://localhost'), 'ws://127.0.0.1:4455');
  assert.equal(validateObsUrl('ws://[::1]:4455/'), 'ws://[::1]:4455');
  assert.throws(() => validateObsUrl('wss://127.0.0.1:4455'), /ws:\/\//);
  assert.throws(() => validateObsUrl('http://127.0.0.1:4455'), /ws:\/\//);
  assert.throws(() => validateObsUrl('ws://192.168.1.20:4455'), /this machine/);
  assert.throws(() => validateObsUrl('ws://user:pass@127.0.0.1:4455'), /credentials/);
  assert.throws(() => validateObsUrl('ws://127.0.0.1:4455/obs'), /path/);
  assert.throws(() => validateObsUrl('ws://127.0.0.1:0'), /port/);
});

test('OBS v5 authentication uses the documented double SHA-256/base64 token', () => {
  assert.equal(obsAuthString('supersecret', 'salt123'), 'yF4xC2uxjRZIOf33PcbkeU9nyvtii+uHQH+lqQLYdEA=');
  assert.equal(
    obsAuthResponse('supersecret', 'salt123', 'challenge456'),
    'V8pVriFPEtnaK7wzQPlqOgkXegTAwSevsIeJLiFx/Nw='
  );
});

test('OBS identifies with auth and correlates out-of-order request responses', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances, { password: 'supersecret' });
  t.after(() => client.disconnect());
  const events: string[] = [];
  client.onEvent((event) => events.push(event.type));

  const ready = client.connect();
  const socket = instances[0];
  hello(socket, true);
  const identify = socket.sent.find((message) => message.op === 1);
  const identifyData = identify && isRecord(identify.d) ? identify.d : {};
  assert.equal(identifyData.rpcVersion, 1);
  assert.equal(identifyData.eventSubscriptions, 140);
  assert.equal(identifyData.authentication, 'V8pVriFPEtnaK7wzQPlqOgkXegTAwSevsIeJLiFx/Nw=');
  identified(socket);
  await ready;
  assert.equal(client.connected, true);

  const scenesPromise = client.getScenes();
  const scenePromise = client.setCurrentScene('Gameplay');
  assert.equal(requests(socket).length, 2);
  const sceneList = requestData(socket, 0);
  const setScene = requestData(socket, 1);
  assert.equal(sceneList.requestType, 'GetSceneList');
  assert.equal(setScene.requestType, 'SetCurrentProgramScene');
  assert.deepEqual(setScene.requestData, { sceneName: 'Gameplay' });

  // Answer the second request first: correlation must use requestId, not arrival order.
  respond(socket, setScene);
  respond(socket, sceneList, {
    currentProgramSceneName: 'Gameplay',
    scenes: [{ sceneName: 'Gameplay', sceneIndex: 0 }, { sceneName: 'Desktop', sceneIndex: 1 }]
  });
  assert.deepEqual(await scenesPromise, ['Gameplay', 'Desktop']);
  await scenePromise;
  assert.equal(client.currentScene, 'Gameplay');

  socket.message({
    op: 5,
    d: { eventType: 'CurrentProgramSceneChanged', eventIntent: 4, eventData: { sceneName: 'Desktop' } }
  });
  socket.message({
    op: 5,
    d: {
      eventType: 'SceneItemEnableStateChanged',
      eventIntent: 128,
      eventData: { sceneName: 'Desktop', sceneItemId: 12, sceneItemEnabled: false }
    }
  });
  assert.equal(client.currentScene, 'Desktop');
  assert.deepEqual(events, ['connected', 'scene', 'source']);
});

test('OBS resolves scene item ids for source enable and toggle', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances);
  t.after(() => client.disconnect());
  const socket = await readyObs(client, instances);

  const enablePromise = client.setSourceEnabled('Gameplay', 'Muted', true);
  const idRequest = requestData(socket, 0);
  assert.equal(idRequest.requestType, 'GetSceneItemId');
  assert.deepEqual(idRequest.requestData, { sceneName: 'Gameplay', sourceName: 'Muted' });
  respond(socket, idRequest, { sceneItemId: 12 });
  await flushMicrotasks();
  const setRequest = requestData(socket, 1);
  assert.equal(setRequest.requestType, 'SetSceneItemEnabled');
  assert.deepEqual(setRequest.requestData, { sceneName: 'Gameplay', sceneItemId: 12, sceneItemEnabled: true });
  respond(socket, setRequest);
  await enablePromise;

  const togglePromise = client.toggleSource('Gameplay', 'Muted');
  respond(socket, requestData(socket, 2), { sceneItemId: 12 });
  await flushMicrotasks();
  const readRequest = requestData(socket, 3);
  assert.equal(readRequest.requestType, 'GetSceneItemEnabled');
  respond(socket, readRequest, { sceneItemEnabled: true });
  await flushMicrotasks();
  const toggleSet = requestData(socket, 4);
  assert.deepEqual(toggleSet.requestData, { sceneName: 'Gameplay', sceneItemId: 12, sceneItemEnabled: false });
  respond(socket, toggleSet);
  assert.equal(await togglePromise, false);
});

test('OBS rejects a Hello that needs a password when none is configured', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances);
  t.after(() => client.disconnect());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ready = client.connect();
  hello(instances[0], true);
  await assert.rejects(ready, /requires a password/);
  assert.equal(client.connected, false);
  t.mock.timers.tick(100);
  assert.equal(instances.length, 1, 'authentication errors must not reconnect');
});

test('OBS authentication close code is fatal and does not reconnect', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances, { password: 'wrong' });
  t.after(() => client.disconnect());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ready = client.connect();
  const socket = instances[0];
  hello(socket, true);
  const identify = socket.sent.find((message) => message.op === 1);
  const identifyData = identify && isRecord(identify.d) ? identify.d : {};
  assert.equal(typeof identifyData.authentication, 'string');

  socket.close(4009, 'Authentication failed');
  await assert.rejects(ready, /authentication failed/i);
  t.mock.timers.tick(100);
  assert.equal(instances.length, 1);
});

test('OBS request timeout rejects and ignores a late response', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances, { requestTimeoutMs: 100 });
  t.after(() => client.disconnect());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const socket = await readyObs(client, instances);

  const timedOut = client.setCurrentScene('Gameplay');
  t.mock.timers.tick(100);
  await assert.rejects(timedOut, /timed out/);
  respond(socket, requestData(socket, 0));
  assert.equal(client.connected, true);
});

test('OBS closes on oversized messages instead of parsing them', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances, { maxMessageBytes: 256 });
  t.after(() => client.disconnect());
  const socket = await readyObs(client, instances);
  socket.message({ op: 5, d: { eventType: 'X', eventData: { blob: 'x'.repeat(600) } } });
  assert.equal(socket.closes.at(-1)?.code, 1009);
  assert.equal(client.connected, false);
});

test('OBS reconnects with backoff after an unexpected close', async (t) => {
  const instances: FakeSocket[] = [];
  const client = obsClient(instances, { backoff: { baseMs: 5, factor: 2, maxMs: 20, jitter: 0 } });
  t.after(() => client.disconnect());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const socket = await readyObs(client, instances);
  const reconnects: boolean[] = [];
  client.onEvent((event) => {
    if (event.type === 'disconnected') reconnects.push(event.willReconnect);
  });

  socket.close(1006, 'gone');
  assert.deepEqual(reconnects, [true]);
  t.mock.timers.tick(5);
  assert.equal(instances.length, 2);
  hello(instances[1]);
  identified(instances[1]);
  assert.equal(client.connected, true);
});

test('OBS backoff is exponential and clamped', () => {
  const options = { baseMs: 100, factor: 3, maxMs: 1000, jitter: 0 };
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => reconnectDelay(n, options)), [100, 300, 900, 1000, 1000]);
  assert.equal(reconnectDelay(2, { baseMs: 100, factor: 2, maxMs: 1000, jitter: 0.5 }, () => 0), 200);
  assert.equal(reconnectDelay(2, { baseMs: 100, factor: 2, maxMs: 1000, jitter: 0.5 }, () => 1), 600);
});

// ---- Discord fake socket ----------------------------------------------------------------------
class FakeDiscordSocket implements DiscordSocketLike {
  readonly path: string;
  readonly written: Buffer[] = [];
  ended = 0;
  private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  constructor(path: string) { this.path = path; }

  write(data: Buffer): boolean {
    this.written.push(Buffer.from(data));
    return true;
  }

  end(): void {
    this.ended += 1;
    this.emit('close');
  }

  destroy(): void {
    this.ended += 1;
    this.emit('close');
  }

  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...args);
  }

  frames(): DiscordFrame[] {
    return decodeFrames(Buffer.concat(this.written)).messages;
  }

  sendFrame(op: number, data: unknown): void {
    this.emit('data', encodeFrame(op, data));
  }
}

function discordFactory(sockets: FakeDiscordSocket[], paths: string[] = []): (path: string) => Promise<FakeDiscordSocket> {
  return async (path) => {
    paths.push(path);
    const socket = new FakeDiscordSocket(path);
    sockets.push(socket);
    return socket;
  };
}

function discordFrames(socket: FakeDiscordSocket): Array<Record<string, unknown>> {
  return socket.frames().filter((frame) => frame.op === OP_FRAME).flatMap((frame) => (isRecord(frame.data) ? [frame.data] : []));
}

function lastActivityFrame(socket: FakeDiscordSocket): Record<string, unknown> {
  const frames = discordFrames(socket).filter((payload) => payload.cmd === 'SET_ACTIVITY');
  return frames.at(-1) ?? {};
}

function nonceOf(payload: Record<string, unknown>): string {
  return typeof payload.nonce === 'string' ? payload.nonce : '';
}

function discordReady(socket: FakeDiscordSocket): void {
  socket.sendFrame(OP_FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 }, nonce: null });
}

async function readyDiscord(
  sockets: FakeDiscordSocket[],
  options: Partial<ConstructorParameters<typeof DiscordRpc>[0]> = {}
): Promise<DiscordRpc> {
  const rpc = new DiscordRpc({
    clientId: '123456789012345678',
    socketFactory: discordFactory(sockets),
    socketPaths: ['\\\\.\\pipe\\discord-ipc-0'],
    handshakeTimeoutMs: 200,
    requestTimeoutMs: 200,
    backoff: { baseMs: 5, factor: 2, maxMs: 20, jitter: 0 },
    ...options
  });
  const ready = rpc.connect();
  await flushMicrotasks();
  assert.equal(sockets.length, 1);
  assert.ok(sockets[0].written.length > 0);
  discordReady(sockets[0]);
  await ready;
  return rpc;
}

test('Discord handshake, activity, and clear use v1 IPC framing', async (t) => {
  const sockets: FakeDiscordSocket[] = [];
  const paths: string[] = [];
  const rpc = new DiscordRpc({
    clientId: '123456789012345678',
    socketFactory: discordFactory(sockets, paths),
    socketPaths: ['\\\\.\\pipe\\discord-ipc-0'],
    handshakeTimeoutMs: 200,
    requestTimeoutMs: 200
  });
  t.after(() => rpc.disconnect());

  const ready = rpc.connect();
  await flushMicrotasks();
  assert.deepEqual(paths, ['\\\\.\\pipe\\discord-ipc-0']);
  const handshake = sockets[0].frames()[0];
  assert.equal(handshake.op, OP_HANDSHAKE);
  assert.deepEqual(handshake.data, { v: 1, client_id: '123456789012345678' });
  assert.equal(rpc.connected, false);
  discordReady(sockets[0]);
  await ready;
  assert.equal(rpc.connected, true);

  const activityPromise = rpc.setActivity({
    details: 'Playing Periphy',
    state: 'Testing',
    timestamps: { start: 1_700_000_000_000 },
    assets: { large_image: 'periphy', large_text: 'Periphy' },
    buttons: [
      { label: 'Site', url: 'https://example.com' },
      { label: 'Bad', url: 'javascript:alert(1)' }
    ]
  });
  const payload = lastActivityFrame(sockets[0]);
  assert.equal(payload.cmd, 'SET_ACTIVITY');
  const args = isRecord(payload.args) ? payload.args : {};
  assert.equal(args.pid, process.pid);
  const activity = isRecord(args.activity) ? args.activity : {};
  assert.equal(activity.details, 'Playing Periphy');
  assert.equal(activity.state, 'Testing');
  assert.deepEqual(activity.timestamps, { start: 1_700_000_000_000 });
  assert.deepEqual(activity.buttons, [{ label: 'Site', url: 'https://example.com' }]);
  sockets[0].sendFrame(OP_FRAME, { cmd: 'SET_ACTIVITY', data: { ok: true }, evt: null, nonce: nonceOf(payload) });
  await activityPromise;

  const clearPromise = rpc.clearActivity();
  const clearPayload = lastActivityFrame(sockets[0]);
  assert.notEqual(nonceOf(clearPayload), nonceOf(payload));
  const clearArgs = isRecord(clearPayload.args) ? clearPayload.args : {};
  assert.equal(clearArgs.activity, null);
  sockets[0].sendFrame(OP_FRAME, { cmd: 'SET_ACTIVITY', data: { ok: true }, evt: null, nonce: nonceOf(clearPayload) });
  await clearPromise;
});

test('Discord answers PING and handles responses split across chunks', async (t) => {
  const sockets: FakeDiscordSocket[] = [];
  const rpc = await readyDiscord(sockets);
  t.after(() => rpc.disconnect());
  const socket = sockets[0];

  const activityPromise = rpc.setActivity({ details: 'Split' });
  const nonce = nonceOf(lastActivityFrame(socket));
  const response = encodeFrame(OP_FRAME, { cmd: 'SET_ACTIVITY', data: { ok: true }, evt: null, nonce });
  socket.emit('data', response.subarray(0, 5));
  assert.equal(rpc.connected, true);
  socket.emit('data', response.subarray(5));
  await activityPromise;

  socket.sendFrame(OP_PING, { ping: 7 });
  const pong = socket.frames().find((frame) => frame.op === OP_PONG);
  assert.deepEqual(pong?.data, { ping: 7 });
});

test('Discord rejects an ERROR response and keeps the connection', async (t) => {
  const sockets: FakeDiscordSocket[] = [];
  const rpc = await readyDiscord(sockets);
  t.after(() => rpc.disconnect());
  const socket = sockets[0];

  const activityPromise = rpc.setActivity({ details: 'Bad' });
  socket.sendFrame(OP_FRAME, {
    cmd: 'SET_ACTIVITY',
    evt: 'ERROR',
    data: { code: 4002, message: 'bad activity payload' },
    nonce: nonceOf(lastActivityFrame(socket))
  });
  await assert.rejects(activityPromise, /bad activity payload/);
  assert.equal(rpc.connected, true);
});

test('Discord rejects an invalid application id from the handshake', async (t) => {
  const sockets: FakeDiscordSocket[] = [];
  const rpc = new DiscordRpc({
    clientId: '123456789012345678',
    socketFactory: discordFactory(sockets),
    socketPaths: ['\\\\.\\pipe\\discord-ipc-0'],
    handshakeTimeoutMs: 200
  });
  t.after(() => rpc.disconnect());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ready = rpc.connect();
  await flushMicrotasks();
  sockets[0].sendFrame(OP_FRAME, {
    cmd: 'DISPATCH',
    evt: 'ERROR',
    data: { code: 4000, message: 'Invalid Client ID' },
    nonce: null
  });
  await assert.rejects(ready, /Invalid Client ID/);
  t.mock.timers.tick(100);
  assert.equal(sockets.length, 1);
});

test('Discord reconnects after the local socket closes', async (t) => {
  const sockets: FakeDiscordSocket[] = [];
  const rpc = await readyDiscord(sockets);
  t.after(() => rpc.disconnect());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sockets[0].end();
  t.mock.timers.tick(5);
  await flushMicrotasks();
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1].written.length > 0, true);
  discordReady(sockets[1]);
  assert.equal(rpc.connected, true);
});

test('Discord rejects non-numeric application ids', () => {
  assert.throws(() => new DiscordRpc({ clientId: 'not-an-id' }), /snowflake/);
  assert.throws(() => new DiscordRpc({ clientId: '123' }), /snowflake/);
});

test('Discord IPC paths match the platform conventions', () => {
  assert.deepEqual(discordIpcPaths({ platform: 'win32', count: 2 }), [
    '\\\\?\\pipe\\discord-ipc-0',
    '\\\\?\\pipe\\discord-ipc-1'
  ]);
  assert.deepEqual(
    discordIpcPaths({
      platform: 'linux',
      env: { XDG_RUNTIME_DIR: '/run/user/1000', TMPDIR: '/run/user/1000', TMP: '/tmp', TEMP: '' },
      count: 1
    }),
    ['/run/user/1000/discord-ipc-0', '/tmp/discord-ipc-0']
  );
});

test('Discord activity sanitisation enforces text limits and http(s) buttons', () => {
  const activity = sanitizeActivity({
    details: 'x'.repeat(300),
    state: 'ok',
    startedAt: 1_700_000_000_000,
    assets: { large_text: 'no image key' },
    buttons: [
      { label: 'ftp', url: 'ftp://example.com' },
      { label: 'Web', url: 'https://example.com' }
    ]
  });
  assert.ok(activity);
  assert.equal(activity.details?.length, 128);
  assert.equal(activity.state, 'ok');
  assert.deepEqual(activity.timestamps, { start: 1_700_000_000_000 });
  assert.equal(activity.assets, undefined);
  assert.deepEqual(activity.buttons, [{ label: 'Web', url: 'https://example.com' }]);
  assert.equal(sanitizeActivity({ buttons: [{ label: 'Web', url: 'https://example.com' }] }), null);
  assert.equal(sanitizeButtons([
    { label: 'a', url: 'https://a.example' },
    { label: 'b', url: 'https://b.example' },
    { label: 'c', url: 'https://c.example' }
  ]).length, 2);
});

// ---- Controller -------------------------------------------------------------------------------
class FakeObsTarget implements ObsControllerTarget {
  scenes: string[] = [];
  sources: Array<{ scene: string; source: string; enabled: boolean }> = [];
  failScene: Error | null = null;

  async setCurrentScene(scene: string): Promise<void> {
    if (this.failScene) throw this.failScene;
    this.scenes.push(scene);
  }

  async setSourceEnabled(scene: string, source: string, enabled: boolean): Promise<void> {
    this.sources.push({ scene, source, enabled });
  }
}

class FakePresenceTarget implements PresenceControllerTarget {
  activities: DiscordActivity[] = [];
  clears = 0;

  async setActivity(activity: DiscordActivity): Promise<void> {
    this.activities.push(activity);
  }

  async clearActivity(): Promise<void> {
    this.clears += 1;
  }
}

test('controller maps game/profile state to OBS scenes and Discord presence', async () => {
  const obs = new FakeObsTarget();
  const presence = new FakePresenceTarget();
  const controller = new IntegrationController({
    obs,
    presence,
    debounceMs: 0,
    now: () => 1_700_000_000_000,
    config: {
      obs: { enabled: true, sceneByGame: { 'game.exe': 'Gameplay' }, idleScene: 'Desktop' },
      discord: { enabled: true, details: '{profile}', state: '{game}', showElapsed: true }
    }
  });

  controller.update({
    game: { exe: 'GAME.EXE', title: 'My Game' },
    profile: { id: 'p1', name: 'FPS', model: 'm1' }
  });
  await controller.flush();
  assert.deepEqual(obs.scenes, ['Gameplay']);
  assert.equal(presence.activities.length, 1);
  assert.equal(presence.activities[0].details, 'FPS');
  assert.equal(presence.activities[0].state, 'My Game');
  assert.deepEqual(presence.activities[0].timestamps, { start: 1_700_000_000_000 });

  controller.setGame(null);
  await controller.flush();
  assert.deepEqual(obs.scenes, ['Gameplay', 'Desktop']);
  assert.equal(presence.activities.length, 2);
  assert.equal(presence.activities[1].details, 'FPS');
  assert.equal(presence.activities[1].state, undefined);
  assert.equal(presence.activities[1].timestamps, undefined);
});

test('controller applies profile scenes when no game rule exists', async () => {
  const obs = new FakeObsTarget();
  const controller = new IntegrationController({
    obs,
    debounceMs: 0,
    config: { obs: { enabled: true, sceneByProfile: { headset_model: 'Headset Scene' } } }
  });
  controller.setProfile({ id: 'p1', name: 'Music', model: 'HEADSET_MODEL' });
  await controller.flush();
  assert.deepEqual(obs.scenes, ['Headset Scene']);
});

test('controller debounces bursty mute changes into one action', async (t) => {
  const obs = new FakeObsTarget();
  const controller = new IntegrationController({
    obs,
    debounceMs: 25,
    config: { obs: { enabled: true, muteSource: { scene: 'Gameplay', source: 'Muted' } } }
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  controller.setMuted(true);
  controller.setMuted(false);
  assert.equal(obs.sources.length, 0);
  t.mock.timers.tick(25);
  await controller.flush();
  assert.deepEqual(obs.sources, [{ scene: 'Gameplay', source: 'Muted', enabled: false }]);

  controller.setMuted(true);
  await controller.flush();
  assert.deepEqual(obs.sources.at(-1), { scene: 'Gameplay', source: 'Muted', enabled: true });
});

test('controller reports OBS failures and still updates Discord', async () => {
  const obs = new FakeObsTarget();
  obs.failScene = new Error('OBS offline');
  const presence = new FakePresenceTarget();
  const errors: ControllerError[] = [];
  const controller = new IntegrationController({
    obs,
    presence,
    debounceMs: 0,
    config: {
      obs: { enabled: true, sceneByGame: { 'game.exe': 'Gameplay' } },
      discord: { enabled: true, details: '{game}', state: 'Periphy' }
    }
  });
  controller.onError((error) => errors.push(error));
  const game: ActiveGame = { exe: 'game.exe', title: 'My Game' };
  controller.setGame(game);
  await controller.flush();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].scope, 'obs');
  assert.match(errors[0].message, /OBS offline/);
  assert.equal(presence.activities.length, 1);
  assert.equal(presence.activities[0].details, 'My Game');
  assert.equal(presence.activities[0].state, 'Periphy');
});

test('controller refresh re-sends state after a transport reconnect', async () => {
  const obs = new FakeObsTarget();
  const presence = new FakePresenceTarget();
  const controller = new IntegrationController({
    obs,
    presence,
    debounceMs: 0,
    config: {
      obs: { enabled: true, sceneByGame: { 'game.exe': 'Gameplay' } },
      discord: { enabled: true, details: '{game}' }
    }
  });
  controller.setGame({ exe: 'game.exe', title: 'My Game' });
  await controller.flush();
  assert.equal(obs.scenes.length, 1);
  assert.equal(presence.activities.length, 1);

  controller.refresh();
  await controller.flush();
  assert.deepEqual(obs.scenes, ['Gameplay', 'Gameplay']);
  assert.equal(presence.activities.length, 2);
});

test('controller respects enable flags and clears presence when disabled', async () => {
  const obs = new FakeObsTarget();
  const presence = new FakePresenceTarget();
  const controller = new IntegrationController({
    obs,
    presence,
    debounceMs: 0,
    config: {
      obs: { enabled: false, sceneByGame: { 'game.exe': 'Gameplay' } },
      discord: { enabled: true, details: '{profile}' }
    }
  });
  controller.update({
    game: { exe: 'game.exe' },
    profile: { id: 'p1', name: 'FPS', model: 'm1' }
  });
  await controller.flush();
  assert.equal(obs.scenes.length, 0);
  assert.equal(presence.activities.length, 1);

  controller.setConfig({ obs: { enabled: false }, discord: { enabled: false } });
  await controller.flush();
  assert.equal(presence.clears, 1);
});

test('controller config sanitisation drops malformed mappings', () => {
  const config = sanitizeControllerConfig({
    obs: {
      enabled: 'yes',
      sceneByGame: { ' GAME.EXE ': '  Gameplay  ', '': 'Ignored' },
      idleScene: '   ',
      muteSource: { scene: 'Gameplay', source: '' }
    },
    discord: {
      details: '  ',
      state: undefined,
      buttons: [{ label: 'Bad', url: 'javascript:alert(1)' }]
    }
  });
  assert.equal(config.obs.enabled, false);
  assert.deepEqual(config.obs.sceneByGame, { 'game.exe': 'Gameplay' });
  assert.equal(config.obs.idleScene, null);
  assert.equal(config.obs.muteSource, null);
  assert.equal(config.discord.details, '');
  assert.equal(config.discord.state, '{game}');
  assert.deepEqual(config.discord.buttons, []);
  assert.equal(renderTemplate('Hi {profile} / {game}', { profile: 'FPS' }), 'Hi FPS /');
});
