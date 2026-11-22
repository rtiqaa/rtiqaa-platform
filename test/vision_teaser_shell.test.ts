import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FeatureConceptPreview } from '../src/platform/components/FeatureConceptPreview.tsx';
import { FeatureInterestForm } from '../src/platform/components/FeatureInterestForm.tsx';
import { NetworkConnectionStatus } from '../src/platform/components/NetworkConnectionStatus.tsx';
import { PlatformDiscoveryTour } from '../src/platform/components/PlatformDiscoveryTour.tsx';
import { PlatformRoadmapView } from '../src/platform/components/PlatformRoadmapView.tsx';
import { FEATURE_REGISTRY } from '../src/platform/registry/FeatureRegistry.ts';
import { PUBLIC_PAGES, parsePlatformRoute } from '../src/platform/router/platformRouter.ts';

describe('Global shell concept and roadmap integrity', () => {
  it('shows a visibly labelled, noninteractive prototype for planned features', () => {
    const feature = FEATURE_REGISTRY.find((item) => item.id === 'challenges');
    assert.ok(feature);
    const html = renderToStaticMarkup(React.createElement(FeatureConceptPreview, { feature, locale: 'ar' }));
    assert.match(html, /تصميم تصوري/);
    assert.match(html, /غير تفاعلي/);
    assert.match(html, /لا يعرض بيانات حقيقية/);
  });

  it('keeps registration explicit and never claims automatic launch emails', () => {
    const feature = FEATURE_REGISTRY.find((item) => item.id === 'challenges');
    assert.ok(feature);
    const html = renderToStaticMarkup(React.createElement(FeatureInterestForm, { feature, locale: 'ar' }));
    assert.match(html, /لا تتوفر رسائل إطلاق تلقائية بعد/);
    assert.match(html, /type="checkbox"/);
    assert.match(html, /type="email"/);
    assert.match(html, /سجل اهتمامي/);
  });

  it('resets the interest form for each service rather than reusing another service\'s success state', () => {
    const source = readFileSync('src/platform/components/GlobalServiceView.tsx', 'utf8');
    assert.match(source, /<FeatureInterestForm key=\{feature\.id\} feature=\{feature\} locale=\{locale\}/);
  });

  it('exposes a truthful connection indicator, not a false sync badge', () => {
    const html = renderToStaticMarkup(React.createElement(NetworkConnectionStatus));
    assert.match(html, /حالة اتصال الجهاز/);
    assert.doesNotMatch(html, /مزامنة مكتملة/);
  });

  it('offers a real three-step discovery tour with replay and skip', () => {
    const html = renderToStaticMarkup(React.createElement(PlatformDiscoveryTour, { audience: 'learner' }));
    assert.match(html, /جولة تعريفية/);
    const file = readFileSync('src/platform/components/PlatformDiscoveryTour.tsx', 'utf8');
    assert.match(file, /localStorage\.setItem\(key, 'done'\)/);
    assert.match(file, /setStep\(step \+ 1\)/);
    assert.match(file, /copy\.skip/);
  });

  it('makes the roadmap public without inventing calendar dates', () => {
    assert.equal(PUBLIC_PAGES.has('roadmap'), true);
    assert.equal(parsePlatformRoute({ pathname: '/platform/roadmap', search: '', hash: '' }).page, 'roadmap');
    const html = renderToStaticMarkup(React.createElement(PlatformRoadmapView));
    assert.match(html, /خريطة طريق خدمات رتقاء/);
    assert.match(html, /لم تُحدد أشهر إطلاق معتمدة/);
    assert.match(html, /قيد التخطيط والتطوير/);
    const source = readFileSync('src/platform/components/PlatformRoadmapView.tsx', 'utf8');
    assert.match(source, /FEATURE_REGISTRY\.filter/);
  });

  it('does not claim offline-ready when the service worker is network-only', () => {
    const worker = readFileSync('public/sw.js', 'utf8');
    const indicator = readFileSync('src/platform/components/NetworkConnectionStatus.tsx', 'utf8');
    assert.match(worker, /Network-only service worker/);
    assert.match(indicator, /not successful server sync/);
  });
});
