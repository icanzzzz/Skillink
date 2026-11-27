import type { PackageFile, TargetRoute } from '@skillink/shared';
import type {
  RouteAddRequest,
  RouteEnableRequest,
  RouteRemoveRequest,
  TargetEnableRequest,
  TargetModeRequest,
  TargetRemoveRequest,
} from '../../../ipc-schemas.js';
import {
  defaultRequested,
  packageOptions,
  type PackageOption,
} from '../library.js';

export type RouteAddFormInput = RouteAddRequest;
export type RouteRemoveFormInput = RouteRemoveRequest;
export type RouteEnableFormInput = RouteEnableRequest;
export type TargetEnableFormInput = TargetEnableRequest;
export type TargetModeFormInput = TargetModeRequest;
export type TargetRemoveFormInput = TargetRemoveRequest;

export interface RouteDraft {
  targetId: string | null;
  name: string;
  requested: string;
}

export const EMPTY_ROUTE_DRAFT: RouteDraft = {
  targetId: null,
  name: '',
  requested: '',
};

/**
 * A draft is assignable whenever it names a package and a version. Being
 * already assigned is *not* an issue: assigning again updates the requested
 * version instead of being rejected (ARCHITECTURE §7.2).
 */
export type RouteDraftIssue = 'package-missing' | 'requested-missing';

function isEmptyDraft(targetId: string | null): RouteDraft {
  return { targetId, name: '', requested: '' };
}

function requestedFor(
  option: PackageOption,
  currentRequested: Readonly<Record<string, string>>,
): string {
  const existing = currentRequested[option.name];
  if (existing !== undefined && existing.trim() !== '') {
    return existing;
  }
  return defaultRequested(option);
}

/**
 * Starts a draft on the first package this target has not been assigned yet,
 * falling back to the first package so an already-assigned target opens on a
 * usable default. The requested version is the package's visible default (or
 * the version already requested for an assigned package), never a blank field.
 */
export function createRouteDraft(
  targetId: string,
  options: PackageOption[],
  assigned: readonly string[],
  currentRequested: Readonly<Record<string, string>> = {},
): RouteDraft {
  const next =
    options.find((option) => !assigned.includes(option.name)) ?? options[0];
  if (!next) {
    return isEmptyDraft(targetId);
  }

  return {
    targetId,
    name: next.name,
    requested: requestedFor(next, currentRequested),
  };
}

/**
 * Selecting a package always resets the requested version to that package's
 * own default, so switching packages never carries the previous version over.
 * `requestedOverride` keeps the currently requested version of an assigned
 * package visible instead.
 */
export function selectRoutePackage(
  draft: RouteDraft,
  option: PackageOption,
  requestedOverride?: string,
): RouteDraft {
  const override = requestedOverride?.trim();
  return {
    ...draft,
    name: option.name,
    requested:
      override === undefined || override === ''
        ? defaultRequested(option)
        : override,
  };
}

export function setRouteRequested(
  draft: RouteDraft,
  requested: string,
): RouteDraft {
  return { ...draft, requested };
}

export function routeDraftIssue(draft: RouteDraft): RouteDraftIssue | null {
  if (draft.name.trim() === '') {
    return 'package-missing';
  }
  if (draft.requested.trim() === '') {
    return 'requested-missing';
  }
  return null;
}

export function toRouteAddInput(
  draft: RouteDraft,
): RouteAddFormInput | null {
  if (draft.targetId === null) {
    return null;
  }

  const name = draft.name.trim();
  const requested = draft.requested.trim();
  if (name === '' || requested === '') {
    return null;
  }

  return { targetId: draft.targetId, name, requested };
}

export function buildRouteDraft(
  target: TargetRoute | null,
  packages: PackageFile,
): RouteDraft {
  if (target === null) {
    return isEmptyDraft(null);
  }

  const currentRequested: Record<string, string> = {};
  for (const [name, lock] of Object.entries(target.packages)) {
    currentRequested[name] = lock.requested ?? '';
  }

  return createRouteDraft(
    target.id,
    packageOptions(packages),
    Object.keys(target.packages),
    currentRequested,
  );
}

/**
 * Identity of the edit session a draft belongs to. Background refreshes hand
 * the dialog a new `packages` object every time; that must not reset what the
 * user is editing, while opening the dialog or switching targets must.
 */
export function routeDraftKey(
  open: boolean,
  targetId: string | null,
): string | null {
  if (!open) {
    return null;
  }
  return targetId ?? '';
}

export interface RouteDraftSyncState {
  readonly key: string | null;
  readonly draft: RouteDraft;
}

export interface RouteDraftSyncInput {
  readonly open: boolean;
  readonly targetId: string | null;
  readonly target: TargetRoute | null;
  readonly packages: PackageFile;
}

export interface RouteDraftSyncResult extends RouteDraftSyncState {
  readonly reset: boolean;
}

export function syncRouteDraft(
  previous: RouteDraftSyncState,
  input: RouteDraftSyncInput,
): RouteDraftSyncResult {
  const key = routeDraftKey(input.open, input.targetId);
  if (key === null) {
    return { key: null, draft: previous.draft, reset: false };
  }
  if (key === previous.key) {
    return { key, draft: previous.draft, reset: false };
  }
  return {
    key,
    draft: buildRouteDraft(input.target, input.packages),
    reset: true,
  };
}
