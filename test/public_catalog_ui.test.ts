import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublicCatalogPage } from '../src/platform/pages/PublicCatalogPage.tsx';
import { PublicCatalogItemPage } from '../src/platform/pages/PublicCatalogItemPage.tsx';
import { PlatformAuthProvider } from '../src/platform/context/PlatformAuthContext.tsx';
import { isRouteAllowedForRole, isRouteAllowedForContext, parsePlatformRoute } from '../src/platform/router/platformRouter.ts';

describe('Public Learning Catalog UI Component and Router Unit Tests', () => {
  it('PublicCatalogPage renders page structure and headers in initial state', () => {
    const html = renderToStaticMarkup(
      React.createElement(PlatformAuthProvider, null, React.createElement(PublicCatalogPage))
    );
    assert.match(html, /منصة التعلم العامة/);
    assert.match(html, /ابحث في الفهرس/);
    assert.match(html, /العودة إلى بداية رتقاء/);
    assert.doesNotMatch(html, /العودة إلى مساحتي الشخصية/);
  });

  it('PublicCatalogItemPage renders initial loading spinner', () => {
    const html = renderToStaticMarkup(
      React.createElement(PlatformAuthProvider, null, React.createElement(PublicCatalogItemPage, { id: 'item_test_123' }))
    );
    assert.match(html, /animate-spin/);
  });

  it('routing permissions allow public and personal space roles to access catalog and catalog-item', () => {
    const roles = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'] as const;
    for (const role of roles) {
      assert.equal(isRouteAllowedForRole('catalog', role), true, `catalog should be allowed for ${role}`);
      assert.equal(isRouteAllowedForRole('catalog-item', role), true, `catalog-item should be allowed for ${role}`);
    }
  });

  it('context permissions permit personal and unauthenticated context to access catalog', () => {
    assert.equal(isRouteAllowedForContext('catalog', { type: 'PERSONAL', role: 'GUEST', isPersonal: true }), true);
    assert.equal(isRouteAllowedForContext('catalog-item', { type: 'PERSONAL', role: 'GUEST', isPersonal: true }), true);
  });

  it('parses /platform/catalog and /platform/catalog-item/:id correctly', () => {
    const catalogRoute = parsePlatformRoute({
      pathname: '/platform/catalog',
      hash: '',
      search: '',
    });
    assert.equal(catalogRoute.isPlatform, true);
    assert.equal(catalogRoute.page, 'catalog');

    const itemRoute = parsePlatformRoute({
      pathname: '/platform/catalog-item/pub_item_456',
      hash: '',
      search: '',
    });
    assert.equal(itemRoute.isPlatform, true);
    assert.equal(itemRoute.page, 'catalog-item');
    assert.equal(itemRoute.id, 'pub_item_456');
  });
});
