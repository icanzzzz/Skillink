import { describe, expect, it } from 'vitest';
import { EN_MESSAGES } from '@skillink/shared';
import { renderWithMessages } from '../i18n.test-utils.js';
import { ChoiceList } from './ChoiceList.js';

const items = [
  { value: 'alpha', label: 'Alpha', description: 'First skill', tags: [{ tag: 'stable', version: '1.0.0' }] },
  { value: 'beta', label: 'Beta', description: 'Second skill', disabled: true, disabledReason: 'Already added' },
];

function renderChoices(props: Partial<Parameters<typeof ChoiceList>[0]> = {}): string {
  return renderWithMessages(
    <ChoiceList
      legend="Skills"
      items={items}
      selected={[]}
      onToggle={() => {}}
      searchPlaceholder="Search skills"
      emptyMessage="No skills"
      {...props}
    />,
    EN_MESSAGES,
  );
}

describe('ChoiceList', () => {
  it('renders checkboxes, selection and disabled state', () => {
    const html = renderChoices({ selected: ['alpha'] });

    expect(html).toContain('type="checkbox"');
    expect(html).toContain('checked=""');
    expect(html).toContain('data-disabled="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-label="Skills"');
    expect(html).toContain('Already added');
    expect(html).toContain('choice-tag');
    expect(html).toContain('stable');
  });

  it('renders the empty message and omits the search box when search is disabled', () => {
    expect(renderChoices({ items: [] })).toContain('No skills');
    expect(renderChoices({ searchable: false })).not.toContain('type="search"');
  });
});
