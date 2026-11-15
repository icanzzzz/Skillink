import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TargetRoute } from '@skillink/shared';
import { renderWithMessages } from '../i18n.test-utils.js';
import { AddTargetDialog } from './AddTargetDialog.js';
import { TargetsView, invokeTargetsAction } from './TargetsView.js';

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

function operation(kind: 'create-link' | 'create-copy' | 'replace-copy', name: string) {
  return {
    kind,
    targetId: 'project-a',
    targetPath: 'C:/Projects/ProjectA/skills',
    name,
    version: '1.0.0',
    path: `C:/Projects/ProjectA/skills/${name}`,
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
});
