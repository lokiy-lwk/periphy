// Original vector product renders, one per DeviceImageKey. Everything is drawn here from
// primitives (no traced products, no logos). Graphite shells lit from the top-left, a cool rim
// light, a lighting element tinted with `glow`, a floor shadow and a faded reflection.
import { useId, type ReactNode } from 'react';
import type { DeviceImageKey } from '../../../../shared/types';
import { TKL_KEYS, FULL_KEYS, KEY_U, type KeySpec } from './keyboard-layout';

export type ArtKind = DeviceImageKey;

interface Props {
  kind: string;
  /** Lighting colour (#rrggbb or CSS colour). */
  glow?: string;
  /** Per-zone key backlight colours (keyboards). */
  zoneColors?: Record<string, string>;
  variant?: 'hero' | 'thumb';
  className?: string;
  /** Dim the lighting elements (device disconnected / lighting off). */
  dim?: boolean;
}

const W = 480, H = 360, FLOOR = 316;

export function normalizeArtKind(k: unknown): ArtKind {
  const known: ArtKind[] = ['headset-over-ear', 'mouse', 'keyboard-full', 'keyboard-tkl', 'mic-usb', 'gamepad', 'generic'];
  return known.includes(k as ArtKind) ? (k as ArtKind) : 'generic';
}

export function DeviceArt({ kind, glow = 'var(--accent)', zoneColors, variant = 'hero', className, dim }: Props) {
  const raw = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (s: string) => `${raw}-${s}`;
  const k = normalizeArtKind(kind);
  const hero = variant === 'hero';
  const lit = dim ? 0.28 : 1;

  let body: ReactNode;
  switch (k) {
    case 'headset-over-ear': body = <Headset id={id} glow={glow} lit={lit} hero={hero} />; break;
    case 'mouse': body = <Mouse id={id} glow={glow} lit={lit} hero={hero} />; break;
    case 'keyboard-tkl': body = <Keyboard id={id} glow={glow} lit={lit} hero={hero} keys={TKL_KEYS} zoneColors={zoneColors} />; break;
    case 'keyboard-full': body = <Keyboard id={id} glow={glow} lit={lit} hero={hero} keys={FULL_KEYS} zoneColors={zoneColors} full />; break;
    case 'mic-usb': body = <Mic id={id} glow={glow} lit={lit} hero={hero} />; break;
    case 'gamepad': body = <Gamepad id={id} glow={glow} lit={lit} hero={hero} />; break;
    default: body = <Generic id={id} glow={glow} lit={lit} />;
  }

  return (
    <svg className={`device-art art-${k} ${variant} ${className ?? ''}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false"
      style={{ ['--art-glow' as string]: glow }}>
      <defs>
        <linearGradient id={id('shell')} x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#4a5266" />
          <stop offset="0.28" stopColor="#262c3a" />
          <stop offset="0.7" stopColor="#141822" />
          <stop offset="1" stopColor="#0a0c12" />
        </linearGradient>
        <linearGradient id={id('shellSoft')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#353c4d" />
          <stop offset="0.55" stopColor="#1a1f2b" />
          <stop offset="1" stopColor="#0b0d13" />
        </linearGradient>
        <linearGradient id={id('side')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#151924" />
          <stop offset="1" stopColor="#07080c" />
        </linearGradient>
        <radialGradient id={id('plate')} cx="0.35" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#5b6479" />
          <stop offset="0.35" stopColor="#2b3141" />
          <stop offset="1" stopColor="#11141c" />
        </radialGradient>
        <radialGradient id={id('fabric')} cx="0.5" cy="0.45" r="0.6">
          <stop offset="0" stopColor="#0a0b0f" />
          <stop offset="0.7" stopColor="#191c25" />
          <stop offset="1" stopColor="#232734" />
        </radialGradient>
        <linearGradient id={id('rim')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.75" />
          <stop offset="0.3" stopColor="#c9d3ea" stopOpacity="0.12" />
          <stop offset="0.7" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor={glow} stopOpacity={0.55 * lit} />
        </linearGradient>
        <linearGradient id={id('sheen')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id('floor')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#000" stopOpacity="0.75" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id('pool')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor={glow} stopOpacity={0.5 * lit} />
          <stop offset="1" stopColor={glow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('reflFade')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.2" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={id('reflMask')} maskUnits="userSpaceOnUse" x="0" y={FLOOR} width={W} height={H - FLOOR}>
          <rect x="0" y={FLOOR} width={W} height={H - FLOOR} fill={`url(#${id('reflFade')})`} />
        </mask>
        <filter id={id('blur')} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7" /></filter>
        <filter id={id('blurS')} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2" /></filter>
        <clipPath id={id('grille')}><rect x="196" y="46" width="88" height="96" rx="44" /></clipPath>
        <pattern id={id('mesh')} width="6" height="6" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill="#0c0e14" />
          <circle cx="3" cy="3" r="1.35" fill="#2c3242" />
          <circle cx="2.6" cy="2.6" r=".5" fill="#4a5368" />
        </pattern>
      </defs>

      {hero && (
        <>
          <ellipse cx={W / 2} cy={FLOOR + 2} rx="170" ry="16" fill={`url(#${id('floor')})`} />
          <ellipse cx={W / 2} cy={FLOOR} rx="150" ry="22" fill={`url(#${id('pool')})`} className="art-pool" />
          <g mask={`url(#${id('reflMask')})`} opacity="0.9">
            <g transform={`translate(0 ${2 * FLOOR}) scale(1 -1)`}>{body}</g>
          </g>
        </>
      )}
      <g className="art-body">{body}</g>
    </svg>
  );
}

type PartProps = { id: (s: string) => string; glow: string; lit: number; hero: boolean };
const u = (id: (s: string) => string, s: string) => `url(#${id(s)})`;

/* --------------------------------- headset --------------------------------- */

function Headset({ id, glow, lit }: PartProps) {
  return (
    <g>
      {/* far cup: we see its cushion through the band */}
      <g>
        <path d="M150 136 L156 128 L176 128 L180 140" fill="none" stroke="#2a3040" strokeWidth="7" strokeLinecap="round" />
        <ellipse cx="158" cy="214" rx="50" ry="70" fill={u(id, 'shellSoft')} />
        <ellipse cx="158" cy="214" rx="50" ry="70" fill="none" stroke={u(id, 'rim')} strokeWidth="1.4" />
        <ellipse cx="180" cy="216" rx="38" ry="64" fill={u(id, 'fabric')} />
        <ellipse cx="184" cy="218" rx="20" ry="40" fill={u(id, 'mesh')} opacity="0.9" />
        <ellipse cx="180" cy="216" rx="38" ry="64" fill="none" stroke="#ffffff" strokeOpacity="0.07" strokeWidth="1.2" />
      </g>

      {/* headband: steel band and the padded strap under it */}
      <path d="M160 140 C150 52 316 30 318 140" fill="none" stroke="#0c0e14" strokeWidth="20" strokeLinecap="round" />
      <path d="M160 140 C150 52 316 30 318 140" fill="none" stroke={u(id, 'shell')} strokeWidth="16" strokeLinecap="round" />
      <path d="M163 120 C162 62 304 44 314 118" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M174 146 C176 84 296 70 302 146" fill="none" stroke="#11141c" strokeWidth="18" strokeLinecap="round" />
      <path d="M174 146 C176 84 296 70 302 146" fill="none" stroke="#1d2230" strokeWidth="14" strokeLinecap="round" />
      <path d="M180 138 C184 92 290 80 296 138" fill="none" stroke={glow} strokeOpacity={0.55 * lit} strokeWidth="1.2" strokeDasharray="3 4" />

      {/* near yoke */}
      <path d="M318 136 C330 140 338 150 340 162" fill="none" stroke="#2c3343" strokeWidth="8" strokeLinecap="round" />
      <rect x="306" y="124" width="22" height="26" rx="6" fill={u(id, 'shell')} />
      <rect x="306" y="124" width="22" height="26" rx="6" fill="none" stroke={u(id, 'rim')} strokeWidth="1" />

      {/* near cup */}
      <ellipse cx="296" cy="226" rx="66" ry="84" fill="#10131b" />
      <ellipse cx="280" cy="228" rx="62" ry="82" fill={u(id, 'fabric')} />
      <ellipse cx="306" cy="226" rx="66" ry="84" fill={u(id, 'shell')} />
      <ellipse cx="306" cy="226" rx="66" ry="84" fill="none" stroke={u(id, 'rim')} strokeWidth="1.6" />
      <ellipse cx="308" cy="226" rx="56" ry="72" fill="none" stroke={glow} strokeWidth="7" opacity={0.75 * lit} filter={u(id, 'blur')} className="art-led" />
      <ellipse cx="308" cy="226" rx="56" ry="72" fill="none" stroke={glow} strokeWidth="2.4" opacity={lit} className="art-led" />
      <ellipse cx="309" cy="226" rx="48" ry="63" fill={u(id, 'plate')} />
      <ellipse cx="309" cy="226" rx="48" ry="63" fill="none" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="1" />
      {[0, 1, 2, 3].map((i) => (
        <ellipse key={i} cx="310" cy="226" rx={36 - i * 8} ry={48 - i * 10.5} fill="none" stroke="#ffffff" strokeOpacity={0.05 + i * 0.015} strokeWidth="1" />
      ))}
      <path d="M272 190 C284 172 304 164 326 168" fill="none" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="2" strokeLinecap="round" />
      <ellipse cx="306" cy="226" rx="66" ry="84" fill={u(id, 'sheen')} opacity="0.35" />
      {/* volume wheel on the rim */}
      <rect x="352" y="250" width="9" height="26" rx="4.5" fill="#1a1e29" stroke="#ffffff" strokeOpacity="0.15" />

      {/* microphone boom */}
      <path d="M252 286 C238 312 204 320 178 306" fill="none" stroke="#0b0d12" strokeWidth="9" strokeLinecap="round" />
      <path d="M252 286 C238 312 204 320 178 306" fill="none" stroke="#2b3142" strokeWidth="6" strokeLinecap="round" />
      <path d="M250 284 C236 308 206 316 182 303" fill="none" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="1.2" strokeLinecap="round" />
      <rect x="160" y="296" width="26" height="15" rx="7.5" fill={u(id, 'shell')} transform="rotate(14 173 303)" />
      <circle cx="167" cy="301" r="2.4" fill={glow} opacity={lit} />
      <circle cx="167" cy="301" r="6" fill={glow} opacity={0.5 * lit} filter={u(id, 'blurS')} />
    </g>
  );
}

/* --------------------------------- mouse --------------------------------- */

const MOUSE_PATH = 'M240 44 C292 44 318 96 320 154 C322 214 312 256 296 282 C282 304 262 314 240 314 C218 314 198 304 184 282 C168 256 158 214 160 154 C162 96 188 44 240 44 Z';

function Mouse({ id, glow, lit, hero }: PartProps) {
  const rot = 'rotate(-14 240 180)';
  return (
    <g>
      {hero && <ellipse cx="236" cy="296" rx="98" ry="22" fill={glow} opacity={0.35 * lit} filter={u(id, 'blur')} className="art-led" />}
      {/* body side (extrusion) */}
      <g transform="translate(4 16)"><path d={MOUSE_PATH} transform={rot} fill={u(id, 'side')} /></g>
      <g transform="translate(2 8)"><path d={MOUSE_PATH} transform={rot} fill="#0f121a" /></g>
      <g transform={rot}>
        <path d={MOUSE_PATH} fill={u(id, 'shell')} />
        {/* palm light strip, under a clear top */}
        <path d="M194 270 C222 290 258 290 286 270" fill="none" stroke={glow} strokeWidth="9" opacity={0.7 * lit} filter={u(id, 'blur')} className="art-led" />
        <path d="M194 270 C222 290 258 290 286 270" fill="none" stroke={glow} strokeWidth="2.4" opacity={lit} strokeLinecap="round" className="art-led" />
        {/* buttons */}
        <path d="M162 146 C196 132 284 132 318 146" fill="none" stroke="#06070a" strokeWidth="2.2" />
        <path d="M162 147.5 C196 133.5 284 133.5 318 147.5" fill="none" stroke="#ffffff" strokeOpacity="0.12" strokeWidth="1" />
        <path d="M240 48 L240 138" stroke="#06070a" strokeWidth="2.2" />
        <path d="M241.4 50 L241.4 136" stroke="#ffffff" strokeOpacity="0.1" strokeWidth="1" />
        <path d="M196 64 C210 54 226 50 236 50" fill="none" stroke="#ffffff" strokeOpacity="0.4" strokeWidth="2" strokeLinecap="round" />
        {/* wheel */}
        <rect x="229" y="72" width="22" height="48" rx="11" fill="#07080c" />
        <rect x="232" y="75" width="16" height="42" rx="8" fill="#232836" />
        {Array.from({ length: 8 }, (_, i) => <line key={i} x1="233" x2="247" y1={79 + i * 5} y2={79 + i * 5} stroke="#3e4558" strokeWidth="1.4" />)}
        <rect x="232" y="75" width="16" height="42" rx="8" fill="none" stroke={glow} strokeOpacity={0.7 * lit} strokeWidth="1.2" />
        {/* DPI button */}
        <rect x="234" y="128" width="12" height="7" rx="3.5" fill="#0b0d13" stroke="#ffffff" strokeOpacity="0.14" />
        {/* side buttons */}
        <path d="M163 170 C162 186 162 196 163 206" stroke="#05060a" strokeWidth="7" strokeLinecap="round" />
        <path d="M164 214 C164 226 165 236 167 246" stroke="#05060a" strokeWidth="7" strokeLinecap="round" />
        <path d="M165 171 C164 186 164 196 165 205" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="1.2" strokeLinecap="round" />
        <path d={MOUSE_PATH} fill="none" stroke={u(id, 'rim')} strokeWidth="1.6" />
        <path d={MOUSE_PATH} fill={u(id, 'sheen')} opacity="0.4" />
      </g>
    </g>
  );
}

/* --------------------------------- keyboard --------------------------------- */

function Keyboard({ id, glow, lit, hero, keys, zoneColors, full }: PartProps & { keys: KeySpec[]; zoneColors?: Record<string, string>; full?: boolean }) {
  const cols = full ? 22.5 : 18.25;
  const pad = 10;
  const pw = cols * KEY_U + pad * 2, ph = 6.5 * KEY_U + pad * 2;
  // Tilt: compress depth and lean the top edge back. Centre the result in the 480x360 box.
  const sy = 0.6, kx = -0.42;
  const scale = Math.min(1, 440 / (pw + Math.abs(kx) * ph * sy));
  const ox = W / 2 - (pw * scale) / 2 + (-kx * ph * sy * scale) / 2;
  const oy = 196 - (ph * sy * scale) / 2;
  const m = `matrix(${scale} 0 ${kx * sy * scale} ${sy * scale} ${ox} ${oy})`;
  const keyGlow = (z: string) => zoneColors?.[z] ?? glow;
  return (
    <g>
      {hero && <ellipse cx={W / 2} cy="290" rx="200" ry="22" fill={glow} opacity={0.3 * lit} filter={u(id, 'blur')} className="art-led" />}
      <g transform={`translate(0 ${18 * scale})`}><g transform={m}><rect x="0" y="0" width={pw} height={ph} rx="14" fill={u(id, 'side')} /></g></g>
      <g transform={m}>
        <rect x="0" y="0" width={pw} height={ph} rx="14" fill={u(id, 'shellSoft')} />
        <rect x="0.5" y="0.5" width={pw - 1} height={ph - 1} rx="13.5" fill="none" stroke={u(id, 'rim')} strokeWidth="1.4" />
        <rect x={pad - 3} y={pad - 3} width={pw - pad * 2 + 6} height={ph - pad * 2 + 6} rx="6" fill="#06070b" />
        {/* backlight bleeding between the caps */}
        <g opacity={lit} filter={u(id, 'blurS')}>
          {keys.map((k, i) => (
            <rect key={i} x={pad + k.x * KEY_U} y={pad + k.y * KEY_U} width={k.w * KEY_U} height={(k.h ?? 1) * KEY_U} rx="3" fill={keyGlow(k.zone)} opacity="0.55" />
          ))}
        </g>
        {keys.map((k, i) => {
          const x = pad + k.x * KEY_U + 1.6, y = pad + k.y * KEY_U + 1.6, w = k.w * KEY_U - 3.2, h = (k.h ?? 1) * KEY_U - 3.2;
          return (
            <g key={i}>
              <rect x={x} y={y} width={w} height={h} rx="3.2" fill="#0d1017" />
              <rect x={x + 1.6} y={y + 0.8} width={w - 3.2} height={h - 4.4} rx="2.6" fill={u(id, 'shell')} />
              <rect x={x + 2.4} y={y + 1.4} width={w - 4.8} height="1.4" rx=".7" fill="#ffffff" opacity="0.16" />
              {k.legend && <circle cx={x + 5} cy={y + 5.5} r="1.1" fill={keyGlow(k.zone)} opacity={0.9 * lit} />}
            </g>
          );
        })}
        <rect x="0" y={ph - 3} width={pw} height="3" rx="1.5" fill={glow} opacity={0.8 * lit} className="art-led" />
      </g>
      {hero && <g transform={m}><rect x="0" y={ph - 6} width={pw} height="10" fill={glow} opacity={0.45 * lit} filter={u(id, 'blur')} /></g>}
    </g>
  );
}

/* --------------------------------- microphone --------------------------------- */

function Mic({ id, glow, lit, hero }: PartProps) {
  return (
    <g>
      {/* base */}
      <ellipse cx="240" cy="304" rx="92" ry="20" fill="#06070a" />
      <ellipse cx="240" cy="296" rx="92" ry="20" fill={u(id, 'shellSoft')} />
      <path d="M150 294 A92 20 0 0 0 330 294" fill="none" stroke="#ffffff" strokeOpacity="0.08" />
      <ellipse cx="240" cy="294" rx="88" ry="17" fill="none" stroke={u(id, 'rim')} strokeWidth="1.2" />
      <ellipse cx="240" cy="292" rx="40" ry="8" fill="#0a0c11" />
      {/* neck and yoke */}
      <rect x="232" y="232" width="16" height="62" rx="6" fill={u(id, 'shell')} />
      <path d="M176 168 C176 236 304 236 304 168" fill="none" stroke="#0a0c11" strokeWidth="14" strokeLinecap="round" />
      <path d="M176 168 C176 236 304 236 304 168" fill="none" stroke={u(id, 'shell')} strokeWidth="10" strokeLinecap="round" />
      <path d="M178 176 C182 222 230 230 240 230" fill="none" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.2" />
      <circle cx="176" cy="166" r="12" fill={u(id, 'plate')} stroke="#ffffff" strokeOpacity="0.2" />
      <circle cx="304" cy="166" r="12" fill={u(id, 'plate')} stroke="#ffffff" strokeOpacity="0.2" />
      {/* capsule body */}
      <rect x="190" y="40" width="100" height="200" rx="50" fill={u(id, 'shell')} />
      <rect x="196" y="46" width="88" height="140" fill={u(id, 'mesh')} clipPath={`url(#${id('grille')})`} />
      <rect x="196" y="46" width="88" height="96" rx="44" fill="none" stroke="#ffffff" strokeOpacity="0.14" clipPath={`url(#${id('grille')})`} />
      <path d="M206 66 C216 54 230 48 244 48" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
      {/* light ring */}
      <path d="M190 150 Q240 164 290 150" fill="none" stroke={glow} strokeWidth="10" opacity={0.7 * lit} filter={u(id, 'blur')} className="art-led" />
      <path d="M190 150 Q240 164 290 150" fill="none" stroke={glow} strokeWidth="3" opacity={lit} className="art-led" />
      {/* controls */}
      <circle cx="240" cy="188" r="15" fill="#0a0c11" />
      <circle cx="240" cy="188" r="12" fill={u(id, 'plate')} />
      <line x1="240" y1="188" x2="247" y2="180" stroke="#e6ebf5" strokeOpacity="0.8" strokeWidth="2" strokeLinecap="round" />
      <circle cx="240" cy="218" r="5" fill={glow} opacity={lit} />
      {hero && <circle cx="240" cy="218" r="10" fill={glow} opacity={0.4 * lit} filter={u(id, 'blurS')} />}
      <rect x="190" y="40" width="100" height="200" rx="50" fill="none" stroke={u(id, 'rim')} strokeWidth="1.6" />
      <rect x="190" y="40" width="100" height="200" rx="50" fill={u(id, 'sheen')} opacity="0.25" />
    </g>
  );
}

/* --------------------------------- gamepad --------------------------------- */

function Gamepad({ id, glow, lit, hero }: PartProps) {
  const body = 'M120 150 C150 120 200 116 240 116 C280 116 330 120 360 150 C392 180 410 250 392 268 C374 284 346 262 328 238 C312 222 290 218 240 218 C190 218 168 222 152 238 C134 262 106 284 88 268 C70 250 88 180 120 150 Z';
  return (
    <g>
      <ellipse cx="240" cy="296" rx="150" ry="18" fill="#06070a" opacity="0.7" />
      <path d={body} transform="translate(0 6)" fill="#06070a" />
      <path d={body} fill={u(id, 'shell')} />
      <path d={body} fill="none" stroke={u(id, 'rim')} strokeWidth="1.6" />
      {/* touchpad and lightbar */}
      <rect x="200" y="132" width="80" height="38" rx="10" fill="#0a0c11" stroke="#ffffff" strokeOpacity="0.1" />
      <rect x="196" y="176" width="88" height="5" rx="2.5" fill={glow} opacity={lit} className="art-led" />
      {hero && <rect x="196" y="176" width="88" height="5" rx="2.5" fill={glow} opacity={0.5 * lit} filter={u(id, 'blurS')} />}
      {/* sticks */}
      {[205, 275].map((x) => (
        <g key={x}>
          <circle cx={x} cy="208" r="20" fill="#0a0c11" />
          <circle cx={x} cy="206" r="15" fill={u(id, 'plate')} />
        </g>
      ))}
      {/* d-pad and face buttons */}
      <path d="M142 168 h10 v-10 h10 v10 h10 v10 h-10 v10 h-10 v-10 h-10 z" fill="#0a0c11" stroke="#ffffff" strokeOpacity="0.18" />
      {[[338, 154], [338, 182], [324, 168], [352, 168]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="7" fill={u(id, 'plate')} stroke="#ffffff" strokeOpacity="0.2" />
      ))}
      <path d="M130 140 C150 120 190 114 230 114" fill="none" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="1.4" strokeLinecap="round" />
    </g>
  );
}

/* --------------------------------- generic --------------------------------- */

function Generic({ id, glow, lit }: Omit<PartProps, 'hero'>) {
  return (
    <g>
      <ellipse cx="240" cy="242" rx="130" ry="44" fill="#06070a" />
      <ellipse cx="240" cy="226" rx="130" ry="44" fill={u(id, 'shell')} />
      <ellipse cx="240" cy="226" rx="130" ry="44" fill="none" stroke={u(id, 'rim')} strokeWidth="1.4" />
      <ellipse cx="240" cy="222" rx="70" ry="22" fill={u(id, 'plate')} />
      <ellipse cx="240" cy="222" rx="96" ry="31" fill="none" stroke={glow} strokeWidth="2.4" opacity={lit} className="art-led" />
      <ellipse cx="240" cy="222" rx="96" ry="31" fill="none" stroke={glow} strokeWidth="8" opacity={0.6 * lit} filter={u(id, 'blur')} />
    </g>
  );
}

export const ART_SIZE = { W, H };
