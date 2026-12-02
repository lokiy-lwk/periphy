import { useEffect, useState } from 'react';
import type {
  AmbientAudioSource, AmbientConfig, AmbientStatus, AppFeaturesConfig
} from '../../../../shared/app-features';
import { AUDIO_GRADIENTS, type AudioGradient } from '../../../../shared/audio-reactive';
import { api } from '../../api';
import { Badge, Callout, Section, Select, Slider, Switch } from '../../components/ui';
import { Row } from '../../components/SettingControl';
import { useDialogs } from '../../components/Dialogs';
import { fmtTime, t } from '../../i18n';
import { audioCaptureOptions, audioSession, useAudioSession } from './audio-session';
import { AudioCaptureError, type AudioCaptureErrorCode } from './audioCapture';

const SOURCES: AmbientAudioSource[] = ['system', 'mic'];

/** User-facing text for a capture error; `detail` (the raw error message) is appended to the generic case. */
function errorText(code: AudioCaptureErrorCode, detail: string | null | undefined, source: AmbientAudioSource): string {
  switch (code) {
    case 'denied': return t('aud.err.denied');
    case 'unsupported': return t('aud.err.unsupported');
    case 'no-audio': return source === 'system' ? t('aud.err.noLoopback') : t('aud.err.noAudio');
    case 'no-device': return t('aud.err.noDevice');
    default: return detail ? `${t('aud.err.failed')} (${detail})` : t('aud.err.failed');
  }
}

export function AudioReactiveSettingsSection({ config, set }: {
  config: AppFeaturesConfig;
  set: (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig>;
}) {
  const dialogs = useDialogs();
  const ambient = config.ambient;
  const audio = ambient.audio;
  const session = useAudioSession();
  const [status, setStatus] = useState<AmbientStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => api.invoke('ambient:state')
      .then((s) => { if (alive) setStatus(s); })
      .catch(() => undefined);
    void load();
    const timer = setInterval(load, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const save = async (patch: Partial<AmbientConfig['audio']>) => {
    try {
      await set({ ambient: { ...ambient, audio: { ...audio, ...patch } } });
    } catch (e) {
      dialogs.toast('err', (e as Error).message);
    }
  };

  // Capture starts from the click itself (the permission gesture). Main's handler persists
  // `audio.enabled` and broadcasts it, so no separate config write is needed here. If the IPC
  // hand-off fails, tear both sides down rather than leave an orphan stream or tap.
  const beginCapture = async () => {
    await audioSession.start(audioCaptureOptions(ambient));
    try {
      await api.invoke('ambient:audioStart');
    } catch (e) {
      audioSession.stop();
      await api.invoke('ambient:audioStop').catch(() => undefined);
      throw e;
    }
  };

  const report = (e: unknown) => {
    const code = e instanceof AudioCaptureError ? e.code : 'failed';
    dialogs.toast('err', errorText(code, e instanceof Error ? e.message : null, audio.source));
  };

  const enable = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        await beginCapture();
      } else {
        audioSession.stop();
        await api.invoke('ambient:audioStop');
      }
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  };

  const retry = async () => {
    setBusy(true);
    try {
      await beginCapture();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  };

  const running = status?.mode === 'audio';
  const capturing = session.active;
  const badge = capturing && running
    ? <Badge kind="ok">{t('aud.capturing')}</Badge>
    : audio.enabled
      ? <Badge kind="warn">{t('aud.stopped')}</Badge>
      : <Badge kind="neutral">{t('common.off')}</Badge>;

  return (
    <Section icon="mic" title={t('aud.title')} lead={t('aud.lead')} aside={badge}>
      <Row icon="waves" label={t('aud.enable')} desc={t('aud.enableDesc')}>
        <Switch label={t('aud.enable')} checked={audio.enabled} disabled={busy} onChange={(on) => void enable(on)} />
      </Row>

      <div className="ui-grid ui-grid-pad">
        <div className="ui-field">
          <span className="field-label">{t('aud.source')}</span>
          <Select
            label={t('aud.source')}
            hideLabel
            value={audio.source}
            options={SOURCES.map((source) => ({ value: source, label: t(`aud.source.${source}` as 'aud.source.system') }))}
            onChange={(source) => void save({ source })}
          />
          <span className="field-hint">{t('aud.sourceDesc')}</span>
        </div>
        <div className="ui-field">
          <span className="field-label">{t('aud.gradient')}</span>
          <Select
            label={t('aud.gradient')}
            hideLabel
            value={audio.gradient}
            options={AUDIO_GRADIENTS.map((gradient) => ({ value: gradient, label: t(`aud.gradient.${gradient}` as 'aud.gradient.spectrum') }))}
            onChange={(gradient) => void save({ gradient: gradient as AudioGradient })}
          />
          <span className="field-hint">{t('aud.gradientDesc')}</span>
        </div>
      </div>

      <div className="row row-fader">
        <Slider label={t('aud.bands')} value={audio.bands} min={2} max={64} step={1}
          onCommit={(bands) => void save({ bands })} />
        <p className="row-desc">{t('aud.bandsDesc')}</p>
      </div>
      <div className="row row-fader">
        <Slider label={t('aud.sensitivity')} unit="%" value={audio.sensitivity} min={10} max={300} step={10}
          onCommit={(sensitivity) => void save({ sensitivity })} />
        <p className="row-desc">{t('aud.sensitivityDesc')}</p>
      </div>
      <div className="row row-fader">
        <Slider label={t('aud.smoothing')} unit="%" value={audio.smoothing} min={0} max={95} step={5}
          onCommit={(smoothing) => void save({ smoothing })} />
        <p className="row-desc">{t('aud.smoothingDesc')}</p>
      </div>
      <p className="row-desc">{t('aud.rateDesc')}</p>

      <div className="ui-actions">
        <button type="button" className="btn" disabled={busy || !audio.enabled || capturing} onClick={() => void retry()}>{t('aud.start')}</button>
        <button type="button" className="btn" disabled={busy || !audio.enabled} onClick={() => void enable(false)}>{t('aud.stop')}</button>
      </div>

      <dl className="facts ui-facts">
        <div><dt>{t('aud.status')}</dt><dd>{capturing ? t('aud.capturing') : audio.enabled ? t('aud.stopped') : t('common.off')}</dd></div>
        <div><dt>{t('amb.mode')}</dt><dd>{status?.mode === 'audio' ? t('aud.mode') : status?.mode === 'screen' ? t('amb.screenMode') : t('common.off')}</dd></div>
        <div><dt>{t('aud.devices')}</dt><dd className="num">{status?.devices ?? 0}</dd></div>
        <div><dt>{t('aud.frames')}</dt><dd className="num">{session.frames}</dd></div>
        <div><dt>{t('amb.lastFrame')}</dt><dd className="num">{session.lastAt ? fmtTime(session.lastAt) : t('amb.never')}</dd></div>
      </dl>

      {audio.source === 'system' && <Callout tone="info" icon="info">{t('aud.linux')}</Callout>}
      {session.error && <Callout tone="danger">{errorText(session.error, session.message, audio.source)}</Callout>}
      {!session.error && audio.enabled && !capturing && <Callout tone="warn">{t('aud.notCapturing')}</Callout>}
      {!session.error && capturing && !running && <Callout tone="warn">{t('aud.notApplying')}</Callout>}
      {status?.error && <Callout tone="danger">{status.error}</Callout>}
    </Section>
  );
}
