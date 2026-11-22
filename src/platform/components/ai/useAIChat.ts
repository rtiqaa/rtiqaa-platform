import { useEffect, useRef, useState } from 'react';
import { platformApi } from '../../services/api';
import type { AIConversation, AIMessage, AIUsageSummary, Course, Lesson } from '../../types';

type ChatRequest = Parameters<typeof platformApi.aiChat>[0];

/** Owns only the assistant's requests; the shared API and session stay unchanged. */
export function useAIChat(requestedCourseId = '', allowAcademicContext = true) {
  const [conversations, setConversations] = useState<AIConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [fetchingCourses, setFetchingCourses] = useState(allowAcademicContext);
  const [coursesError, setCoursesError] = useState<string | null>(null);
  const [courseRetry, setCourseRetry] = useState(0);
  const [courseDetails, setCourseDetails] = useState<{ id: string; lessons: Lesson[] } | null>(null);
  const [fetchingLessons, setFetchingLessons] = useState(false);
  const [lessonsError, setLessonsError] = useState<string | null>(null);
  const [lessonRetry, setLessonRetry] = useState(0);
  const [usageSummary, setUsageSummary] = useState<AIUsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchingHistory, setFetchingHistory] = useState(true);
  const [fetchingMessages, setFetchingMessages] = useState(false);
  const [messageLoadFailed, setMessageLoadFailed] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);
  const mounted = useRef(false);
  const activeId = useRef<string | null>(null);
  const viewVersion = useRef(0);
  const historyVersion = useRef(0);
  const usageVersion = useRef(0);
  const mutationPending = useRef(false);

  // Use the API's current user/tenant-filtered summaries, never a second RBAC
  // implementation in the browser. Unsupported roles do not request them.
  useEffect(() => {
    let cancelled = false;
    setCourses([]);
    setCoursesError(null);
    setFetchingCourses(allowAcademicContext);
    if (allowAcademicContext) {
      void platformApi.getCourses().then(res => {
        if (!res.success || !Array.isArray(res.data)) throw new Error('Missing courses');
        if (!cancelled) setCourses(res.data);
      }).catch(() => {
        if (!cancelled) setCoursesError('تعذر تحميل المقررات المتاحة. يمكنك استخدام السياق العام.');
      }).finally(() => {
        if (!cancelled) setFetchingCourses(false);
      });
    }
    return () => { cancelled = true; };
  }, [allowAcademicContext, courseRetry]);

  const courseId = allowAcademicContext && !fetchingCourses && !coursesError && courses.some(course => course.id === requestedCourseId)
    ? requestedCourseId : '';

  // List responses contain course summaries. Only the authorized detail route
  // supplies lessons (including its current publication/assignment filtering).
  useEffect(() => {
    let cancelled = false;
    setCourseDetails(null);
    setLessonsError(null);
    setFetchingLessons(Boolean(courseId));
    if (courseId) {
      void platformApi.getCourseById(courseId).then(res => {
        if (!res.success || !res.data || res.data.id !== courseId) throw new Error('Missing course details');
        if (!cancelled) setCourseDetails({ id: courseId, lessons: res.data.lessons || [] });
      }).catch(() => {
        if (!cancelled) setLessonsError('تعذر تحميل دروس المقرر. أعد المحاولة أو اختر سياقًا عامًا.');
      }).finally(() => {
        if (!cancelled) setFetchingLessons(false);
      });
    }
    return () => { cancelled = true; };
  }, [courseId, lessonRetry]);

  const lessons = courseDetails?.id === courseId ? courseDetails.lessons : [];
  const contextPending = Boolean(courseId) && (fetchingLessons || !courseDetails || courseDetails.id !== courseId);

  const loadUsage = async () => {
    const version = ++usageVersion.current;
    try {
      const res = await platformApi.getAIUsage();
      if (mounted.current && version === usageVersion.current && res.success) {
        setUsageSummary(res.data.summary);
      }
    } catch {
      // A missing optional usage summary must not prevent using the assistant.
    }
  };

  const loadMessages = async (id: string) => {
    const version = ++viewVersion.current;
    setMessages([]);
    setError(null);
    setFailedPrompt(null);
    setFetchingMessages(true);
    setMessageLoadFailed(false);
    try {
      const res = await platformApi.getAIConversation(id);
      if (!res.success || !res.data) throw new Error('Missing conversation');
      if (mounted.current && version === viewVersion.current) setMessages(res.data.messages);
    } catch {
      if (mounted.current && version === viewVersion.current) {
        setError('تعذر تحميل رسائل المحادثة. حاول مرة أخرى.');
        setMessageLoadFailed(true);
      }
    } finally {
      if (mounted.current && version === viewVersion.current) setFetchingMessages(false);
    }
  };

  const selectConversation = (id: string) => {
    if (mutationPending.current) return;
    activeId.current = id;
    setActiveConversationId(id);
    void loadMessages(id);
  };

  const loadConversations = async (selectFirst = false) => {
    const version = ++historyVersion.current;
    const originalView = viewVersion.current;
    setFetchingHistory(true);
    setHistoryError(null);
    try {
      const res = await platformApi.getAIConversations();
      if (!res.success || !res.data) throw new Error('Missing history');
      if (!mounted.current || version !== historyVersion.current) return;
      setConversations(res.data);
      // A delayed initial request must not undo an explicit "new conversation".
      if (selectFirst && res.data.length && originalView === viewVersion.current && !activeId.current) {
        selectConversation(res.data[0].id);
      }
    } catch {
      if (mounted.current && version === historyVersion.current) setHistoryError('تعذر تحميل سجل المحادثات.');
    } finally {
      if (mounted.current && version === historyVersion.current) setFetchingHistory(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void loadConversations(true);
    void loadUsage();
    return () => {
      mounted.current = false;
      viewVersion.current += 1;
      historyVersion.current += 1;
      usageVersion.current += 1;
    };
  }, []);

  const startNewChat = () => {
    if (mutationPending.current) return;
    viewVersion.current += 1;
    activeId.current = null;
    setActiveConversationId(null);
    setMessages([]);
    setFetchingMessages(false);
    setMessageLoadFailed(false);
    setError(null);
    setFailedPrompt(null);
  };

  const deleteConversation = async (id: string) => {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setDeletingId(id);
    setError(null);
    setFailedPrompt(null);
    try {
      const res = await platformApi.deleteAIConversation(id);
      if (!res.success) throw new Error('Deletion failed');
      if (!mounted.current) return;
      // Ignore any history refresh that began before this deletion.
      historyVersion.current += 1;
      setFetchingHistory(false);
      setConversations(prev => prev.filter(conversation => conversation.id !== id));
      mutationPending.current = false;
      if (activeId.current === id) startNewChat();
    } catch {
      if (mounted.current) setError('تعذر حذف المحادثة. لم يُحذف سجلها.');
    } finally {
      mutationPending.current = false;
      if (mounted.current) setDeletingId(null);
    }
  };

  const sendMessage = async (request: ChatRequest): Promise<boolean> => {
    const prompt = request.prompt.trim();
    if (!prompt || mutationPending.current || fetchingHistory || fetchingMessages || messageLoadFailed || contextPending || lessonsError) return false;
    mutationPending.current = true;
    setError(null);
    setFailedPrompt(null);
    setLoading(true);
    const version = viewVersion.current;
    const conversationId = activeId.current;
    const optimisticMessage: AIMessage = {
      id: `temp_${crypto.randomUUID()}`,
      conversationId: conversationId || 'temp',
      organizationId: '', userId: '', role: 'user', content: prompt,
      inputTokens: 0, outputTokens: 0, createdAt: new Date().toISOString(),
    };
    setMessages(prev => [...prev, optimisticMessage]);
    try {
      const res = await platformApi.aiChat({ ...request, prompt, conversationId: conversationId || undefined });
      if (!res.success || !res.data) throw new Error('لم تصل استجابة من المساعد. حاول مرة أخرى.');
      if (!mounted.current || version !== viewVersion.current) return false;
      const reply: AIMessage = {
        ...optimisticMessage, id: res.data.messageId, conversationId: res.data.conversationId,
        role: 'assistant', content: res.data.text, inputTokens: res.data.inputTokens, outputTokens: res.data.outputTokens,
      };
      setMessages(prev => [
        ...prev.filter(message => message.id !== optimisticMessage.id),
        { ...optimisticMessage, id: `u_${reply.id}`, conversationId: reply.conversationId }, reply,
      ]);
      if (!conversationId) {
        activeId.current = res.data.conversationId;
        setActiveConversationId(res.data.conversationId);
        // Keep the response on screen; a redundant detail fetch can overwrite it.
      }
      void loadConversations();
      void loadUsage();
      return true;
    } catch (err) {
      if (mounted.current && version === viewVersion.current) {
        setError(err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة الطلب الذكي.');
        setFailedPrompt(prompt);
        setMessages(prev => prev.filter(message => message.id !== optimisticMessage.id));
      }
      return false;
    } finally {
      mutationPending.current = false;
      if (mounted.current) setLoading(false);
    }
  };

  return {
    conversations, activeConversationId, messages, courses: allowAcademicContext ? courses : [], usageSummary,
    contextCourseId: courseId, fetchingCourses: allowAcademicContext && fetchingCourses, coursesError: allowAcademicContext ? coursesError : null,
    lessons, fetchingLessons: contextPending && !lessonsError, lessonsError,
    loading, fetchingHistory, fetchingMessages, messageLoadFailed, deletingId, error, historyError, failedPrompt,
    selectConversation, startNewChat, deleteConversation, sendMessage,
    retryHistory: () => loadConversations(),
    retryMessages: () => activeId.current ? loadMessages(activeId.current) : Promise.resolve(),
    retryLessons: () => setLessonRetry(value => value + 1),
    retryCourses: () => {
      setCourses([]);
      setFetchingCourses(true);
      setCourseRetry(value => value + 1);
    },
  };
}
