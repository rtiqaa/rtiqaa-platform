import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('homepage defers modal code until user opens a dialog', () => {
  const source = readFileSync('src/App.tsx', 'utf8');
  assert.match(source, /const DemoModal = lazy\(/);
  assert.match(source, /const LegalModal = lazy\(/);
  assert.match(source, /isDemoModalOpen && <DemoModal/);
  assert.match(source, /legalModalState\.isOpen && <LegalModal/);
  assert.match(source, /<Suspense fallback=\{null\}>/);
  assert.doesNotMatch(source, /import \{ DemoModal \} from/);
  assert.doesNotMatch(source, /import \{ LegalModal \} from/);
});
