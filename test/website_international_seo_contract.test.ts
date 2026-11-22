import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('Arabic and English landing pages provide crawlable language-specific HTML', () => {
  const sitemap = readFileSync('public/sitemap.xml', 'utf8');
  const homepage = readFileSync('index.html', 'utf8');
  const footer = readFileSync('src/components/layout/Footer.tsx', 'utf8');
  const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: Array<{ source: string; destination: string }> };
  const spaIndex = vercel.rewrites.findIndex(rule => rule.destination === '/index.html');
  for (const language of ['ar', 'en']) {
    const html = readFileSync(`public/${language}/index.html`, 'utf8');
    assert.match(html, new RegExp(`<html lang="${language}"`));
    assert.match(html, new RegExp(`<link rel="canonical" href="https://rtiqa.com/${language}/"`));
    assert.match(html, /<meta name="description" content="/);
    assert.match(html, /<h1 id="heading">/);
    assert.match(html, /href="mailto:info@rtiqa\.com"/);
    assert.match(html, new RegExp(`href="/\\?lang=${language}"`));
    for (const route of [`/${language}`, `/${language}/`]) {
      const index = vercel.rewrites.findIndex(rule => rule.source === route && rule.destination === `/${language}/index.html`);
      assert.ok(index >= 0 && index < spaIndex, `${route} must serve its static HTML before the SPA fallback`);
    }
    assert.match(sitemap, new RegExp(`https://rtiqa.com/${language}/`));
    assert.match(homepage, new RegExp(`hreflang="${language}" href="https://rtiqa.com/${language}/"`));
    assert.match(footer, new RegExp(`href="/${language}/"`));
    for (const alternate of ['ar', 'en', 'x-default']) {
      assert.match(html, new RegExp(`hreflang="${alternate}"`));
    }
  }
});

it('interactive homepage honors explicit locale links over saved preferences', () => {
  const provider = readFileSync('src/context/LanguageContext.tsx', 'utf8');
  assert.match(provider, /new URLSearchParams\(window\.location\.search\)\.get\('lang'\)/);
  assert.match(provider, /requested === 'ar' \|\| requested === 'en'/);
});
