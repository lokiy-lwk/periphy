// Maps a model key to the eq-presets.json of the device pack that provides it.
const files = new Map<string, string>();

export function registerPackEq(model: string, file: string): void { files.set(model, file); }
export function packEqFile(model: string): string | undefined { return files.get(model); }
export function clearPackEq(): void { files.clear(); }
