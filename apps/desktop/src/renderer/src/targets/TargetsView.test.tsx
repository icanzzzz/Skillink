import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ApplyOperation, TargetRoute, Translator } from '@skillink/shared';
import { renderWithMessages } from '../i18n.test-utils.js';
import { AddTargetDialog } from './AddTargetDialog.js';
import {
  RemoveRouteDialog,
  TargetsView,
  applyOperationDestructive,
  applyPreviousKindLabel,
  invokeTargetsAction,
  routeRemoveInput,
} from './TargetsView.js';

const target: TargetRoute = {
  id: 'project-a',
  label: 'Project A',
  path: 'C:/Projects/ProjectA/skills',
  mode: 'link',
  enabled: true,
  packages: { frontend: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-abc', enabled: true } },
};

const secondTarget: TargetRoute = {
  id: 'project-b',
  label: 'Project B',
  path: 'C:/Projects/ProjectB/skills',
  mode: 'link',
  enabled: true,
  packages: {},
};

function operation(
  kind: ApplyOperation['kind'],
  name: string,
  extra: Partial<Pick<ApplyOperation, 'previousKind' | 'destructive'>> = {},
): ApplyOperation {
  return {
    kind,
    targetId: 'project-a',
    targetPath: 'C:/Projects/ProjectA/skills',
    name,
    version: '1.0.0',
    path: `C:/Projects/ProjectA/skills/${name}`,
    ...extra,
  };
}

function targetBlock(html: string, targetId: string): string {
  const marker = `data-target-id="${targetId}"`;
  const start = html.indexOf(marker);
  const end = html.indexOf('data-target-id="', start + marker.length);
  return html.slice(start, end === -1 ? undefined : end);
}

describe('TargetsView', () => {
  it('renders the empty state with translated headings', () => {
    const html = renderWithMessages(<TargetsView targets={[]} />, {
      'targets.routes.title': '目标目录',
      'targets.form.addTarget': '添加目标',
    });

    expect(html).toContain('No targets yet');
    expect(html).toContain('skill folders');
    expect(html).toContain('添加目标');
    expect(html).toContain('目标目录');
  });

  it('keeps the add-target form in a dialog instead of the page body', () => {
    const page = renderToStaticMarkup(<TargetsView targets={[]} />);
    const dialog = renderToStaticMarkup(<AddTargetDialog open onClose={() => undefined} />);

    expect(page).not.toContain('<select');
    expect(dialog).toContain('<option value="copy">copy</option>');
    expect(dialog).not.toMatch(/<option value="copy"[^>]*disabled/);
    expect(dialog).toContain('Directory path');
    expect(dialog.match(/placeholder="Required"/g)).toHaveLength(1);
    expect(dialog.match(/placeholder="Optional"/g)).toHaveLength(2);
  });

  it('renders target paths, package and resolved skill counts with one assign action per target', () => {
    const html = renderToStaticMarkup(
      <TargetsView
        targets={[target, secondTarget]}
        targetSkills={[{ targetId: 'project-a', skills: [{ name: 'pdf', version: '1.0.0' }, { name: 'review', version: '1.0.0' }, { name: 'slides', version: '1.0.0' }] }]}
        onRouteAdd={() => {}}
      />,
    );
    const projectA = targetBlock(html, 'project-a');
    const projectB = targetBlock(html, 'project-b');

    expect(html).toContain('Project A');
    expect(html).toContain('C:/Projects/ProjectA/skills');
    expect(html).toContain('1 package');
    expect(html).toContain('3 skills');
    expect(html).toContain('Apply routes');
    expect(projectA).toContain('frontend');
    expect(projectA).toContain('1.0.0');
    expect(projectA).not.toContain('No packages assigned yet.');
    expect(projectA.match(/Assign package/g)).toHaveLength(1);
    expect(projectB).toContain('No packages assigned yet.');
    expect(projectB).not.toContain('frontend');
    expect(projectB.match(/Assign package/g)).toHaveLength(1);
  });

  it('disables missing handlers and keeps disabled packages manageable', () => {
    const disabledActions = renderToStaticMarkup(<TargetsView targets={[target]} />);
    const disabledTarget: TargetRoute = { ...target, packages: { frontend: { ...target.packages.frontend!, enabled: false } } };
    const disabledPackage = renderToStaticMarkup(
      <TargetsView targets={[disabledTarget]} onRouteEnable={() => {}} onRemoveRoute={() => {}} />,
    );

    expect(disabledActions).toMatch(/<button class="primary" type="button" disabled="">Assign package<\/button>/);
    expect(disabledActions).toMatch(/<button class="secondary" type="button" disabled="">Add target<\/button>/);
    expect(disabledPackage).toContain('Enable route');
    expect(disabledPackage).toContain('Remove route');
  });

  it('renders lifecycle controls and apply reports for every operation kind', () => {
    const html = renderToStaticMarkup(
      <TargetsView
        targets={[target]}
        applyReport={{ dryRun: true, ok: true, operations: [operation('create-link', 'pdf'), operation('create-copy', 'review'), operation('replace-copy', 'slides')] }}
      />,
    );

    expect(html).toContain('Remove target');
    expect(html).toContain('Disable target');
    expect(html).toContain('Preview apply');
    expect(html).not.toContain('Prune');
    expect(html).toContain('dry-run');
    expect(html).toContain('create-link');
    expect(html).toContain('create-copy');
    expect(html).toContain('replace-copy');
    expect(html).toContain('Assign package');
    expect(html).toContain('Remove route');

    const action = vi.fn();
    invokeTargetsAction(action);
    expect(action).toHaveBeenCalledWith();
  });

  it('offers a mode switch from link to copy and back', () => {
    const linkHtml = renderToStaticMarkup(<TargetsView targets={[target]} onTargetMode={() => {}} />);
    const copyHtml = renderToStaticMarkup(<TargetsView targets={[{ ...target, mode: 'copy' }]} onTargetMode={() => {}} />);

    expect(linkHtml).toContain('Switch to copy');
    expect(linkHtml).not.toContain('Switch to link');
    expect(copyHtml).toContain('Switch to link');
    expect(copyHtml).not.toContain('Switch to copy');
  });

  it('flags destructive apply rows and never skip or create operations', () => {
    const html = renderToStaticMarkup(
      <TargetsView
        targets={[]}
        applyReport={{
          dryRun: true,
          ok: true,
          operations: [
            operation('replace-link', 'pdf', {
              previousKind: 'directory',
              destructive: true,
            }),
            operation('create-link', 'review'),
            operation('skip', 'slides', { previousKind: 'missing' }),
          ],
        }}
      />,
    );

    expect(html).toContain('class="issue-row is-destructive"');
    expect(html).toContain('data-destructive="true"');
    expect(html).toContain('deletes a real directory/file');
    expect(html).toContain('cannot be restored');
    expect(html).toContain('previous: directory');
    expect(html).toContain('previous: missing');
    // Only the replace row carries the flag; create/skip stay plain.
    expect(html.match(/data-destructive="true"/g)).toHaveLength(1);
    expect(html.match(/class="issue-row"/g)).toHaveLength(2);
  });

  it('treats the destructive flag as display-only on real replacements', () => {
    expect(
      applyOperationDestructive(
        operation('replace-copy', 'slides', { destructive: true }),
      ),
    ).toBe(true);
    expect(
      applyOperationDestructive(
        operation('replace-link', 'pdf', { destructive: true }),
      ),
    ).toBe(true);
    expect(applyOperationDestructive(operation('replace-copy', 'slides'))).toBe(
      false,
    );
    // Defensive: skip/create operations must never look destructive, even if a
    // plan sets the flag by mistake.
    expect(
      applyOperationDestructive(operation('skip', 'slides', { destructive: true })),
    ).toBe(false);
    expect(
      applyOperationDestructive(
        operation('create-link', 'pdf', { destructive: true }),
      ),
    ).toBe(false);
    expect(
      applyOperationDestructive(
        operation('create-target', 'new', { destructive: true }),
      ),
    ).toBe(false);
  });

  it('renders the previous-kind note only when the plan carries one', () => {
    const translate = ((
      key: string,
      _params?: Record<string, string | number>,
      fallback?: string,
    ) => fallback ?? key) as Translator['t'];

    expect(
      applyPreviousKindLabel(operation('create-link', 'pdf'), translate),
    ).toBeNull();
    expect(
      applyPreviousKindLabel(
        operation('replace-copy', 'slides', { previousKind: 'file' }),
        translate,
      ),
    ).toBe('previous: file');
  });

  it('offers a route removal dialog whose force switch is off by default', () => {
    const dialog = renderToStaticMarkup(
      <RemoveRouteDialog
        open
        targetLabel="Project A"
        name="frontend"
        onClose={() => undefined}
        onConfirm={() => undefined}
      />,
    );

    expect(dialog).toContain('Remove package');
    expect(dialog).toContain('Project A');
    expect(dialog).toContain('route-force-option');
    expect(dialog).toContain('type="checkbox"');
    expect(dialog).not.toMatch(/type="checkbox"[^>]*checked/);
    expect(dialog).toContain('Force removal (skip the remaining route graph check)');
    expect(dialog).toContain('skips that check');
    expect(dialog).toMatch(/<button class="primary" type="button">Remove route<\/button>/);
    expect(dialog).not.toContain('class="danger"');
  });

  it('builds the route-remove payload with force only when asked', () => {
    const plain = routeRemoveInput('project-a', 'frontend', false);
    expect(plain).toEqual({ targetId: 'project-a', name: 'frontend' });
    expect('force' in plain).toBe(false);
    expect(routeRemoveInput('project-a', 'frontend', true)).toEqual({
      targetId: 'project-a',
      name: 'frontend',
      force: true,
    });
  });
});
