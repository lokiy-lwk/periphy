// Icons: Lucide (consistent 24px grid, 1.75 stroke). Components use the stable names below.
import {
  Activity, AlertTriangle, AudioLines, BatteryCharging, Bluetooth, Check, ChevronDown, ChevronRight, Copy, FlaskConical, Filter,
  Gauge, Hand, Headphones, Info, Keyboard, Layers, Lightbulb, Link, Lock, Mic, MicOff, MousePointer2, Mouse, MoreHorizontal, Pencil,
  Plus, Power, Radio, RefreshCw, RotateCcw, Search, Settings, SlidersHorizontal, SlidersVertical, Signal, Trash2, Unlink, Usb, Volume2, X,
  Zap, Palette, Sun, Timer, Vibrate, Waves, Ear, Crosshair, Move, Sparkles, Gamepad2, Wrench, Battery, Plug, Download, Upload, Play, Square, CircleDot, Monitor, Folder, FolderPlus, Menu, type LucideIcon
} from 'lucide-react';

const P = {
  headset: Headphones, mic: Mic, micOff: MicOff, micGone: MicOff, bolt: Zap, warn: AlertTriangle, info: Info, chevron: ChevronDown,
  chevronRight: ChevronRight, dots: MoreHorizontal, search: Search, plus: Plus, check: Check, x: X, sliders: SlidersHorizontal,
  gear: Settings, layers: Layers, flask: FlaskConical, refresh: RefreshCw, power: Power, signal: Signal, reset: RotateCcw,
  pencil: Pencil, copy: Copy, trash: Trash2, speaker: Volume2, wave: Activity, lock: Lock, usb: Usb, bluetooth: Bluetooth,
  unlink: Unlink, live: Radio, link: Link, mouse: Mouse, keyboard: Keyboard, bulb: Lightbulb, haptics: Vibrate, eq: AudioLines,
  gauge: Gauge, filter: Filter, cursor: MousePointer2, palette: Palette, sun: Sun, timer: Timer, waves: Waves, ear: Ear,
  crosshair: Crosshair, move: Move, sparkles: Sparkles, hand: Hand, gamepad: Gamepad2, charging: BatteryCharging,
  eqv: SlidersVertical, tools: Wrench, battery: Battery, plug: Plug, download: Download, upload: Upload, play: Play, stop: Square,
  rec: CircleDot, monitor: Monitor, folder: Folder, folderPlus: FolderPlus, menu: Menu
} satisfies Record<string, LucideIcon>;

type Name = keyof typeof P;

export function Icon({ name, size = 16, label, className }: { name: Name; size?: number; label?: string; className?: string }) {
  const C = P[name] ?? Info;
  return (
    <C className={`icon ${className ?? ''}`} size={size} strokeWidth={1.75} absoluteStrokeWidth={false}
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable={false} />
  );
}

export type IconName = Name;

/** Best icon for a setting, from its key and kind. */
export function settingIcon(key: string, kind: string): Name {
  const k = key.toLowerCase();
  if (kind === 'dpiStages') return 'crosshair';
  if (kind === 'colorZones' || k.includes('color') || k.includes('colour')) return 'palette';
  if (kind === 'keymap') return k.includes('macro') ? 'sparkles' : 'keyboard';
  if (k.includes('brightness')) return 'sun';
  if (k.includes('effect')) return 'sparkles';
  if (k.includes('speed')) return 'gauge';
  if (k.includes('sidetone') || k.includes('monitor')) return 'ear';
  if (k.includes('mute')) return 'micOff';
  if (k.includes('mic') || k.includes('gain') || k.includes('input') || k.includes('pattern')) return 'mic';
  if (k.includes('volume') || k.includes('limiter') || k.includes('output')) return 'speaker';
  if (k.includes('sleep') || k.includes('inactiv') || k.includes('autooff') || k.includes('timer') || k.includes('power')) return 'timer';
  if (k.includes('battery')) return 'charging';
  if (k.includes('haptic') || k.includes('intensity')) return 'haptics';
  if (k.includes('polling')) return 'signal';
  if (k.includes('lift')) return 'move';
  if (k.includes('angle')) return 'crosshair';
  if (k.includes('actuation') || k.includes('trigger')) return 'gauge';
  if (k.includes('game')) return 'gamepad';
  if (k.includes('filter') || k.includes('pass') || k.includes('gate')) return 'filter';
  if (k.includes('range') || k.includes('wireless') || k.includes('bluetooth')) return 'signal';
  if (k.includes('reset') || k.includes('factory')) return 'reset';
  if (kind === 'toggle') return 'power';
  if (kind === 'slider') return 'sliders';
  return 'info';
}
