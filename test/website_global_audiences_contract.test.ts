import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('homepage exposes separate bilingual individual and institutional journeys', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const learner = readFileSync('src/components/sections/IndependentLearnersSection.tsx', 'utf8');
  const institution = readFileSync('src/components/sections/InstitutionsSection.tsx', 'utf8');
  const navigation = readFileSync('src/data/translations.ts', 'utf8');
  const footer = readFileSync('src/components/layout/Footer.tsx', 'utf8');
  assert.match(app, /<IndependentLearnersSection \/>/);
  assert.match(app, /<InstitutionsSection onOpenDemo=\{handleOpenDemo\} \/>/);
  assert.match(learner, /id="individual-learning"/);
  assert.match(institution, /id="institutions"/);
  assert.match(learner, /href="\/platform"/);
  assert.match(institution, /onClick=\{onOpenDemo\}/);
  assert.match(navigation, /href: '#individual-learning'/);
  assert.match(navigation, /href: '#institutions'/);
  assert.match(footer, /href="#individual-learning"/);
  assert.match(footer, /href="#institutions"/);
  assert.match(learner, /language === 'ar'/);
  assert.match(institution, /language === 'ar'/);
});

it('FAQ distinguishes implemented language support from future localization', () => {
  const translations = readFileSync('src/data/translations.ts', 'utf8');
  assert.match(translations, /id: 'faq-global-languages'/);
  assert.match(translations, /id: 'faq-support'/);
  assert.match(translations, /Arabic and English/);
  assert.match(translations, /info@rtiqa.com/);
});

it('FAQ buttons retain valid aria-controls targets while panels are collapsed', () => {
  const faq = readFileSync('src/components/sections/FaqSection.tsx', 'utf8');
  assert.match(faq, /aria-controls=\{\`faq-answer-\$\{faq\.id\}\`\}/);
  assert.match(faq, /id=\{\`faq-answer-\$\{faq\.id\}\`\}/);
  assert.match(faq, /hidden=\{!isOpen\}/);
  assert.doesNotMatch(faq, /\{isOpen && \(/);
});
