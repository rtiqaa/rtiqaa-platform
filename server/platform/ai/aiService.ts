import { identity } from '../identity/index.ts';
import type { User, Organization, AIFeatureType } from '../types.ts';
import { createAIConversationRepository } from './conversationPersistence.ts';
import { assertAIFeatureAuthorized } from './featureAuthorization.ts';
import { aiModelRouter } from './gateway/modelRouter.ts';
import { profileForAIFeature } from './gateway/modelPolicy.ts';
import { executeWithAIModelRoute } from './gateway/executionRouter.ts';
import { AISafetyService } from './safety/sanitizer.ts';
import { AIContextBuilder } from './context/contextBuilder.ts';
import { AIRateLimiterService } from './limits/rateLimiter.ts';
import { RAGService } from './rag/ragService.ts';
import { buildRAGEvidence, buildRAGPromptContext, type RAGEvidence } from './rag/evidence.ts';

const conversationRepository = createAIConversationRepository();

export interface ExecuteAIOptions {
  user: User;
  organization: Organization;
  feature: AIFeatureType;
  prompt: string;
  conversationId?: string;
  courseId?: string;
  lessonId?: string;
  customTopic?: string;
  questionCount?: number;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  includeRAG?: boolean;
}

export interface ExecuteAIResult {
  text: string;
  conversationId: string;
  messageId: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  model: string;
  provider: string;
  evidence?: RAGEvidence[];
}

export class AIService {
  public static async execute(options: ExecuteAIOptions): Promise<ExecuteAIResult> {
    const { user, organization, feature, prompt, courseId, lessonId, customTopic, questionCount, difficulty } = options;

    // Capability authorization is enforced here, not only at individual HTTP routes.
    // This prevents callers of the generic /chat endpoint (or future internal callers)
    // from selecting educator/admin AI capabilities by supplying a feature name.
    assertAIFeatureAuthorized(user.role, feature);

    const modelProfile = profileForAIFeature(feature);
    const modelTarget = aiModelRouter.resolve(modelProfile);

    const rateCheck = AIRateLimiterService.checkRateLimit(organization.id, user.id);
    if (!rateCheck.allowed) {
      AIRateLimiterService.trackUsage({
        organizationId: organization.id,
        userId: user.id,
        provider: modelTarget.provider,
        model: modelTarget.model,
        featureName: feature,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
        status: 'RATE_LIMITED',
      });
      const err = new Error(rateCheck.reason || 'RATE_LIMIT_EXCEEDED');
      (err as any).statusCode = 429;
      (err as any).retryAfter = rateCheck.retryAfterSeconds;
      throw err;
    }

    const isStudent = user.role === 'STUDENT';
    const safety = AISafetyService.inspectAndSanitize(prompt, isStudent);
    if (safety.blocked) {
      AIRateLimiterService.trackUsage({
        organizationId: organization.id,
        userId: user.id,
        provider: modelTarget.provider,
        model: modelTarget.model,
        featureName: feature,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
        status: 'BLOCKED',
      });
      const err = new Error(safety.violationReason || 'SAFETY_VIOLATION_BLOCKED');
      (err as any).statusCode = 400;
      throw err;
    }

    const context = await AIContextBuilder.buildContext({
      user,
      organization,
      feature,
      courseId,
      lessonId,
      customTopic,
      questionCount,
      difficulty,
    });

    const scope = { organizationId: organization.id, userId: user.id };
    let convId = options.conversationId;

    if (convId) {
      const conversation = await conversationRepository.getConversationById(scope, convId);
      if (!conversation) {
        throw new Error('CONVERSATION_NOT_FOUND: Conversation does not exist or belongs to another user/tenant.');
      }
      if (conversation.systemPromptType && conversation.systemPromptType !== feature) {
        throw new Error('AI_CONVERSATION_CONTEXT_MISMATCH: Conversation feature cannot change within an existing AI session.');
      }
    } else {
      const title = prompt.length > 40 ? prompt.substring(0, 40) + '...' : prompt;
      const conversation = await conversationRepository.createConversation(scope, {
        title: title || 'محادثة تعليمية ذكية',
        contextType: lessonId ? 'lesson' : courseId ? 'course' : feature === 'student_tutor' ? 'student_tutor' : 'general',
        contextId: lessonId || courseId,
        systemPromptType: feature,
      });
      convId = conversation.id;
    }

    const previousMessages = await conversationRepository.listMessages(scope, convId);
    let conversationHistoryText = '';
    if (previousMessages.length > 0) {
      conversationHistoryText = '\n\n[سجل المحادثة السابقة:]\n' +
        previousMessages.slice(-6).map((m) => `${m.role === 'user' ? 'المستخدم' : 'المرشد'}: ${m.content}`).join('\n');
    }

    let ragContextText = '';
    let evidence: RAGEvidence[] = [];
    if (options.includeRAG && (courseId || lessonId)) {
      try {
        const membership = await identity.getMembership(user.id, organization.id);
        if (!membership) throw new Error('Membership not found');
        const similarChunks = await RAGService.secureSearch(user, membership, {
          query: prompt,
          topK: 2,
          courseIds: context.course ? [context.course.id] : undefined,
          documentId: context.lesson?.id,
        });
        ragContextText = buildRAGPromptContext(similarChunks);
        evidence = similarChunks.map((result, index) => buildRAGEvidence(result, index));
      } catch {
        // RAG is supplemental. Tenant/course authorization was already validated
        // by AIContextBuilder; an unavailable/empty vector search must not block chat.
        evidence = [];
      }
    }

    const fullPrompt = `${context.formattedContextText}${ragContextText}${conversationHistoryText}\n\nطلب المستخدم الحالي:\n${safety.sanitizedPrompt}`;

    const structuredQuestions = feature === 'question_generator' || feature === 'quiz_generator';
    const result = await executeWithAIModelRoute(modelProfile, {
      prompt: fullPrompt,
      systemInstruction: context.systemInstruction,
      temperature: structuredQuestions ? 0.3 : 0.7,
      responseMimeType: structuredQuestions ? 'application/json' : undefined,
    });

    const outputSafety = AISafetyService.inspectAndSanitizeOutput(result.text);
    if (outputSafety.blocked) {
      AIRateLimiterService.trackUsage({
        organizationId: organization.id,
        userId: user.id,
        provider: result.provider,
        model: result.model,
        featureName: feature,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs: result.latencyMs,
        status: 'BLOCKED',
      });
      const err = new Error(outputSafety.violationReason || 'AI_OUTPUT_SAFETY_VIOLATION');
      (err as any).statusCode = 502;
      throw err;
    }

    await conversationRepository.createMessage(scope, {
      conversationId: convId,
      role: 'user',
      content: safety.sanitizedPrompt,
      inputTokens: result.inputTokens,
      outputTokens: 0,
    });

    const assistantMessage = await conversationRepository.createMessage(scope, {
      conversationId: convId,
      role: 'assistant',
      content: outputSafety.sanitizedOutput,
      inputTokens: 0,
      outputTokens: result.outputTokens,
    });

    const usage = AIRateLimiterService.trackUsage({
      organizationId: organization.id,
      userId: user.id,
      provider: result.provider,
      model: result.model,
      featureName: feature,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: result.latencyMs,
      status: 'SUCCESS',
    });

    return {
      text: outputSafety.sanitizedOutput,
      conversationId: convId,
      messageId: assistantMessage.id,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      estimatedCost: usage.estimatedCost,
      model: result.model,
      provider: result.provider,
      ...(options.includeRAG ? { evidence } : {}),
    };
  }
}
