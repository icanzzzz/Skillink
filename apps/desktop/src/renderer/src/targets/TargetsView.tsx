import { useState } from 'react';
import {
  createEmptyPackageFile,
  type ApplyOperation,
  type ApplyReport,
  type PackageFile,
  type StatusEntry,
  type TargetMode,
  type TargetRoute,
  type TargetSkillSummary,
  type Translator,
} from '@skillink/shared';
import { useConfirm } from '../Feedback.js';
import { useI18n } from '../i18n.js';
import { Modal } from '../Modal.js';
import {
  AddTargetDialog,
  type AddTargetFormInput,
  type AddTargetSubmit,
} from './AddTargetDialog.js';
import { AssignPackageDialog } from './AssignPackageDialog.js';
import { TargetCard } from './TargetCard.js';
import type {
  RouteAddFormInput,
  RouteEnableFormInput,
  RouteRemoveFormInput,
  TargetEnableFormInput,
  TargetModeFormInput,
  TargetRemoveFormInput,
} from './route-draft.js';

export type { AddTargetFormInput, AddTargetSubmit };
export type {
  RouteAddFormInput,
  RouteEnableFormInput,
  RouteRemoveFormInput,
  TargetEnableFormInput,
  TargetModeFormInput,
  TargetRemoveFormInput,
} from './route-draft.js';

export interface TargetsViewProps {
  targets: TargetRoute[];
  statusEntries?: StatusEntry[];
  targetSkills?: TargetSkillSummary[];
  applyReport?: ApplyReport | null;
  busy?: boolean;
  packages?: PackageFile;
  onBrowse?: () => Promise<string | null> | string | null;
  onAddTarget?: AddTargetSubmit;
  onRemoveTarget?: (input: TargetRemoveFormInput) => void;
  onTargetEnable?: (input: TargetEnableFormInput) => void;
  onTargetMode?: (input: TargetModeFormInput) => void;
  onRouteAdd?: (
    input: RouteAddFormInput,
  ) => Promise<boolean> | boolean | void;
  onRemoveRoute?: (input: RouteRemoveFormInput) => void;
  onRouteEnable?: (input: RouteEnableFormInput) => void;
  onApply?: () => void;
  onPreview?: () => void;
}

function operationKindLabel(kind: string, t: Translator['t']): string {
  return t(`apply.kind.${kind.replace(/-/g, '_')}`, {}, kind);
}

/**
 * `destructive` comes from the apply plan: the existing entry is real content
 * (a directory or a file) that gets replaced and cannot be restored. `skip` and
 * `create-*` operations never remove anything, so they never show the flag.
 */
export function applyOperationDestructive(operation: ApplyOperation): boolean {
  if (operation.destructive !== true) {
    return false;
  }
  return operation.kind !== 'skip' && !operation.kind.startsWith('create-');
}

export function applyPreviousKindLabel(
  operation: ApplyOperation,
  t: Translator['t'],
): string | null {
  if (operation.previousKind === undefined) {
    return null;
  }
  return t(
    'targets.apply.previousKind',
    { kind: operation.previousKind },
    `previous: ${operation.previousKind}`,
  );
}

/**
 * Builds the route-remove payload. `force` is only added when the user asked
 * for it — it scans `skillink route remove --force`, which skips validating
 * the remaining route graph, so it must never be the default.
 */
export function routeRemoveInput(
  targetId: string,
  name: string,
  force: boolean,
): RouteRemoveFormInput {
  return force ? { targetId, name, force: true } : { targetId, name };
}

export interface RemoveRouteDialogProps {
  open: boolean;
  busy?: boolean;
  targetLabel: string;
  name: string;
  onClose: () => void;
  onConfirm: (force: boolean) => void;
}

/**
 * Removal dialog with an opt-in force switch. Unchecked (the default) keeps
 * remaining-graph validation; checking it asks for a second confirmation in
 * `TargetsView` before anything is dispatched.
 */
export function RemoveRouteDialog({
  open,
  busy = false,
  targetLabel,
  name,
  onClose,
  onConfirm,
}: RemoveRouteDialogProps) {
  const { t } = useI18n();
  const [force, setForce] = useState(false);

  return (
    <Modal
      open={open}
      title={t('targets.actions.removeRoute')}
      eyebrow={t('targets.routes.eyebrow')}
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
            className={force ? 'danger' : 'primary'}
            type="button"
            onClick={() => onConfirm(force)}
            disabled={busy}
          >
            {force
              ? t('targets.actions.forceRemoveRoute', {}, 'Force remove')
              : t('targets.actions.removeRoute')}
          </button>
        </>
      }
    >
      <p className="hint">
        {t('targets.confirm.removeRoute', { name, target: targetLabel })}
      </p>
      <label className="route-force-option">
        <input
          type="checkbox"
          checked={force}
          disabled={busy}
          onChange={(event) => setForce(event.target.checked)}
        />
        <span>
          {t(
            'targets.confirm.forceRouteLabel',
            {},
            'Force removal (skip the remaining route graph check)',
          )}
        </span>
      </label>
      <p className="hint route-force-hint">
        {t(
          'targets.confirm.forceRouteHint',
          {},
          'Only needed when the remaining routes no longer parse. Removing without validation skips that check and can leave a dangling entry behind.',
        )}
      </p>
    </Modal>
  );
}

const EMPTY_PACKAGES = createEmptyPackageFile();

export function invokeTargetsAction(action?: () => void): void {
  action?.();
}

export function TargetsView({
  targets,
  statusEntries = [],
  targetSkills = [],
  applyReport = null,
  busy = false,
  packages = EMPTY_PACKAGES,
  onBrowse,
  onAddTarget,
  onRemoveTarget,
  onTargetEnable,
  onTargetMode,
  onRouteAdd,
  onRemoveRoute,
  onRouteEnable,
  onApply,
  onPreview,
}: TargetsViewProps) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [addTargetOpen, setAddTargetOpen] = useState(false);
  const [assigningTargetId, setAssigningTargetId] = useState<string | null>(
    null,
  );
  const [removingRoute, setRemovingRoute] = useState<{
    targetId: string;
    name: string;
    targetLabel: string;
  } | null>(null);

  const assigningTarget =
    targets.find((target) => target.id === assigningTargetId) ?? null;

  async function toggleTarget(target: TargetRoute): Promise<void> {
    if (target.enabled) {
      const confirmed = await confirm({
        title: t('targets.actions.disableTarget'),
        message: t('targets.confirm.disableTarget', {
          name: target.label ?? target.id,
        }),
        confirmLabel: t('targets.actions.disableTarget'),
        cancelLabel: t('common.cancel'),
        tone: 'danger',
      });
      if (!confirmed) {
        return;
      }
    }

    onTargetEnable?.({
      id: target.id,
      enabled: !target.enabled,
    });
  }

  async function switchMode(target: TargetRoute): Promise<void> {
    const nextMode: TargetMode = target.mode === 'link' ? 'copy' : 'link';
    const nextLabel =
      nextMode === 'copy'
        ? t('targets.actions.switchToCopy')
        : t('targets.actions.switchToLink');
    const confirmed = await confirm({
      title: nextLabel,
      message: t('targets.confirm.switchMode', {
        name: target.label ?? target.id,
        mode: t(`targets.mode.${nextMode}`, {}, nextMode),
      }),
      confirmLabel: nextLabel,
      cancelLabel: t('common.cancel'),
    });
    if (confirmed) {
      onTargetMode?.({ id: target.id, mode: nextMode });
    }
  }

  async function removeTarget(target: TargetRoute): Promise<void> {
    const confirmed = await confirm({
      title: t('targets.actions.removeTarget'),
      message: t('targets.confirm.removeTarget', {
        name: target.label ?? target.id,
      }),
      confirmLabel: t('targets.actions.removeTarget'),
      cancelLabel: t('common.cancel'),
      tone: 'danger',
    });
    if (confirmed) {
      onRemoveTarget?.({ id: target.id });
    }
  }

  async function toggleRoute(
    target: TargetRoute,
    name: string,
    enabled: boolean | undefined,
  ): Promise<void> {
    if (enabled !== false) {
      const confirmed = await confirm({
        title: t('targets.actions.disableRoute'),
        message: t('targets.confirm.disableRoute', {
          name,
          target: target.label ?? target.id,
        }),
        confirmLabel: t('targets.actions.disableRoute'),
        cancelLabel: t('common.cancel'),
        tone: 'danger',
      });
      if (!confirmed) {
        return;
      }
    }

    onRouteEnable?.({
      targetId: target.id,
      name,
      enabled: enabled === false,
    });
  }

  function removeRoute(target: TargetRoute, name: string): void {
    setRemovingRoute({
      targetId: target.id,
      name,
      targetLabel: target.label ?? target.id,
    });
  }

  async function confirmRemoveRoute(force: boolean): Promise<void> {
    if (removingRoute === null) {
      return;
    }

    const { targetId, name, targetLabel } = removingRoute;
    if (force) {
      const confirmed = await confirm({
        title: t(
          'targets.confirm.forceRemoveRouteTitle',
          {},
          'Remove without validating the remaining routes?',
        ),
        message: t(
          'targets.confirm.forceRemoveRoute',
          { name, target: targetLabel },
          `Forcing removes ${name} from ${targetLabel} even when the remaining routes no longer parse. That validation is skipped, so a broken route file can be left behind.`,
        ),
        confirmLabel: t('targets.actions.forceRemoveRoute', {}, 'Force remove'),
        cancelLabel: t('common.cancel'),
        tone: 'danger',
      });
      if (!confirmed) {
        return;
      }
    }

    setRemovingRoute(null);
    onRemoveRoute?.(routeRemoveInput(targetId, name, force));
  }

  const statusByTarget = new Map<string, StatusEntry[]>();
  for (const entry of statusEntries) {
    const bucket = statusByTarget.get(entry.targetId) ?? [];
    bucket.push(entry);
    statusByTarget.set(entry.targetId, bucket);
  }

  const skillsByTarget = new Map(
    targetSkills.map((summary) => [summary.targetId, summary]),
  );

  function targetStatus(targetIdValue: string): string {
    const entries = statusByTarget.get(targetIdValue);
    if (!entries || entries.length === 0) {
      return '—';
    }
    const issue = entries.find(
      (entry) => entry.state !== 'ok' && entry.state !== 'disabled',
    );
    return issue ? issue.state : 'ok';
  }

  return (
    <main className="view">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">{t('targets.routes.eyebrow')}</p>
            <h2>{t('targets.routes.title')}</h2>
          </div>
          <div className="panel-heading-tools">
            <span className="count">{targets.length}</span>
            <button
              className="secondary"
              type="button"
              onClick={() => setAddTargetOpen(true)}
              disabled={busy || !onAddTarget}
            >
              {t('targets.form.addTarget')}
            </button>
            <span className="toolbar-sep" aria-hidden="true" />
            <button
              className="secondary"
              type="button"
              onClick={() => invokeTargetsAction(onPreview)}
              disabled={busy || !onPreview}
            >
              {t('targets.previewApply')}
            </button>
            <button
              className="primary"
              type="button"
              onClick={() => invokeTargetsAction(onApply)}
              disabled={busy || !onApply}
            >
              {t('app.actions.applyRoutes')}
            </button>
          </div>
        </div>

        {targets.length === 0 ? (
          <p className="empty">{t('targets.routes.empty')}</p>
        ) : (
          <div className="target-grid">
            {targets.map((target) => (
              <TargetCard
                key={target.id}
                target={target}
                status={targetStatus(target.id)}
                resolved={skillsByTarget.get(target.id)}
                busy={busy}
                onAssign={
                  onRouteAdd
                    ? () => setAssigningTargetId(target.id)
                    : undefined
                }
                onSwitchMode={
                  onTargetMode ? () => void switchMode(target) : undefined
                }
                onToggleEnabled={
                  onTargetEnable ? () => void toggleTarget(target) : undefined
                }
                onRemoveTarget={
                  onRemoveTarget
                    ? () => void removeTarget(target)
                    : undefined
                }
                onToggleRoute={
                  onRouteEnable
                    ? (name, enabled) =>
                        void toggleRoute(target, name, enabled)
                    : undefined
                }
                onRemoveRoute={
                  onRemoveRoute
                    ? (name) => removeRoute(target, name)
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </section>

      {applyReport ? (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">{t('targets.apply.eyebrow')}</p>
              <h2>
                {applyReport.dryRun
                  ? t('targets.apply.preview')
                  : t('targets.apply.result')}
              </h2>
            </div>
            <span className="count">
              {t('targets.apply.operations', {
                count: applyReport.operations.length,
              })}
            </span>
          </div>
          <p
            className={`apply-summary${applyReport.ok ? ' is-ok' : ' is-warn'}`}
          >
            {applyReport.dryRun
              ? t('targets.apply.dryRun')
              : t('targets.apply.applied')}
            {applyReport.ok
              ? ` · ${t('targets.apply.ok')}`
              : ` · ${t('targets.apply.needsAttention')}`}
          </p>
          {applyReport.operations.map((operation, index) => {
            const destructive = applyOperationDestructive(operation);
            const previous = applyPreviousKindLabel(operation, t);
            return (
              <div
                className={destructive ? 'issue-row is-destructive' : 'issue-row'}
                data-destructive={destructive ? 'true' : undefined}
                key={`${operation.kind}-${operation.name ?? operation.targetId}-${index}`}
              >
                <code>{operationKindLabel(operation.kind, t)}</code>
                <span>{operation.name ?? operation.targetId}</span>
                <span className="path-value">{operation.path}</span>
                {destructive ? (
                  <span
                    className="destructive-flag"
                    title={t(
                      'targets.apply.destructiveDetail',
                      {},
                      'The existing real directory or file is replaced; its content cannot be restored.',
                    )}
                  >
                    {t(
                      'targets.apply.destructive',
                      {},
                      'deletes a real directory/file — cannot be restored',
                    )}
                  </span>
                ) : null}
                {previous === null ? null : (
                  <span className="apply-op-previous">{previous}</span>
                )}
              </div>
            );
          })}
        </section>
      ) : null}

      <AddTargetDialog
        open={addTargetOpen}
        busy={busy}
        onClose={() => setAddTargetOpen(false)}
        onBrowse={onBrowse}
        onSubmit={onAddTarget}
      />

      <AssignPackageDialog
        open={assigningTarget !== null}
        busy={busy}
        target={assigningTarget}
        packages={packages}
        onClose={() => setAssigningTargetId(null)}
        onAssign={onRouteAdd}
      />

      <RemoveRouteDialog
        key={
          removingRoute === null
            ? 'route-remove-idle'
            : `${removingRoute.targetId}:${removingRoute.name}`
        }
        open={removingRoute !== null}
        busy={busy}
        targetLabel={removingRoute?.targetLabel ?? ''}
        name={removingRoute?.name ?? ''}
        onClose={() => setRemovingRoute(null)}
        onConfirm={(force) => void confirmRemoveRoute(force)}
      />
    </main>
  );
}
