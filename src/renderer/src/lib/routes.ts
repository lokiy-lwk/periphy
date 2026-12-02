// Shared route types for the renderer shell. Diagnostics and the protocol editor are developer
// pages reached from Settings; everything else is a first-class navigation destination.
export type ToolPage = 'library' | 'profilesplus' | 'lighting' | 'batteries' | 'integrations' | 'diagnostics' | 'protocol';
export type NavPage = 'profiles' | 'settings' | 'add' | ToolPage;
export type Route = { page: 'device'; id: string | null } | { page: NavPage };
