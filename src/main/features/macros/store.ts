import { join } from 'node:path';
import type { Macro } from '../../../shared/app-features';
import { JsonFile } from '../../store/json-file';
import { Emitter } from '../../devices/driver';
import { sanitizeMacro } from './model';

interface MacroFile { version: 1; macros: Macro[] }

export class MacroStore {
  private file: JsonFile<MacroFile>;
  readonly changes = new Emitter<Macro[]>();

  constructor(dir: string) {
    this.file = new JsonFile<MacroFile>(join(dir, 'macros.json'), () => ({ version: 1, macros: [] }), (raw) => {
      const list = (raw as Partial<MacroFile>)?.macros;
      return { version: 1, macros: Array.isArray(list) ? list.map((m) => sanitizeMacro(m, Number((m as Macro)?.updatedAt) || Date.now())) : [] };
    });
  }

  list(): Macro[] { return structuredClone(this.file.data.macros); }
  get(id: string): Macro | undefined { return structuredClone(this.file.data.macros.find((m) => m.id === id)); }

  save(raw: unknown): Macro {
    const m = sanitizeMacro(raw);
    const i = this.file.data.macros.findIndex((x) => x.id === m.id);
    if (i >= 0) { m.createdAt = this.file.data.macros[i].createdAt; this.file.data.macros[i] = m; } else this.file.data.macros.push(m);
    this.commit();
    return structuredClone(m);
  }

  delete(id: string): boolean {
    const n = this.file.data.macros.length;
    this.file.data.macros = this.file.data.macros.filter((m) => m.id !== id);
    const removed = this.file.data.macros.length !== n;
    if (removed) this.commit();
    return removed;
  }

  private commit(): void { this.file.save(); this.changes.emit(this.list()); }
  flush(): void { this.file.flush(); }
}
