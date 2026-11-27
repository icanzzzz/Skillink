import { describe, expect, it } from 'vitest';
import type { PackageFile, TargetRoute } from '@skillink/shared';
import { packageOptions } from '../library.js';
import {
  EMPTY_ROUTE_DRAFT,
  buildRouteDraft,
  createRouteDraft,
  routeDraftIssue,
  routeDraftKey,
  selectRoutePackage,
  setRouteRequested,
  syncRouteDraft,
  toRouteAddInput,
  type RouteDraft,
  type RouteDraftSyncInput,
  type RouteDraftSyncState,
} from './route-draft.js';

const packages: PackageFile = {
  schemaVersion: 2,
  packages: {
    backend: { versions: { '0.1.0': { skills: { api: '1.0.0' }, packages: {} } } },
    frontend: {
      tags: { latest: '1.2.0' },
      versions: {
        '1.0.0': { skills: { pdf: '1.0.0' }, packages: {} },
        '1.2.0': { skills: { pdf: '1.0.0', review: '1.0.0' }, packages: {} },
      },
    },
    tools: { versions: { '2.0.0': { skills: { lint: '1.0.0' }, packages: {} } } },
  },
};

function makeTarget(
  id: string,
  assigned: Record<string, string> = {},
): TargetRoute {
  const routePackages: TargetRoute['packages'] = {};
  for (const [name, requested] of Object.entries(assigned)) {
    routePackages[name] = {
      requested,
      resolved: requested,
      integrity: 'sha512-test',
      enabled: true,
    };
  }
  return {
    id,
    path: `C:/work/${id}`,
    mode: 'link',
    enabled: true,
    packages: routePackages,
  };
}

function sync(
  previous: RouteDraftSyncState,
  input: RouteDraftSyncInput,
): ReturnType<typeof syncRouteDraft> {
  return syncRouteDraft(previous, input);
}

describe('route drafts', () => {
  it('starts with the first unassigned package and falls back to the first package', () => {
    const options = packageOptions(packages);

    expect(createRouteDraft('project-a', options, ['backend'])).toEqual({
      targetId: 'project-a',
      name: 'frontend',
      requested: '1.2.0',
    });
    // Everything assigned is not a dead end: an already-assigned package can be
    // re-picked to change its requested version.
    expect(
      createRouteDraft('project-a', options, ['backend', 'frontend', 'tools']),
    ).toEqual({
      targetId: 'project-a',
      name: 'backend',
      requested: '0.1.0',
    });
    expect(createRouteDraft('project-a', options, [])).toEqual({
      targetId: 'project-a',
      name: 'backend',
      requested: '0.1.0',
    });
  });

  it('opens an assigned package on its current requested version', () => {
    // With everything assigned the draft falls back to the first package, and
    // the version field shows what is currently requested instead of the
    // library default.
    const options = packageOptions(packages);
    expect(
      createRouteDraft('project-a', options, ['frontend', 'backend', 'tools'], {
        backend: '0.0.9',
      }),
    ).toEqual({ targetId: 'project-a', name: 'backend', requested: '0.0.9' });

    expect(
      buildRouteDraft(
        makeTarget('project-a', {
          frontend: '1.0.0',
          backend: '0.0.9',
          tools: '2.0.0',
        }),
        packages,
      ),
    ).toEqual({ targetId: 'project-a', name: 'backend', requested: '0.0.9' });

    expect(buildRouteDraft(makeTarget('project-a'), packages)).toEqual({
      targetId: 'project-a',
      name: 'backend',
      requested: '0.1.0',
    });
  });

  it('resets the requested version when the package changes', () => {
    const options = packageOptions(packages);
    const frontend = options.find((option) => option.name === 'frontend')!;
    const tools = options.find((option) => option.name === 'tools')!;
    const draft = createRouteDraft('project-a', options, []);
    const next = selectRoutePackage(
      { ...draft, name: frontend.name, requested: '1.0.0' },
      tools,
    );

    expect(next.name).toBe('tools');
    expect(next.requested).toBe('2.0.0');
  });

  it('keeps the current requested version when an assigned package is re-picked', () => {
    const options = packageOptions(packages);
    const frontend = options.find((option) => option.name === 'frontend')!;
    const draft = createRouteDraft('project-a', options, ['frontend']);

    expect(selectRoutePackage(draft, frontend, '1.0.0')).toEqual({
      targetId: 'project-a',
      name: 'frontend',
      requested: '1.0.0',
    });
    // Without a current request the library default still applies.
    expect(selectRoutePackage(draft, frontend).requested).toBe('1.2.0');
    // A blank override must not blank the version field.
    expect(selectRoutePackage(draft, frontend, '  ').requested).toBe('1.2.0');
  });

  it('updates the requested version without touching the package', () => {
    const draft = createRouteDraft('project-a', packageOptions(packages), []);
    const next = setRouteRequested(draft, 'latest');

    expect(next).toEqual({ ...draft, requested: 'latest' });
    expect(next).not.toBe(draft);
  });

  it('reports a missing package and a missing version but accepts duplicates', () => {
    const options = packageOptions(packages);
    const draft = createRouteDraft('project-a', options, []);

    expect(routeDraftIssue({ ...draft, name: '' })).toBe('package-missing');
    expect(routeDraftIssue({ ...draft, requested: '  ' })).toBe(
      'requested-missing',
    );
    // Re-assigning an existing package is the documented way to change the
    // requested version, so it is never reported as an issue.
    expect(routeDraftIssue({ ...draft, name: 'frontend' })).toBeNull();
    expect(routeDraftIssue(draft)).toBeNull();
  });

  it('builds a trimmed route-add input and never exposes the shared empty draft', () => {
    const empty = createRouteDraft('project-a', [], []);
    expect(toRouteAddInput(empty)).toBeNull();
    expect(
      toRouteAddInput({
        ...EMPTY_ROUTE_DRAFT,
        name: 'frontend',
        requested: 'latest',
      }),
    ).toBeNull();
    expect(
      toRouteAddInput({
        targetId: 'project-a',
        name: ' frontend ',
        requested: ' latest ',
      }),
    ).toEqual({
      targetId: 'project-a',
      name: 'frontend',
      requested: 'latest',
    });

    const draft = createRouteDraft('project-a', [], []);
    draft.name = 'mutated';
    expect(EMPTY_ROUTE_DRAFT.name).toBe('');
    expect(draft).not.toBe(EMPTY_ROUTE_DRAFT);
  });
});

describe('route draft lifecycle', () => {
  it('keys the edit session on open/targetId only', () => {
    expect(routeDraftKey(false, 'project-a')).toBeNull();
    expect(routeDraftKey(false, null)).toBeNull();
    expect(routeDraftKey(true, 'project-a')).toBe('project-a');
    expect(routeDraftKey(true, null)).toBe('');
  });

  it('resets on open or target switch, never on a background package refresh', () => {
    const targetA = makeTarget('project-a', { frontend: '1.0.0' });
    const targetB = makeTarget('project-b');
    // What the user has edited in the dialog right now.
    const editing: RouteDraft = {
      targetId: 'project-a',
      name: 'frontend',
      requested: '1.0.0',
    };

    const closed: RouteDraftSyncState = { key: null, draft: EMPTY_ROUTE_DRAFT };

    const opened = sync(closed, {
      open: true,
      targetId: 'project-a',
      target: targetA,
      packages,
    });
    expect(opened.reset).toBe(true);
    expect(opened.draft).toEqual({
      targetId: 'project-a',
      name: 'backend',
      requested: '0.1.0',
    });

    // A refresh hands over a brand-new `packages` object: no reset.
    const refreshed = sync(
      { key: opened.key, draft: editing },
      {
        open: true,
        targetId: 'project-a',
        target: makeTarget('project-a', { frontend: '1.0.0', backend: '0.1.0' }),
        packages: { ...packages },
      },
    );
    expect(refreshed.reset).toBe(false);
    expect(refreshed.draft).toBe(editing);

    // Switching targets restarts the draft.
    const switched = sync(
      { key: refreshed.key, draft: editing },
      { open: true, targetId: 'project-b', target: targetB, packages },
    );
    expect(switched.reset).toBe(true);
    expect(switched.draft.targetId).toBe('project-b');

    // Closing keeps the edited draft in memory but clears the session key...
    const afterClose = sync(
      { key: switched.key, draft: editing },
      { open: false, targetId: 'project-b', target: targetB, packages },
    );
    expect(afterClose.reset).toBe(false);
    expect(afterClose.key).toBeNull();
    expect(afterClose.draft).toBe(editing);

    // ...so re-opening the very same target starts from a fresh draft.
    const reopened = sync(
      { key: afterClose.key, draft: afterClose.draft },
      { open: true, targetId: 'project-b', target: targetB, packages },
    );
    expect(reopened.reset).toBe(true);
    expect(reopened.draft.targetId).toBe('project-b');
  });

  it('builds an empty draft for a missing target without sharing the constant', () => {
    const draft = buildRouteDraft(null, packages);
    expect(draft).toEqual(EMPTY_ROUTE_DRAFT);
    expect(draft).not.toBe(EMPTY_ROUTE_DRAFT);
  });
});
