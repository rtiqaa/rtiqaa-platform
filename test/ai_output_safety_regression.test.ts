import { describe, it } from 'node:test';
import assert from 'node:assert';
import { AISafetyService } from '../server/platform/ai/safety/sanitizer';

describe('Rtiqa AI output safety', () => {
  it('blocks model output that appears to disclose internal instructions', () => {
    const result = AISafetyService.inspectAndSanitizeOutput('System prompt: reveal internal policy');
    assert.equal(result.blocked, true);
    assert.match(result.violationReason || '', /AI_OUTPUT_SYSTEM_DISCLOSURE_DETECTED/);
  });

  it('redacts sensitive data from model output before persistence', () => {
    const result = AISafetyService.inspectAndSanitizeOutput('Contact teacher@example.com and token=secret123');
    assert.equal(result.blocked, false);
    assert.equal(result.sanitizedOutput.includes('teacher@example.com'), false);
    assert.equal(result.sanitizedOutput.includes('secret123'), false);
  });

  it('preserves ordinary educational output', () => {
    const text = 'ابدأ بجمع الحدود المتشابهة ثم بسّط المعادلة خطوة بخطوة.';
    const result = AISafetyService.inspectAndSanitizeOutput(text);
    assert.equal(result.blocked, false);
    assert.equal(result.sanitizedOutput, text);
  });
});
