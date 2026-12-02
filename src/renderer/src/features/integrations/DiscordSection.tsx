import { useEffect, useRef, useState } from 'react';
import type { IntegrationsDiscordConfig } from '../../../../shared/app-features';
import { Badge, Section, Switch } from '../../components/ui';
import { Row } from '../../components/SettingControl';
import { validateDiscordButton, validButtons, validateDiscordClientId, validateTemplate, type DiscordButton } from '../../lib/integration-form';
import { t, type MsgKey } from '../../i18n';
import { CommitText } from './fields';

function discordStateKind(state: string): 'ok' | 'warn' | 'neutral' | 'danger' {
  if (state === 'ready') return 'ok';
  if (state === 'connecting') return 'warn';
  if (state === 'closed' || state === 'unavailable' || state === 'unconfigured') return 'danger';
  return 'neutral';
}

function buttonErrorKey(kind: 'label-empty' | 'label-toolong' | 'url-empty' | 'url-protocol' | 'url-toolong'): MsgKey {
  switch (kind) {
    case 'label-empty': return 'int.err.labelEmpty';
    case 'label-toolong': return 'int.err.labelLong';
    case 'url-empty': return 'int.err.urlEmpty';
    case 'url-protocol': return 'int.err.urlProtocol';
    case 'url-toolong': return 'int.err.urlLong';
  }
}

/** Up to two links. Drafts stay local until a row is valid; saving sends only valid rows. */
function ButtonsEditor({ buttons, onChange }: { buttons: DiscordButton[]; onChange: (buttons: DiscordButton[]) => void }) {
  const [draft, setDraft] = useState<DiscordButton[]>(() => buttons.map((b) => ({ ...b })));
  const savedSignature = useRef(JSON.stringify(validButtons(buttons)));
  const dirty = useRef(false);
  const signature = JSON.stringify(validButtons(buttons));

  useEffect(() => {
    if (signature === savedSignature.current || dirty.current) return;
    const next = buttons.map((b) => ({ ...b }));
    savedSignature.current = signature;
    setDraft(next);
    // `signature` is the value that matters; reading `buttons` here is intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const save = (rows: DiscordButton[]) => {
    const valid = validButtons(rows);
    savedSignature.current = JSON.stringify(valid);
    dirty.current = rows.some((row) => {
      const errors = validateDiscordButton(row);
      return !!errors.label || !!errors.url;
    });
    onChange(valid);
  };

  const change = (index: number, patch: Partial<DiscordButton>) => {
    dirty.current = true;
    setDraft((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  return (
    <div className="ui-field ui-map">
      <div className="row-label">
        <span className="field-label">{t('int.discordButtons')}</span>
        <Badge kind="neutral">{t('int.discordButtonsCount', { n: draft.length, max: 2 })}</Badge>
      </div>
      <p className="field-hint">{t('int.discordButtonsDesc')}</p>
      {draft.length === 0 && <p className="muted small">{t('int.discordNoButtons')}</p>}
      {draft.map((row, index) => {
        const errors = validateDiscordButton(row);
        return (
          <div className="ui-map-row" key={index}>
            <div className="ui-field">
              <input
                className={`af-input ${errors.label ? 'invalid' : ''}`}
                value={row.label}
                placeholder={t('int.discordButtonLabel')}
                aria-label={t('int.discordButtonLabel')}
                aria-invalid={!!errors.label}
                maxLength={64}
                onChange={(e) => change(index, { label: e.target.value })}
                onBlur={() => save(draft)}
              />
              {errors.label && <span className="field-hint err">{t(buttonErrorKey(`label-${errors.label}`))}</span>}
            </div>
            <div className="ui-field">
              <input
                className={`af-input mono ${errors.url ? 'invalid' : ''}`}
                value={row.url}
                placeholder="https://…"
                aria-label={t('int.discordButtonUrl')}
                aria-invalid={!!errors.url}
                maxLength={512}
                spellCheck={false}
                onChange={(e) => change(index, { url: e.target.value })}
                onBlur={() => save(draft)}
              />
              {errors.url && <span className="field-hint err">{t(buttonErrorKey(`url-${errors.url}`))}</span>}
            </div>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => { const next = draft.filter((_, i) => i !== index); setDraft(next); save(next); }}
            >
              {t('common.remove')}
            </button>
          </div>
        );
      })}
      <div className="ui-inline">
        <button
          type="button"
          className="btn small"
          disabled={draft.length >= 2}
          onClick={() => { dirty.current = true; setDraft([...draft, { label: '', url: '' }]); }}
        >
          {t('int.discordAddButton')}
        </button>
      </div>
    </div>
  );
}

export function DiscordSection({ discord, status, onChange }: {
  discord: IntegrationsDiscordConfig;
  status: { enabled: boolean; state: string };
  onChange: (patch: Partial<IntegrationsDiscordConfig>) => void;
}) {
  const clientIdError = (raw: string): MsgKey | null => {
    const err = validateDiscordClientId(raw);
    if (err === 'empty') return discord.enabled ? 'int.err.clientIdEmpty' : null;
    return err === 'format' ? 'int.err.clientIdFormat' : null;
  };
  const templateError = (raw: string): MsgKey | null => (validateTemplate(raw) ? 'int.err.toolong' : null);

  return (
    <Section
      icon="link"
      title={t('int.discord')}
      lead={t('int.discordLead')}
      aside={<Badge kind={discordStateKind(status.state)}>{t(`int.state.${status.state}` as 'int.state.off')}</Badge>}
    >
      <Row icon="link" label={t('int.discordEnable')} desc={t('int.discordEnableDesc')}>
        <Switch label={t('int.discordEnable')} checked={discord.enabled} onChange={(enabled) => onChange({ enabled })} />
      </Row>

      {discord.enabled && status.state !== 'ready' && <p className="row-desc">{t('int.discordWaiting')}</p>}

      <div className="ui-grid ui-grid-pad">
        <CommitText
          label={t('int.discordClientId')}
          value={discord.clientId}
          onCommit={(clientId) => onChange({ clientId: clientId.trim() })}
          validate={clientIdError}
          placeholder="123456789012345678"
          hint={t('int.discordClientIdDesc')}
          mono
          maxLength={25}
        />
      </div>
      {discord.enabled && !discord.clientId && <p className="field-hint err" role="alert">{t('int.err.clientIdEmpty')}</p>}

      <div className="ui-grid ui-grid-pad">
        <CommitText
          label={t('int.discordDetails')}
          value={discord.details}
          onCommit={(details) => onChange({ details })}
          placeholder="{profile}"
          hint={t('int.discordDetailsDesc')}
          validate={templateError}
        />
        <CommitText
          label={t('int.discordState')}
          value={discord.state}
          onCommit={(state) => onChange({ state })}
          placeholder="{game}"
          hint={t('int.discordStateDesc')}
          validate={templateError}
        />
      </div>
      <p className="row-desc">{t('int.discordTemplatesHint')}</p>

      <div className="ui-grid ui-grid-pad">
        <CommitText
          label={t('int.discordLargeImage')}
          value={discord.largeImage}
          onCommit={(largeImage) => onChange({ largeImage })}
          placeholder="cover"
          hint={t('int.discordAssetHint')}
          mono
          maxLength={256}
        />
        <CommitText
          label={t('int.discordLargeText')}
          value={discord.largeText}
          onCommit={(largeText) => onChange({ largeText })}
          hint={t('int.discordAssetHint')}
          maxLength={128}
        />
        <CommitText
          label={t('int.discordSmallImage')}
          value={discord.smallImage}
          onCommit={(smallImage) => onChange({ smallImage })}
          placeholder="headset"
          hint={t('int.discordAssetHint')}
          mono
          maxLength={256}
        />
        <CommitText
          label={t('int.discordSmallText')}
          value={discord.smallText}
          onCommit={(smallText) => onChange({ smallText })}
          hint={t('int.discordAssetHint')}
          maxLength={128}
        />
      </div>

      <Row icon="timer" label={t('int.discordElapsed')} desc={t('int.discordElapsedDesc')}>
        <Switch label={t('int.discordElapsed')} checked={discord.showElapsed} onChange={(showElapsed) => onChange({ showElapsed })} />
      </Row>

      <ButtonsEditor buttons={discord.buttons} onChange={(buttons) => onChange({ buttons })} />
    </Section>
  );
}
