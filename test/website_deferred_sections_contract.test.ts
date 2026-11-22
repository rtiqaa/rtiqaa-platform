import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('below-fold sections may defer painting without delaying hero or navigation', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const css = readFileSync('src/index.css', 'utf8');
  assert.match(css, /@supports \(content-visibility: auto\)/);
  assert.match(css, /contain-intrinsic-size: auto 650px/);
  for (const section of ['ProblemSection', 'WhyRtiqa', 'SolutionsSection', 'PlatformOverview',
    'OfflineFirstSection', 'AiPedagogySection', 'BeneficiariesSection', 'PartnershipsSection',
    'FaqSection', 'ContactSection', 'IndependentLearnersSection', 'InstitutionsSection']) {
    assert.match(app, new RegExp('website-deferred-section"><' + section));
  }
  assert.match(app, /<Hero onOpenDemo=\{handleOpenDemo\} \/>/);
  assert.doesNotMatch(app, /website-deferred-section"><Hero/);
});
