// Sidebar list of every device, whatever its kind. People pick a device here and can sort devices into their own
// folders (drag a device onto a folder, or use its menu). Folders and their contents are remembered on this PC.
import { useEffect, useRef, useState } from 'react';
import type { DeviceSummary } from '../../../shared/types';
import { DeviceArt } from './art/DeviceArt';
import { Icon } from './icons';
import { loadPref, savePref } from '../lib/format';
import { connectionLabel, deviceDisplayName } from '../lib/device-state';
import { t } from '../i18n';

interface Folder { id: string; name: string; collapsed?: boolean }
interface FolderState { folders: Folder[]; assign: Record<string, string> }

const KEY = 'deviceFolders';
const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function loadFolders(): FolderState {
  const s = loadPref<FolderState>(KEY, { folders: [], assign: {} });
  return { folders: Array.isArray(s?.folders) ? s.folders : [], assign: s?.assign && typeof s.assign === 'object' ? s.assign : {} };
}

export function DeviceList({ devices, selectedId, onSelect }: { devices: DeviceSummary[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const [state, setState] = useState<FolderState>(loadFolders);
  const [editing, setEditing] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const update = (next: FolderState) => { setState(next); savePref(KEY, next); };

  const folderOf = (d: DeviceSummary) => {
    const f = state.assign[d.id];
    return f && state.folders.some((x) => x.id === f) ? f : null;
  };
  const sorted = [...devices].sort((a, b) => deviceDisplayName(a).localeCompare(deviceDisplayName(b)));
  const loose = sorted.filter((d) => !folderOf(d));

  const addFolder = () => {
    const f: Folder = { id: newId(), name: t('list.folderDefault') };
    update({ ...state, folders: [...state.folders, f] });
    setEditing(f.id);
  };
  const rename = (id: string, name: string) => {
    const clean = name.trim().slice(0, 40);
    update({ ...state, folders: state.folders.map((f) => (f.id === id ? { ...f, name: clean || f.name } : f)) });
    setEditing(null);
  };
  const toggle = (id: string) => update({ ...state, folders: state.folders.map((f) => (f.id === id ? { ...f, collapsed: !f.collapsed } : f)) });
  const removeFolder = (id: string) => {
    const assign = { ...state.assign };
    for (const [k, v] of Object.entries(assign)) if (v === id) delete assign[k];
    update({ folders: state.folders.filter((f) => f.id !== id), assign });
  };
  const move = (deviceId: string, folderId: string | null) => {
    const assign = { ...state.assign };
    if (folderId) assign[deviceId] = folderId; else delete assign[deviceId];
    update({ ...state, assign });
  };

  const dropProps = (target: string) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('text/periphy-device')) { e.preventDefault(); setDropTarget(target); } },
    onDragLeave: () => setDropTarget((cur) => (cur === target ? null : cur)),
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData('text/periphy-device');
      setDropTarget(null);
      if (id) move(id, target === '' ? null : target);
    }
  });

  const row = (d: DeviceSummary) => (
    <DeviceRow key={d.id} device={d} on={d.id === selectedId} onSelect={() => onSelect(d.id)}
      folders={state.folders} folderId={folderOf(d)} onMove={(f) => move(d.id, f)} />
  );

  return (
    <div className="devlist">
      <div className="devlist-head">
        <h2>{t('nav.devices')} <span className="num devlist-count">{devices.length}</span></h2>
        <button type="button" className="devlist-icon-btn" onClick={addFolder} title={t('list.newFolder')} aria-label={t('list.newFolder')} data-action="new-folder">
          <Icon name="folderPlus" size={17} />
        </button>
      </div>
      <div className="devlist-body">
        {state.folders.map((f) => {
          const inside = sorted.filter((d) => folderOf(d) === f.id);
          return (
            <section key={f.id} className={`devfolder ${dropTarget === f.id ? 'drop' : ''}`} aria-labelledby={`folder-${f.id}`} {...dropProps(f.id)}>
              <div className="devfolder-head">
                <button type="button" className="devfolder-toggle" onClick={() => toggle(f.id)} aria-expanded={!f.collapsed}
                  aria-label={t(f.collapsed ? 'list.expandFolder' : 'list.collapseFolder', { name: f.name })}>
                  <Icon name="chevronRight" size={14} className={f.collapsed ? '' : 'open'} />
                  <Icon name="folder" size={15} />
                </button>
                {editing === f.id
                  ? <input className="devfolder-input" autoFocus defaultValue={f.name} aria-label={t('list.folderName')} maxLength={40}
                      onBlur={(e) => rename(f.id, e.currentTarget.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') rename(f.id, e.currentTarget.value); if (e.key === 'Escape') setEditing(null); }} />
                  : <span className="devfolder-name" id={`folder-${f.id}`} onDoubleClick={() => setEditing(f.id)} title={t('list.renameHint')}>{f.name}</span>}
                <span className="num devfolder-count">{inside.length}</span>
                <button type="button" className="devlist-icon-btn small" onClick={() => setEditing(f.id)} aria-label={t('list.rename')} title={t('list.rename')}><Icon name="pencil" size={13} /></button>
                <button type="button" className="devlist-icon-btn small" onClick={() => removeFolder(f.id)} aria-label={t('list.deleteFolder')} title={t('list.deleteFolder')}><Icon name="trash" size={13} /></button>
              </div>
              {!f.collapsed && (inside.length ? inside.map(row) : <p className="devfolder-empty">{t('list.dropHere')}</p>)}
            </section>
          );
        })}
        <div className={`devloose ${dropTarget === '' ? 'drop' : ''}`} {...dropProps('')}>
          {loose.map(row)}
          {!devices.length && <p className="devfolder-empty">{t('list.empty')}</p>}
        </div>
      </div>
    </div>
  );
}

function DeviceRow({ device: d, on, onSelect, folders, folderId, onMove }: {
  device: DeviceSummary; on: boolean; onSelect: () => void; folders: Folder[]; folderId: string | null; onMove: (folderId: string | null) => void;
}) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', away);
    return () => { document.removeEventListener('mousedown', away); };
  }, [menu]);
  const closeMenu = () => { setMenu(false); moreRef.current?.focus(); };
  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
    if (e.key === 'Tab') { setMenu(false); moreRef.current?.focus(); return; }
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  };
  const choose = (folder: string | null) => { onMove(folder); closeMenu(); };
  const s = d.status;
  return (
    <div className={`devrow ${on ? 'on' : ''}`} ref={box} draggable
      onDragStart={(e) => { e.dataTransfer.setData('text/periphy-device', d.id); e.dataTransfer.effectAllowed = 'move'; }}>
      <button type="button" className="devrow-main" data-testid="device-item" data-category={d.category} aria-current={on ? 'page' : undefined} onClick={onSelect}>
        <DeviceArt kind={d.imageKey} variant="thumb" dim={!s.connected} />
        <span className="devrow-text">
          <span className="devrow-name">{deviceDisplayName(d)}</span>
          <span className="devrow-meta">
            <span className={`dot ${s.connected ? 'on' : 'off'}`} aria-hidden="true" />
            {d.mock ? t('dev.simulated') : s.connected ? connectionLabel(d) : t('bar.offline')}
            {s.connected && s.battery !== null && <span className="num"> · {s.battery}%</span>}
          </span>
        </span>
      </button>
      <button ref={moreRef} type="button" className="devlist-icon-btn small devrow-more" aria-haspopup="menu" aria-expanded={menu} aria-label={t('list.options')} onClick={() => setMenu(!menu)}>
        <Icon name="dots" size={15} />
      </button>
      {menu && (
        <div className="devrow-menu" role="menu" ref={menuRef} aria-label={t('list.moveTo')} onKeyDown={onMenuKey}>
          <div className="devrow-menu-title" aria-hidden="true">{t('list.moveTo')}</div>
          {folders.map((f) => (
            <button key={f.id} type="button" role="menuitemradio" tabIndex={-1} aria-checked={folderId === f.id} className={folderId === f.id ? 'on' : ''}
              onClick={() => choose(f.id)}><Icon name="folder" size={14} /> {f.name}</button>
          ))}
          <button type="button" role="menuitemradio" tabIndex={-1} aria-checked={folderId === null} className={folderId === null ? 'on' : ''}
            onClick={() => choose(null)}>{t('list.noFolder')}</button>
          {!folders.length && <p className="devrow-menu-hint">{t('list.noFoldersHint')}</p>}
        </div>
      )}
    </div>
  );
}
