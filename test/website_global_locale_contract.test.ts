import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('global homepage respects saved language before browser locale', () => {
  const source = readFileSync('src/context/LanguageContext.tsx', 'utf8');
  assert.match(source, /saved === 'ar' \|\| saved === 'en'/);
  assert.match(source, /navigator\.languages\?\.\[0\] \|\| navigator\.language/);
  assert.match(source, /\^ar\(\?:-\|\$\)/);
  assert.match(source, /return 'en';/);
  assert.match(source, /document\.documentElement\.dir = dir/);
  assert.match(source, /document\.documentElement\.lang = language/);
  assert.match(source, /document\.title = title/);
  assert.match(source, /meta\[name="title"\]/);
  assert.match(source, /meta\[name="description"\]/);
});
