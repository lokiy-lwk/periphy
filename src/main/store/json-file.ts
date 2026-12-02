// Small JSON file persistence with atomic writes and debounced saving.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class JsonFile<T> {
  private timer: NodeJS.Timeout | null = null;
  data: T;

  constructor(private path: string, defaults: () => T, migrate?: (raw: unknown) => T) {
    this.data = defaults();
    if (existsSync(path)) {
      try {
        const raw = JSON.parse(readFileSync(path, 'utf8'));
        this.data = migrate ? migrate(raw) : { ...defaults(), ...raw };
      } catch {
        // keep a copy of the unreadable file and start from defaults
        try { copyFileSync(path, `${path}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      }
    }
  }

  save(delayMs = 300): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delayMs);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.path);
  }
}
