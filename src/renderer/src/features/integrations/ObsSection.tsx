import { useEffect, useId, useRef, useState } from 'react';
import type { IntegrationsObsConfig } from '../../../../shared/app-features';
import { Badge, Callout, Section, Switch } from '../../components/ui';
import { Row } from '../../components/SettingControl';
import { formatSceneMap, parseSceneMap, type SceneMap, type SceneMapLineError } from '../../lib/integration-form';
import { t } from '../../i18n';
import { CommitText, PasswordField } from './fields';

const OBS_ENDPOINT = 'ws://127.0.0.1:4455';

function mapErrorKey(reason: SceneMapLineError['reason']): 'int.err.mapSeparator' | 'int.err.mapKey' | 'int.err.mapScene' | 'int.err.mapReserved' {
  if (reason === 'missingSeparator') return 'int.err.mapSeparator';
  if (reason === 'emptyKey') return 'int.err.mapKey';
  if (reason === 'reservedKey') return 'int.err.mapReserved';
  return 'int.err.mapScene';
}

/** One "process.exe = Scene" line per mapping; blank lines and # comments are ignored. */
function SceneMapEditor({ label, value, onChange, hint, placeholder }: {
  label: string;
  value: SceneMap;
  onChange: (value: SceneMap) => void;
  hint: string;
  placeholder: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => formatSceneMap(value));
  const [errors, setErrors] = useState<SceneMapLineError[]>([]);
  const dirty = useRef(false);

  // Do not wipe a half-edited map when another integration field is saved.
  useEffect(() => { if (!dirty.current) setDraft(formatSceneMap(value)); }, [value]);

  const commit = () => {
    const parsed = parseSceneMap(draft);
    setErrors(parsed.errors);
    if (parsed.errors.length) return;
    dirty.current = false;
    if (formatSceneMap(parsed.map) !== formatSceneMap(value)) onChange(parsed.map);
  };

  return (
    <div className="ui-field ui-map">
      <label className="field-label" htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className={`af-input ui-textarea mono ${errors.length ? 'invalid' : ''}`}
        value={draft}
        rows={4}
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={errors.length > 0}
        onChange={(e) => { dirty.current = true; setDraft(e.target.value); if (errors.length) setErrors([]); }}
        onBlur={commit}
      />
      <span className="field-hint">{hint}</span>
      {errors.map((e) => (
        <span key={`${e.line}-${e.reason}`} className="field-hint err">
          {t('int.err.mapLine', { line: e.line, reason: t(mapErrorKey(e.reason)) })}
        </span>
      ))}
    </div>
  );
}

/** Mute source needs both halves; keep the draft while one side is still empty. */
function MuteSourceFields({ value, onChange }: {
  value: { scene: string; source: string } | null;
  onChange: (value: { scene: string; source: string } | null) => void;
}) {
  const sceneId = useId();
  const sourceId = useId();
  const [scene, setScene] = useState(value?.scene ?? '');
  const [source, setSource] = useState(value?.source ?? '');
  const dirty = useRef(false);

  useEffect(() => {
    if (dirty.current) return;
    setScene(value?.scene ?? '');
    setSource(value?.source ?? '');
  }, [value]);

  const commit = (nextScene: string, nextSource: string) => {
    const s = nextScene.trim();
    const n = nextSource.trim();
    if (!s && !n) {
      dirty.current = false;
      if (value) onChange(null);
      return;
    }
    if (s && n) {
      dirty.current = false;
      onChange({ scene: s, source: n });
    }
  };
  const partial = (scene.trim() !== '') !== (source.trim() !== '');

  return (
    <div className="ui-field ui-map">
      <div className="ui-grid">
        <div className="ui-field">
          <label className="field-label" htmlFor={sceneId}>{t('int.obsMuteScene')}</label>
          <input id={sceneId} className="af-input" value={scene} placeholder={t('int.obsMuteScenePlaceholder')}
            onChange={(e) => { dirty.current = true; setScene(e.target.value); }} onBlur={() => commit(scene, source)} />
        </div>
        <div className="ui-field">
          <label className="field-label" htmlFor={sourceId}>{t('int.obsMuteSourceName')}</label>
          <input id={sourceId} className="af-input" value={source} placeholder={t('int.obsMuteSourcePlaceholder')}
            onChange={(e) => { dirty.current = true; setSource(e.target.value); }} onBlur={() => commit(scene, source)} />
        </div>
      </div>
      <span className={`field-hint ${partial ? 'err' : ''}`}>{partial ? t('int.obsMutePartial') : t('int.obsMuteDesc')}</span>
    </div>
  );
}

function obsStateKind(state: string): 'ok' | 'warn' | 'neutral' | 'danger' {
  if (state === 'ready') return 'ok';
  if (state === 'connecting' || state === 'identifying') return 'warn';
  if (state === 'closed' || state === 'unavailable') return 'danger';
  return 'neutral';
}

export function ObsSection({ obs, status, onChange }: {
  obs: IntegrationsObsConfig;
  status: { enabled: boolean; state: string };
  onChange: (patch: Partial<IntegrationsObsConfig>) => void;
}) {
  return (
    <Section
      icon="gamepad"
      title={t('int.obs')}
      lead={t('int.obsLead')}
      aside={<Badge kind={obsStateKind(status.state)}>{t(`int.state.${status.state}` as 'int.state.off')}</Badge>}
    >
      <Row icon="plug" label={t('int.obsEnable')} desc={t('int.obsEnableDesc')}>
        <Switch label={t('int.obsEnable')} checked={obs.enabled} onChange={(enabled) => onChange({ enabled })} />
      </Row>

      <div className="ui-grid ui-grid-pad">
        <div className="ui-field">
          <span className="field-label">{t('int.obsUrl')}</span>
          <input className="af-input mono" value={OBS_ENDPOINT} readOnly disabled aria-readonly="true" />
          <span className="field-hint">{t('int.obsUrlDesc')}</span>
        </div>
        <PasswordField
          label={t('int.obsPassword')}
          value={obs.password}
          onCommit={(password) => onChange({ password })}
          placeholder={t('int.obsPasswordPlaceholder')}
          hint={t('int.obsPasswordDesc')}
        />
      </div>

      {obs.enabled && status.state !== 'ready' && (
        <Callout tone="warn">{t('int.obsWaiting')}</Callout>
      )}

      <SceneMapEditor
        label={t('int.obsSceneByGame')}
        hint={t('int.obsSceneByGameDesc')}
        placeholder={t('int.obsSceneByGamePlaceholder')}
        value={obs.sceneByGame}
        onChange={(sceneByGame) => onChange({ sceneByGame })}
      />
      <SceneMapEditor
        label={t('int.obsSceneByProfile')}
        hint={t('int.obsSceneByProfileDesc')}
        placeholder={t('int.obsSceneByProfilePlaceholder')}
        value={obs.sceneByProfile}
        onChange={(sceneByProfile) => onChange({ sceneByProfile })}
      />

      <div className="ui-grid ui-grid-pad">
        <CommitText
          label={t('int.obsIdleScene')}
          value={obs.idleScene ?? ''}
          onCommit={(v) => onChange({ idleScene: v.trim() || null })}
          placeholder={t('int.obsIdlePlaceholder')}
          hint={t('int.obsIdleDesc')}
          maxLength={200}
        />
        <div />
      </div>

      <MuteSourceFields value={obs.muteSource} onChange={(muteSource) => onChange({ muteSource })} />
    </Section>
  );
}
