import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PackageFile, TargetRoute } from '@skillink/shared';
import {
  packageOptions,
  versionChoices,
  type PackageOption,
} from '../library.js';
import { Modal } from '../Modal.js';
import { useI18n } from '../i18n.js';
import {
  buildRouteDraft,
  routeDraftIssue,
  routeDraftKey,
  selectRoutePackage,
  setRouteRequested,
  syncRouteDraft,
  toRouteAddInput,
  type RouteAddFormInput,
  type RouteDraft,
  type RouteDraftSyncState,
} from './route-draft.js';

export interface AssignPackageDialogProps {
  open: boolean;
  busy?: boolean;
  target: TargetRoute | null;
  packages: PackageFile;
  onClose: () => void;
  onAssign?: (
    input: RouteAddFormInput,
  ) => Promise<boolean | void> | boolean | void;
}

function previewCount(
  option: PackageOption | undefined,
  requested: string,
): number | null {
  if (!option) {
    return null;
  }

  const version = option.versions.includes(requested)
    ? requested
    : option.tags[requested];
  if (version === undefined) {
    return null;
  }

  return option.skillCount[version] ?? null;
}

/**
 * Assigns one package version (or tag) to a target. Replaces the former
 * free-text form with two selectors and a direct-skill preview.
 */
export function AssignPackageDialog({
  open,
  busy = false,
  target,
  packages,
  onClose,
  onAssign,
}: AssignPackageDialogProps) {
  const { t } = useI18n();
  const options = packageOptions(packages);
  const targetId = target?.id ?? null;
  const assigned = target ? Object.keys(target.packages) : [];
  const draftKey = routeDraftKey(open, targetId);
  const [draft, setDraft] = useState<RouteDraft>(() =>
    buildRouteDraft(target, packages),
  );

  // Background refreshes hand the dialog a brand-new `packages` object on every
  // snapshot. Reading target/packages through refs keeps them out of the reset
  // dependency list, so an in-flight selection survives a refresh while opening
  // the dialog or switching targets still restarts it (ARCHITECTURE §7.2).
  const appliedKeyRef = useRef<string | null>(draftKey);
  const draftRef = useRef<RouteDraft>(draft);
  draftRef.current = draft;
  const targetRef = useRef(target);
  targetRef.current = target;
  const packagesRef = useRef(packages);
  packagesRef.current = packages;

  useEffect(() => {
    const previous: RouteDraftSyncState = {
      key: appliedKeyRef.current,
      draft: draftRef.current,
    };
    const next = syncRouteDraft(previous, {
      open,
      targetId,
      target: targetRef.current,
      packages: packagesRef.current,
    });
    appliedKeyRef.current = next.key;
    if (next.reset) {
      setDraft(next.draft);
    }
  }, [open, targetId]);

  const selected = options.find((option) => option.name === draft.name);
  const choices = selected ? versionChoices(selected, true) : [];
  // A stored request can be a range (`^1.0.0`) or a tag that no longer
  // resolves. Keep it selectable so the field shows the current value instead
  // of silently snapping to the first option.
  const choiceList =
    selected && draft.requested !== '' &&
    !choices.some((choice) => choice.value === draft.requested)
      ? [
          { value: draft.requested, label: draft.requested, kind: 'version' as const },
          ...choices,
        ]
      : choices;
  const issue = routeDraftIssue(draft);
  // A refresh can drop the package the user had selected; without this guard
  // the stale name would be submitted and rejected by the CLI.
  const staleSelection = draft.name !== '' && selected === undefined;
  const count = previewCount(selected, draft.requested);
  const canAssign =
    options.length > 0 && issue === null && !staleSelection && !busy;

  function requestedOf(name: string): string | undefined {
    const requested = target?.packages[name]?.requested;
    return requested === undefined || requested === '' ? undefined : requested;
  }

  function choosePackage(name: string): void {
    const option = options.find((candidate) => candidate.name === name);
    if (option) {
      // Already-assigned packages stay selectable: picking one carries its
      // current requested version over so the version field can be changed.
      setDraft((current) =>
        selectRoutePackage(current, option, requestedOf(option.name)),
      );
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const input = toRouteAddInput(draft);
    if (!canAssign || !input) {
      return;
    }

    const result = await onAssign?.(input);
    if (result !== false) {
      onClose();
    }
  }

  return (
    <Modal
      open={open}
      title={t('targets.assign.heading')}
      eyebrow={t('targets.assign.eyebrow')}
      closeLabel={t('common.close')}
      onClose={onClose}
      footer={
        <>
          <button
            className="secondary"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button
            className="primary"
            type="submit"
            form="assign-package-form"
            disabled={!canAssign}
          >
            {t('targets.form.assign')}
          </button>
        </>
      }
    >
      {target ? (
        <p className="assign-target">
          <span>{t('targets.assign.target')}</span>
          <strong>{target.label ?? target.id}</strong>
          <code>{target.path}</code>
        </p>
      ) : null}

      {options.length === 0 ? (
        <p className="empty">{t('targets.assign.empty')}</p>
      ) : (
        <form
          className="form-grid"
          id="assign-package-form"
          onSubmit={(event) => void submit(event)}
        >
          <div className="field">
            <span>{t('targets.form.package')}</span>
            <ul className="picker-list">
              {options.map((option) => {
                const already = assigned.includes(option.name);
                const active = draft.name === option.name;
                const currentRequested = requestedOf(option.name);
                return (
                  <li key={option.name}>
                    <button
                      className="picker-option"
                      type="button"
                      aria-pressed={active}
                      data-autofocus={active ? 'true' : undefined}
                      disabled={busy}
                      onClick={() => choosePackage(option.name)}
                    >
                      <span className="picker-option-name">{option.name}</span>
                      {Object.entries(option.tags)
                        .sort(([left], [right]) => left.localeCompare(right))
                        .map(([tag, version]) => (
                          <span className="choice-tag" key={tag}>
                            {tag}
                            <em>{version}</em>
                          </span>
                        ))}
                      {already ? (
                        <em className="picker-option-note">
                          {t('targets.assign.alreadyAssigned')}
                          {currentRequested === undefined
                            ? null
                            : ` · ${currentRequested}`}
                        </em>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <label className="field">
            <span>{t('targets.form.versionOrTag')}</span>
            <select
              value={draft.requested}
              onChange={(event) =>
                setDraft((current) =>
                  setRouteRequested(current, event.target.value),
                )
              }
              disabled={busy || choiceList.length === 0}
            >
              {choiceList.map((choice) => (
                <option value={choice.value} key={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>

          {staleSelection ? (
            <p className="hint field-wide">
              {t(
                'targets.assign.staleSelection',
                {},
                'The selected package is no longer in the library. Pick another package to set a requested version.',
              )}
            </p>
          ) : null}

          <p className="assign-preview field-wide">
            {count === null
              ? t('targets.assign.noSkills')
              : t('targets.assign.directSkills', { count })}
            <span>
              {t('targets.assign.assignedCount', { count: assigned.length })}
            </span>
          </p>
        </form>
      )}
    </Modal>
  );
}
