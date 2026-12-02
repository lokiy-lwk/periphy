# Integrations

## Local HTTP event API

Off by default. Turn it on in **Tools > Integrations**.

- Binds `127.0.0.1` only, on a random port. The port is written to `integration-port.txt` in the Periphy data folder (Settings > About > Data folder) and removed when the API stops.
- Every request needs `Authorization: Bearer <token>`. The token is shown on the Integrations page (and can be regenerated). It is stored in `features.json`.
- Requests that carry an `Origin` header (web pages) or a non-loopback `Host` header are refused. Bodies are limited to 8 KB.

### Endpoints

| Method and path | Purpose |
|---|---|
| `GET /v1/ping` | `{"ok":true,"app":"periphy"}` |
| `GET /v1/state` | Current device/profile/battery/lighting snapshot (no secrets) |
| `POST /v1/events` | Post one event (JSON body) |
| `POST /v1/service` | Home Assistant `rest_command` style service call |

### Events

```json
{ "type": "osd", "title": "Boss fight", "detail": "optional" }
{ "type": "lighting", "scene": { "effect": "static", "color1": "#ff0000", "brightness": 100 } }
{ "type": "profile", "model": "arctis_nova_3x_wireless", "profile": "FPS" }
{ "type": "profile", "profile": "FPS" }
```

- `osd` shows a message in the on-screen display (the OSD must be enabled).
- `lighting` merges the partial scene over the saved one and syncs it to all devices, with the normal Experimental gating. Only the known scene fields (`effect`, `color1`, `color2`, `brightness`, `speed`) are read; everything else is ignored.
- `profile` activates the profile with that name (case-insensitive) for that model. When `model` is omitted the active device is used, which makes a Home Assistant `rest_command` simple.

Home Assistant service bodies are accepted on both `POST /v1/events` and `POST /v1/service`:

```json
{ "service": "periphy.set_profile", "data": { "profile": "FPS" } }
{ "service": "periphy.set_lighting", "data": { "scene": { "effect": "static", "color1": "#ff0000" } } }
{ "service": "periphy.notify", "data": { "title": "Hello", "detail": "From Home Assistant" } }
```

`service` (or `action`) is case-insensitive, the optional `periphy.` prefix is stripped, and `data` may be omitted when the fields are top-level. Supported services: `profile`/`set_profile`/`activate_profile`, `lighting`/`set_lighting`/`scene`/`set_scene`, `osd`/`notify`/`set_osd`/`show_osd`. The bearer token is required on every endpoint, including `/v1/state`; the loopback `Host` and missing `Origin` checks are unchanged.

Responses: `200 {"ok":true}`, `400` (bad JSON or unknown event), `401`, `403`, `404`, `413`, `500`.

### Example

```sh
PORT=$(cat "$APPDATA/Periphy/integration-port.txt")
curl -H "Authorization: Bearer $TOKEN" -d '{"type":"osd","title":"Hello"}' http://127.0.0.1:$PORT/v1/events
```

## Outbound webhooks

Off by default. `integrations.webhooks` in `features.json` holds `enabled`, up to 8 endpoints, `timeoutMs` (1-15 s) and `attempts` (1-5).

Each endpoint has a local `id`, a `name`, an http(s) `url`, its own `enabled` flag, an event list and an optional `secret`. Non-loopback URLs must be `https`; plain `http` is accepted for `127.0.0.1`/`localhost`/`[::1]` only. URLs with embedded credentials are rejected and the fragment is dropped.

Event types: `device`, `profile`, `lighting`, `mic`, `battery` and `feature`. `feature` carries the changed section names only — values and integration secrets are never sent.

```json
{
  "app": "periphy",
  "version": "0.1.0",
  "event": "battery",
  "at": "2026-01-01T12:00:00.000Z",
  "data": { "battery": { "level": 76, "charging": false } }
}
```

Headers: `content-type: application/json`, `user-agent`, `x-periphy-event`, `x-periphy-delivery` and, when a secret is set, `x-periphy-signature-256: sha256=<hex HMAC-SHA256 of the exact body>`.

Delivery retries only transient failures (network errors, timeouts, `408`, `425`, `429`, `5xx`) with exponential backoff (0.5 s doubling, ±20 % jitter, 15 s cap). Other `4xx` responses are final. Redirects are refused, so an `https` receiver cannot be downgraded. Bursty state changes are debounced before delivery. Secrets are never logged; logs show the receiver id and an origin+path redaction of the URL.

## Home Assistant

Off by default. `integrations.homeAssistant` holds `enabled`, `baseUrl`, the long-lived `token`, `entityPrefix` (default `periphy`) and `publishIntervalMs` (5-300 s).

- `baseUrl` must be `https` unless the host is loopback; query strings and fragments are rejected.
- States are posted to `/api/states/<entity>` with `Authorization: Bearer <token>`:
  `sensor.<prefix>_battery` (%), `_charging` (`on`/`off`), `_device`, `_profile`, `_muted` (`on`/`off`). Missing data publishes `unavailable`.
- Publishing is coalesced with the same debounce as webhooks, skipped when the snapshot did not change, and repeated on the configured interval (also after a failure, with a capped retry delay).
- The **Test** button performs `GET <baseUrl>/api/` only; it never writes a state. `401`/`403` reports a token problem without echoing the token.

Inbound service calls use the local HTTP API, which binds `127.0.0.1` only. A Home Assistant instance on another machine cannot reach it directly; run Home Assistant on the same computer (or use your own authenticated reverse proxy). With the API enabled and a token, a `rest_command` looks like this (replace `PORT` with the value in `integration-port.txt`):

```yaml
rest_command:
  periphy_profile:
    url: "http://127.0.0.1:PORT/v1/service"
    method: post
    headers:
      authorization: "Bearer !secret periphy_token"
    content_type: "application/json"
    payload: '{"service":"set_profile","data":{"profile":"{{ profile }}"}}'
```

Both integrations are reconciled on every `features.json` change, disabled transports are stopped, and the status shown by `integrations:status` (`bridge.webhooks`, `bridge.homeAssistant`) never contains a token or signing key. `integrations:testWebhook` and `integrations:testHomeAssistant` return a short message, not a secret.


## OBS WebSocket

Off by default. `integrations.obs` in `features.json` holds the enable flag, password, scene maps and optional mute source. The endpoint is fixed at `ws://127.0.0.1:4455` (no URL override). Rules: scene by foreground executable (`sceneByGame`, `*` fallback), then by device model (`sceneByProfile`), `idleScene` after a game with a rule exits, and `muteSource` enabled while the device reports the microphone muted. Foreground, active profile, active device and mute state are pushed to `IntegrationController`; transport reconnects call `refresh()`, which re-sends the current scene.

## Discord rich presence

Built-in client (`src/main/features/integrations/discord.ts`, `DiscordRpc`) over Discord's standard local IPC paths: no socket path override is accepted. Configure `integrations.discord` in `features.json`: enable flag, numeric application id, `details`/`state` templates (`{device}` `{profile}` `{model}` `{game}`), optional image/asset texts, elapsed timer and at most two http(s) buttons.

The legacy `PresenceProvider` extension point (`presence.ts`) still works and still receives `presenceEnabled`; the `presence` field of `integrations:status` mirrors the injected provider or the Discord transport.
