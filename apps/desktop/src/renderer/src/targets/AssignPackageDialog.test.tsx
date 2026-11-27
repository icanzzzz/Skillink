import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PackageFile, TargetRoute } from '@skillink/shared';
import { AssignPackageDialog, type AssignPackageDialogProps } from './AssignPackageDialog.js';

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
  },
};

const target: TargetRoute = {
  id: 'project-a',
  label: 'Project A',
  path: 'C:/Projects/ProjectA/skills',
  mode: 'link',
  enabled: true,
  packages: {},
};

function pinned(requested: string) {
  return { requested, resolved: requested, integrity: 'sha256-abc', enabled: true };
}

function renderAssign(overrides: Partial<AssignPackageDialogProps> = {}): string {
  return renderToStaticMarkup(
    <AssignPackageDialog open target={target} packages={packages} onClose={() => undefined} {...overrides} />,
  );
}

describe('AssignPackageDialog', () => {
  it('explains an empty package library and disables assigning', () => {
    const html = renderAssign({ packages: { schemaVersion: 2, packages: {} } });

    expect(html).toContain('No packages to assign. Create a package first.');
    expect(html).toMatch(
      /<button class="primary" type="submit" form="assign-package-form" disabled="">Assign<\/button>/,
    );
  });

  it('keeps assigned packages selectable, marked with their requested version', () => {
    const assigned = renderAssign({
      target: { ...target, packages: { frontend: pinned('1.0.0') } },
    });
    expect(assigned).toContain('already assigned');
    expect(assigned).toContain('already assigned · 1.0.0');
    // Being assigned must not disable the row: re-picking it is how the
    // requested version gets changed (B5).
    expect(assigned).not.toMatch(
      /<button[^>]*class="picker-option"[^>]*disabled=""/,
    );
    expect(assigned).toMatch(
      /<button class="picker-option" type="button" aria-pressed="(?:true|false)"/,
    );
    expect(assigned).toContain('>frontend</span>');

    const preview = renderAssign({
      target: { ...target, packages: { backend: pinned('0.1.0') } },
    });
    expect(preview).toContain('assign-preview');
    expect(preview).toContain('2 skills directly');
    expect(preview).toContain('1 packages already assigned');
    expect(preview).toContain('latest → 1.2.0');
  });

  it('opens an already-assigned package on its current requested version', () => {
    const frontendOnly: PackageFile = {
      schemaVersion: 2,
      packages: { frontend: packages.packages.frontend! },
    };
    const html = renderAssign({
      target: { ...target, packages: { frontend: pinned('1.0.0') } },
      packages: frontendOnly,
    });

    // The version selector still exposes every choice, starting on the
    // currently requested 1.0.0 rather than the library default 1.2.0.
    expect(html).toMatch(/<option value="1\.0\.0"[^>]*selected/);
    expect(html).toMatch(/<option value="1\.2\.0"/);
    expect(html).toContain('latest → 1.2.0');
    expect(html).not.toMatch(
      /<button class="primary" type="submit" form="assign-package-form" disabled=""/,
    );
  });

  it('keeps a stored range request visible instead of snapping to the default', () => {
    const frontendOnly: PackageFile = {
      schemaVersion: 2,
      packages: { frontend: packages.packages.frontend! },
    };
    const html = renderAssign({
      target: { ...target, packages: { frontend: pinned('^1.0.0') } },
      packages: frontendOnly,
    });

    expect(html).toMatch(/<option value="\^1\.0\.0"[^>]*selected/);
    expect(html).toMatch(/<option value="1\.2\.0"/);
  });

  it('offers package candidates as buttons that show only names and tags', () => {
    const html = renderAssign();

    expect(html).not.toContain('<datalist');
    expect(html).not.toContain('class="target-package-form"');
    expect(html).not.toContain('<input');
    expect(html).toContain('class="picker-option"');
    expect(html).toContain('choice-tag');
    expect(html.match(/<select/g)).toHaveLength(1);
    // Descriptions belong to the package page, not to a picker row.
    expect(html).not.toContain('<small>');
  });
});
