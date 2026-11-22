import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { it } from 'node:test';

const pagePath = new URL('../src/platform/pages/ParentDashboardPage.tsx', import.meta.url);

it('never presents fabricated student, academic, attendance, contact, assignment or SIS data as real', async () => {
  const source = await readFile(pagePath, 'utf8');

  const fabricatedProductionValues = [
    "'STD-2026-001'",
    "'الصف العاشر'",
    "'2026-2027'",
    ': 95',
    "?? 'A+'",
    '?? 98',
    '?? 22',
    '|| 3',
    '920001234',
    'واجب المصفوفات والتطبيقات الواقعية',
    '19.5 / 20',
    'بحث قوانين نيوتن وتطبيقاتها',
    "'1098765432'",
    "'2010-04-15'",
    "'سعودي'",
    "'O+'",
    "'خالد السعيد'",
    "'+966501234567'",
    "'2024-09-01'",
  ];

  for (const value of fabricatedProductionValues) {
    assert.equal(source.includes(value), false, `parent dashboard must not contain fabricated production value: ${value}`);
  }
});

it('does not claim excellent, active, verified or available status without backing data', async () => {
  const source = await readFile(pagePath, 'utf8');

  for (const unsupportedClaim of [
    'مستوى ممتاز يفوق التوقعات',
    'منتظم ونشط (ACTIVE)',
    'متاح ومفعل',
    'موثق في السجل الوطني',
    'السجل ناصع',
  ]) {
    assert.equal(source.includes(unsupportedClaim), false, `unsupported claim must be removed: ${unsupportedClaim}`);
  }
});
