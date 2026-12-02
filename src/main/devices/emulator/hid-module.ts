// Route the app's lazy `require('node-hid')` to an emulated device.
//
// `hidModule()` (src/main/devices/hid.ts) resolves node-hid on first use and caches it, so install
// this before any driver calls connect(). Tests and the CLI only; production never imports this file.
import Module from 'node:module';
import { emulatedHidModule } from './device';
import type { EmulatedDevice } from './device';

interface NodeLoader {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
}

const loader = Module as unknown as NodeLoader;

/**
 * Patch `Module._load` so `require('node-hid')` returns the emulated module.
 * Returns a restore function; call it in an `after`/`finally` hook.
 */
export function installEmulatedHidModule(device: EmulatedDevice): () => void {
  const previous = loader._load;
  const fake = emulatedHidModule(device);
  const patched = function (this: unknown, request: string, parent: unknown, isMain: boolean): unknown {
    return request === 'node-hid' ? fake : previous.call(this, request, parent, isMain);
  };
  loader._load = patched;
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    // Only undo our own patch; leave a later patch (another emulator) in place.
    if (loader._load === patched) loader._load = previous;
  };
}
