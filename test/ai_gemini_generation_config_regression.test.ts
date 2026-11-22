import { describe, it } from 'node:test';
import assert from 'node:assert';
import { buildGeminiGenerationConfig } from '../server/platform/ai/gateway/geminiProvider';

describe('Gemini generation configuration', () => {
  it('omits temperature for every Gemini 3 generation model', () => {
    const config = buildGeminiGenerationConfig('gemini-3.1-pro-preview', {
      prompt: 'Explain gravity',
      temperature: 0.7,
    });

    assert.equal('temperature' in config, false);
  });

  it('preserves temperature for pre-Gemini-3 models', () => {
    const config = buildGeminiGenerationConfig('gemini-2.5-flash', {
      prompt: 'Explain gravity',
      temperature: 0.7,
    });

    assert.equal(config.temperature, 0.7);
  });
});
