// Regenerate resources/linux/70-periphy.rules from the USB vendor ids of every device pack.
// `uaccess` gives the logged-in desktop user access to those hidraw nodes (no world-writable mode).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ids = new Set();
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name === 'device.json') {
      try { for (const u of JSON.parse(readFileSync(p, 'utf8')).usb ?? []) ids.add(String(u.vendorId).toLowerCase().replace(/^0x/, '').padStart(4, '0')); } catch { /* skip */ }
    }
  }
};
walk('devices');
let out = '# Periphy: let the logged-in user open gaming peripherals (hidraw) without root.\n# Generated from devices/*/device.json by scripts/udev-rules.mjs. Install: copy to /etc/udev/rules.d/ then\n#   sudo udevadm control --reload-rules && sudo udevadm trigger\n';
for (const id of [...ids].sort()) out += `KERNEL=="hidraw*", ATTRS{idVendor}=="${id}", TAG+="uaccess"\n`;
const check = process.argv.includes('--check');
const file = 'resources/linux/70-periphy.rules';
if (check) { if (readFileSync(file, 'utf8') !== out) { console.error(`${file} is out of date: run npm run udev-rules`); process.exit(1); } }
else writeFileSync(file, out);
console.log(`${ids.size} vendor ids`);
