// Which analysis specs are integrated into this build (shown in Settings > About).
import type { SpecStatus } from '../shared/types';

export const SPEC_STATUS: SpecStatus[] = [
  { name: 'gg-analysis/nova3x-protocol.json', integrated: true, detail: 'Loaded at runtime by the JSON protocol engine (protocols/arctis-nova-3x-wireless.spec.json). All writes are experimental (opcodes are external/unverified).' },
  { name: 'gg-analysis/nova3x-protocol.md', integrated: true, detail: 'Used for transport details, safety rails (0xFF00 never opened) and status parsing.' },
  { name: 'gg-analysis/eq-spec.md', integrated: true, detail: '10-band parametric EQ, 6 filter types, RBJ response curve at 48 kHz, separate 2.4 GHz / Bluetooth slots.' },
  { name: 'gg-analysis/eq-presets.json', integrated: true, detail: '10 built-in presets; 391 game presets searchable on demand (protocols/eq/arctis_nova_3x_wireless.json).' },
  { name: 'gg-analysis/FINDINGS.md', integrated: true, detail: 'Architecture reference.' },
  { name: 'gg-analysis/ui-spec.md', integrated: true, detail: 'Backend semantics integrated (live preview vs Save, global extended-range setting with confirm, Default profile rules, inactivity labels). Screens are built by the UI agent.' },
  { name: 'razer-analysis/kraken-v3-pro-protocol.json', integrated: true, detail: 'Serial (USB CDC, MI_04) driver: battery/charging/link, sidetone, auto-off, haptics, lighting, firmware versions. GETs need Experimental; SETs need Experimental + Allow Razer device writes. EQ presets imported for the software-EQ stub.' },
];
