// A page with unsaved edits registers a check here; navigation asks it first.
type Guard = () => boolean;
let guard: Guard | null = null;

export function setNavGuard(g: Guard | null): void { guard = g; }
export function hasUnsavedChanges(): boolean { return guard ? guard() : false; }
