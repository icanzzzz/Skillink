import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DoctorView } from './DoctorView.js';
import { renderWithMessages } from './i18n.test-utils.js';

describe('DoctorView', () => {
  it('renders issue codes and a healthy state', () => {
    const issues = renderToStaticMarkup(
      <DoctorView report={{ ok: false, issues: [{ code: 'MISSING_CONTENT', message: 'Library content is missing: demo@1.0.0' }] }} />,
    );

    expect(issues).toContain('MISSING_CONTENT');
    expect(issues).toContain('Library content is missing');
    expect(issues).toContain('Refresh');

    const healthy = renderToStaticMarkup(<DoctorView report={{ ok: true, issues: [] }} />);
    expect(healthy).toContain('healthy');
  });

  it('renders translated doctor text', () => {
    const html = renderWithMessages(<DoctorView report={{ ok: true, issues: [] }} />, { 'doctor.heading': '诊断医生' });
    expect(html).toContain('诊断医生');
  });
});
