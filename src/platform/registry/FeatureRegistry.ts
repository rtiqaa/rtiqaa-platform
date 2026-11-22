import React from 'react';
import type { PlatformPage, UserRole } from '../types.ts';
import { INSTITUTIONAL_PAGES, PERSONAL_ONLY_VISION_PAGES, PUBLIC_PAGES, isRouteAllowedForRole } from '../router/platformRouter.ts';
import {
  LayoutDashboard,
  Users,
  BookOpen,
  BookOpenCheck,
  GraduationCap,
  ClipboardCheck,
  Award,
  FileText,
  Settings,
  Layers,
  UserCheck,
  Gamepad2,
  Trophy,
  Medal,
  Sparkles,
  Bot,
  BrainCircuit,
  MessageSquare,
  Users2,
  PenTool,
  Building2,
  Briefcase,
  Globe2,
  CreditCard,
  ShoppingBag,
  UserCircle,
  HelpCircle,
  Activity,
  ShieldCheck,
  Target,
  Rocket,
  Compass,
} from 'lucide-react';

export type FeatureStatus = 'LIVE' | 'PREVIEW' | 'PLANNED' | 'MAINTENANCE';

export type FeatureCategory =
  | 'CORE'
  | 'LEARNING'
  | 'GAMES'
  | 'COMPETITIONS'
  | 'AI'
  | 'CERTIFICATES'
  | 'COMMUNITY'
  | 'CREATORS'
  | 'INSTITUTIONS'
  | 'GLOBAL'
  | 'SERVICES'
  | 'ACCOUNT'
  | 'SUPPORT'
  | 'ADMIN';

export interface ServiceCapability {
  title: { ar: string; en: string };
  description: { ar: string; en: string };
  status: FeatureStatus;
}

export type FeatureAudience = 'PUBLIC' | 'PERSONAL' | 'INSTITUTIONAL' | 'PLATFORM_ADMIN';

export interface FeatureDefinition {
  id: PlatformPage;
  path: string;
  audience: FeatureAudience;
  dependencies: PlatformPage[];
  requiresId?: boolean;
  label: { ar: string; en: string };
  summary: { ar: string; en: string };
  icon: React.ComponentType<{ className?: string }>;
  status: FeatureStatus;
  category: FeatureCategory;
  roles?: UserRole[];
  badge?: { ar: string; en: string; variant?: 'emerald' | 'amber' | 'indigo' | 'purple' };
  capabilities?: ServiceCapability[];
}

export const FEATURE_CATEGORIES: Record<FeatureCategory, { label: { ar: string; en: string }; order: number; icon: React.ComponentType<{ className?: string }> }> = {
  CORE: { label: { ar: 'الرئيسية والمساحة العامة', en: 'Core & Hub' }, order: 0, icon: LayoutDashboard },
  LEARNING: { label: { ar: 'التعلم المستمر والمسارات', en: 'Continuous Learning' }, order: 1, icon: Target },
  GAMES: { label: { ar: 'الألعاب والتحديات الذكية', en: 'Games & Challenges' }, order: 2, icon: Gamepad2 },
  COMPETITIONS: { label: { ar: 'المسابقات والبطولات الدولية', en: 'Competitions & Tournaments' }, order: 3, icon: Trophy },
  AI: { label: { ar: 'الذكاء الاصطناعي التكيفي', en: 'Adaptive AI Services' }, order: 4, icon: Sparkles },
  CERTIFICATES: { label: { ar: 'الشهادات والاعتمادات والمهارات', en: 'Certificates & Skills' }, order: 5, icon: Award },
  COMMUNITY: { label: { ar: 'المجتمع والتعاون التعليمي', en: 'Learning Community' }, order: 6, icon: MessageSquare },
  CREATORS: { label: { ar: 'استوديو وصناع المحتوى', en: 'Content Creator Studio' }, order: 7, icon: PenTool },
  INSTITUTIONS: { label: { ar: 'المنظومة المؤسسية والأكاديمية', en: 'Institutional Academy' }, order: 8, icon: Building2 },
  GLOBAL: { label: { ar: 'المناهج والمكتبة العالمية', en: 'Global Curricula & Library' }, order: 9, icon: Globe2 },
  SERVICES: { label: { ar: 'الخدمات والاشتراكات', en: 'Plans & Services' }, order: 10, icon: CreditCard },
  ACCOUNT: { label: { ar: 'الحساب والملف الشخصي', en: 'User Account & Profile' }, order: 11, icon: UserCircle },
  SUPPORT: { label: { ar: 'الدعم الفني والتشغيل', en: 'Support & Ops' }, order: 12, icon: HelpCircle },
  ADMIN: { label: { ar: 'إدارة المنصة العالمية', en: 'Global Platform Admin' }, order: 13, icon: ShieldCheck },
};

type FeatureEntry = Omit<FeatureDefinition, 'path' | 'audience' | 'dependencies'>;
const FEATURE_ENTRIES: FeatureEntry[] = [
  {
    id: 'service-directory',
    label: { ar: 'دليل خدمات رتقاء', en: 'Rtiqa Service Directory' },
    summary: { ar: 'خريطة موحدة للخدمات الموجودة والمخططة مع حالة كل خدمة وحدود الوصول إليها.', en: 'A map of existing and planned services with clear access and delivery statuses.' },
    icon: Compass,
    status: 'LIVE',
    category: 'CORE',
  },
  // --- 1. CORE & INSTITUTIONAL (Live Foundation) ---
  {
    id: 'dashboard',
    label: { ar: 'لوحة التحكم المؤسسية', en: 'Institution Dashboard' },
    summary: {
      ar: 'لوحة القيادة المخصصة لمسؤولي المدارس والمعلمين والطلاب وأولياء الأمور لإدارة العمليات الأكاديمية.',
      en: 'Central operational dashboard tailored for school administrators, teachers, students, and parents.'
    },
    icon: LayoutDashboard,
    status: 'LIVE',
    category: 'CORE',
    roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  },
  {
    id: 'personal',
    label: { ar: 'المساحة الشخصية للمتعلم', en: 'Personal Learning Space' },
    summary: {
      ar: 'المساحة المستقلة لكل متعلم لمتابعة دراسته الذاتية والدروس المستمرة وسجل التقدم دون اشتراط مدرسة.',
      en: 'Independent personal workspace for self-paced learning, resume journeys, and progress tracking.'
    },
    icon: Compass,
    status: 'LIVE',
    category: 'CORE',
  },
  {
    id: 'parent-portal',
    label: { ar: 'بوابة مستقلة لأولياء الأمور', en: 'Standalone Parent Portal' },
    summary: {
      ar: 'بوابة مستقلة مخططة؛ توجد حاليًا لوحة متابعة لولي الأمر ضمن المؤسسة بحسب العضوية والصلاحيات.',
      en: 'Standalone portal planned; the existing institution dashboard already supports authorized parent follow-up.'
    },
    icon: Users2,
    status: 'PLANNED',
    category: 'CORE',
    roles: ['PARENT', 'SUPER_ADMIN'],
    badge: { ar: 'معاينة', en: 'PREVIEW', variant: 'amber' },
  },

  // --- 2. LEARNING (Individual Learning Journey) ---
  {
    id: 'catalog',
    label: { ar: 'الفهرس التعليمي العام', en: 'Public Learning Catalog' },
    summary: {
      ar: 'كتالوج مفتوح للدروس والمواد المنشورة عالمياً يتيح التعلم الحر والتقييم الذاتي لجميع الدارسين.',
      en: 'Open public catalog for global verified educational lessons, interactive practice, and self-study.'
    },
    icon: BookOpen,
    status: 'LIVE',
    category: 'LEARNING',
  },
  {
    id: 'learning-paths',
    label: { ar: 'المسارات التعليمية التخصصية', en: 'Learning Paths' },
    summary: {
      ar: 'مسارات تعليمية مهيكلة وموجهة بالأهداف تبدأ من التأسيس حتى الإتقان في مختلف العلوم والمهارات.',
      en: 'Goal-driven structured learning tracks guiding learners from foundational knowledge to mastery.'
    },
    icon: Target,
    status: 'PLANNED',
    category: 'LEARNING',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
    capabilities: [
      {
        title: { ar: 'مسارات تخصصية متدرجة', en: 'Progressive Specialization Tracks' },
        description: { ar: 'تحديد مسارات التعلم وفق المستوى العمري والتخصص والاهتمامات.', en: 'Custom tracks aligned with age levels, majors, and career interests.' },
        status: 'PLANNED',
      },
      {
        title: { ar: 'معالم الإنجاز الذاتي', en: 'Milestone Progress Tracker' },
        description: { ar: 'متابعة خطية وذكية لكل مرحلة ضمن المسار مع اختبارات إتقان مرحلية.', en: 'Visual milestone tracking with adaptive stage mastery assessments.' },
        status: 'PLANNED',
      },
    ],
  },
  {
    id: 'skills-portfolio',
    label: { ar: 'سجل المهارات والكفاءات', en: 'Skills & Competencies Portfolio' },
    summary: {
      ar: 'سجل شامل للمهارات المكتسبة والأدلة المعرفية المرتبطة بكل درس وتدريب تم إنجازه.',
      en: 'Comprehensive skills taxonomy evidencing demonstrated competencies across completed lessons.'
    },
    icon: Briefcase,
    status: 'PLANNED',
    category: 'LEARNING',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },

  {
    id: 'lifelong-learning',
    label: { ar: 'التعلم مدى الحياة ومحو الأمية', en: 'Lifelong Learning & Literacy' },
    summary: { ar: 'مسارات تعليم الكبار ومحو الأمية والتعلم المستمر؛ رؤية مقترحة لم تُنفذ كبرنامج مستقل.', en: 'Proposed adult literacy and lifelong-learning journeys; no standalone program is operational yet.' },
    icon: BookOpen,
    status: 'PLANNED',
    category: 'LEARNING',
  },

  {
    id: 'offline-learning',
    label: { ar: 'التعلم دون اتصال والمزامنة', en: 'Offline Learning & Sync' },
    summary: { ar: 'تصور لتنزيل محتوى مؤهل ومزامنة تقدمه مع معالجة التعارض وسحب الصلاحية؛ لا توجد مزامنة دون اتصال حاليًا.', en: 'Planned eligible-content downloads and conflict-aware progress sync; offline data synchronization is not implemented.' },
    icon: BookOpenCheck,
    status: 'PLANNED',
    category: 'LEARNING',
  },

  {
    id: 'learning-analytics',
    label: { ar: 'تحليلات تقدم التعلم', en: 'Learning Progress Analytics' },
    summary: { ar: 'تحليلات مستقبلية لتقدم المتعلم وجودة التعلم عبر السياقات؛ تختلف عن سجل الدرجات المؤسسي الموجود.', en: 'Planned cross-context learning insights, distinct from the existing institutional gradebook.' },
    icon: Activity,
    status: 'PLANNED',
    category: 'LEARNING',
  },

  // --- 3. GAMES (Gamified Learning) ---
  {
    id: 'game-center',
    label: { ar: 'مركز الألعاب التعليمية', en: 'Educational Game Center' },
    summary: {
      ar: 'بيئة تعليمية تفاعلية تمزج بين المناهج العلمية والألعاب التنافسية لتعزيز الحفظ والفهم السريع.',
      en: 'Interactive game hub combining pedagogical rigor with engaging mechanics for deeper retention.'
    },
    icon: Gamepad2,
    status: 'PLANNED',
    category: 'GAMES',
    badge: { ar: 'قيد التطوير', en: 'WIP', variant: 'purple' },
    capabilities: [
      {
        title: { ar: 'ألعاب الذكاء والمعرفة', en: 'Trivia & Cognitive Quests' },
        description: { ar: 'ألعاب أسئلة تفاعلية ومحطات معرفية تناسب مختلف الأعمار.', en: 'Timed trivia, logic challenges, and interactive knowledge quests.' },
        status: 'PLANNED',
      },
      {
        title: { ar: 'مبارزات علمية فردية وجماعية', en: '1v1 & Group Showdowns' },
        description: { ar: 'مبارزات حية في الرياضيات واللغات والعلوم مع متعلمين حول العالم.', en: 'Real-time educational duels in mathematics, languages, and sciences.' },
        status: 'PLANNED',
      },
    ],
  },
  {
    id: 'challenges',
    label: { ar: 'التحديات والمهام اليومية', en: 'Daily Quests & Streaks' },
    summary: {
      ar: 'مهام يومية وأسبوعية تحفز الاستمرارية وتمنح نقاط الخبرة (XP) وشارات التميز.',
      en: 'Daily and weekly quests encouraging consistent learning habits through XP and reward streaks.'
    },
    icon: Rocket,
    status: 'PLANNED',
    category: 'GAMES',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },
  {
    id: 'leaderboards',
    label: { ar: 'لوحات الترتيب والتصنيف', en: 'Global Leaderboards' },
    summary: {
      ar: 'لوحات تصنيف دورية على مستوى المدرسة، الدولة، والعالم لتشجيع التنافس الإيجابي.',
      en: 'School, national, and global leaderboards celebrating student dedication and mastery.'
    },
    icon: Medal,
    status: 'PLANNED',
    category: 'GAMES',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },

  // --- 4. COMPETITIONS & TOURNAMENTS ---
  {
    id: 'competitions',
    label: { ar: 'المسابقات والبطولات التعليمية', en: 'Educational Competitions' },
    summary: {
      ar: 'منظومة بطولات دورية بين الطلاب والمدارس والجامعات بجولات ومراحل تصفيات معتمدة.',
      en: 'Scheduled competitive academic championships for schools and universities with structured rounds.'
    },
    icon: Trophy,
    status: 'PLANNED',
    category: 'COMPETITIONS',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'purple' },
    capabilities: [
      {
        title: { ar: 'أولمبياد العلوم والرياضيات', en: 'Science & Math Olympiads' },
        description: { ar: 'مسابقات رسمية تحت إشراف نخبة من التربويين بجوائز وشهادات تميز.', en: 'Standardized academic competitions with recognized badges and prizes.' },
        status: 'PLANNED',
      },
      {
        title: { ar: 'منافسات المدارس المجمعة', en: 'Interschool Tournaments' },
        description: { ar: 'بطولات تنافسية بين المؤسسات التعليمية لحصد كأس المعرفة.', en: 'Institutional matches fostering school spirit and intellectual rigor.' },
        status: 'PLANNED',
      },
    ],
  },
  {
    id: 'tournaments',
    label: { ar: 'البطولات الدولية الكبرى', en: 'Global Grand Championships' },
    summary: {
      ar: 'بطولات تعليمية عالمية مقترحة؛ لم تُعلن بعد الدول المشاركة أو المواعيد أو الجوائز.',
      en: 'Proposed global academic championships; no participating countries, events, or prizes have been announced.'
    },
    icon: Globe2,
    status: 'PLANNED',
    category: 'COMPETITIONS',
    badge: { ar: 'قيد التخطيط', en: 'PLANNED', variant: 'purple' },
  },

  // --- 5. ARTIFICIAL INTELLIGENCE ---
  {
    id: 'ai-assistant',
    label: { ar: 'مساعد ارتقاء الذكي (AI Assistant)', en: 'Rtiqa AI Assistant' },
    summary: {
      ar: 'محرك محادثة ذكي متعدد النماذج يساعد في صياغة الدروس والإجابة عن الاستفسارات الأكاديمية.',
      en: 'Multi-model conversational AI engine aiding in lesson planning, contextual Q&A, and study guidance.'
    },
    icon: Sparkles,
    status: 'LIVE',
    category: 'AI',
    badge: { ar: 'نشط', en: 'ACTIVE', variant: 'emerald' },
  },
  {
    id: 'smart-tutor',
    label: { ar: 'المعلم الذكي والتدريب التكيفي', en: 'Adaptive Smart Tutor' },
    summary: {
      ar: 'معلم خصوصي ذكي يحلل نقاط القوة والضعف لدى الطالب ويقدم شروحاً مخصصة وتدريبات متدرجة الصعوبة.',
      en: 'AI personalized tutor diagnosing learning gaps and generating dynamic explanations with tiered practice.'
    },
    icon: BrainCircuit,
    status: 'PLANNED',
    category: 'AI',
    badge: { ar: 'معاينة تجريبية', en: 'PREVIEW', variant: 'amber' },
  },
  {
    id: 'content-creator-ai',
    label: { ar: 'مساعد المعلم لتوليد المحتوى', en: 'Teacher AI Content Generator' },
    summary: {
      ar: 'أدوات ذكية للمعلمين لصياغة خطط الدروس والأنشطة والأسئلة التدريبية والواجبات بضغطة زر.',
      en: 'Generative AI tools empowering educators to draft curriculum-aligned lesson plans and quiz questions.'
    },
    icon: Bot,
    status: 'PLANNED',
    category: 'AI',
    roles: ['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'],
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },

  // --- 6. CERTIFICATES & SKILLS ---
  {
    id: 'certificates',
    label: { ar: 'الشهادات المعتمدة والتحقق', en: 'Certified Credentials' },
    summary: {
      ar: 'إصدار شهادات رقمية قابلة للتحقق مخطط للمستقبل، ولا توجد خدمة إصدار معتمدة بعد.',
      en: 'Planned verifiable digital credentials; no accredited certificate issuing service is available yet.'
    },
    icon: Award,
    status: 'PLANNED',
    category: 'CERTIFICATES',
    badge: { ar: 'قيد التطوير', en: 'WIP', variant: 'purple' },
  },
  {
    id: 'badges',
    label: { ar: 'الشارات الرقمية المعيارية', en: 'Open Digital Badges' },
    summary: {
      ar: 'شارات إنجاز متوافقة مع المعايير العالمية (Open Badges) تبرز المهارات الدقيقة المكتسبة.',
      en: 'Standardized micro-credential badges evidencing specific validated skills and milestones.'
    },
    icon: ShieldCheck,
    status: 'PLANNED',
    category: 'CERTIFICATES',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },

  // --- 7. COMMUNITY & COLLABORATION ---
  {
    id: 'community',
    label: { ar: 'المجتمع والنقاشات المعرفية', en: 'Community Discussions' },
    summary: {
      ar: 'منتديات أكاديمية آمنة ومراقبة تربوياً لتبادل المعرفة وطرح الأسئلة ومناقشة الحلول.',
      en: 'Moderated safe academic forums for sharing knowledge, answering peer queries, and collaborative inquiry.'
    },
    icon: MessageSquare,
    status: 'PLANNED',
    category: 'COMMUNITY',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },
  {
    id: 'study-groups',
    label: { ar: 'مجموعات التعلم التفاعلية', en: 'Collaborative Study Groups' },
    summary: {
      ar: 'غرف دراسية افتراضية تتيح للطلاب التعاون في حل المسائل وإعداد المشروعات المشتركة بأمان تام.',
      en: 'Secure collaborative virtual study rooms for peer learning, project teamwork, and group revision.'
    },
    icon: Users2,
    status: 'PLANNED',
    category: 'COMMUNITY',
    badge: { ar: 'قيد التخطيط', en: 'PLANNED', variant: 'purple' },
  },

  // --- 8. CONTENT CREATOR STUDIO ---
  {
    id: 'content-studio',
    label: { ar: 'استوديو صناع المحتوى التعليمي', en: 'Content Creator Studio' },
    summary: {
      ar: 'بيئة متكاملة للمؤلفين والمعلمين لكتابة الدروس وتجهيز التراخيص والمراجعة التحريرية للنشر العام.',
      en: 'Authoring hub for educators to create rich lessons, manage versioning, rights licenses, and public review.'
    },
    icon: PenTool,
    status: 'PLANNED',
    category: 'CREATORS',
    roles: ['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'],
    badge: { ar: 'معاينة', en: 'PREVIEW', variant: 'amber' },
  },

  // --- 9. INSTITUTIONAL & ACADEMIC CORE (Live Operations) ---
  {
    id: 'courses',
    label: { ar: 'المقررات والمناهج', en: 'Institutional Courses' },
    summary: { ar: 'إدارة المناهج والوحدات والدروس المعتمدة داخل المؤسسة.', en: 'School curriculum, course units, and instructional lessons.' },
    icon: BookOpen,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER', 'STUDENT'],
  },
  {
    id: 'lessons',
    label: { ar: 'الدروس والوحدات', en: 'Lessons & Units' },
    summary: { ar: 'إدارة دروس ووحدات المقررات داخل المؤسسة.', en: 'Existing institutional lessons and course units.' },
    icon: FileText,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  },
  {
    id: 'assignments',
    label: { ar: 'الواجبات والتكليفات', en: 'Assignments' },
    summary: { ar: 'تسليم وتقييم الواجبات والمرفقات الدراسية للطلاب.', en: 'Student assignment submissions, teacher grading, and feedback.' },
    icon: ClipboardCheck,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER', 'STUDENT'],
  },
  {
    id: 'quizzes',
    label: { ar: 'الاختبارات الإلكترونية', en: 'Assessments & Quizzes' },
    summary: { ar: 'إعداد الاختبارات المحوسبة والتقييم الآلي المباشر للطلاب.', en: 'Online timed assessments, question banks, and automated grading.' },
    icon: ClipboardCheck,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER', 'STUDENT'],
  },
  {
    id: 'gradebook',
    label: { ar: 'سجل الدرجات الشامل', en: 'Gradebook & SIS Matrix' },
    summary: { ar: 'رصد درجات الطلاب ومعدلات الفصول وتصدير التقارير الرسمية.', en: 'Comprehensive student grade recording, class averages, and exportable reports.' },
    icon: Award,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  },
  {
    id: 'attendance',
    label: { ar: 'الحضور والغياب اليومي', en: 'Attendance Tracking' },
    summary: { ar: 'تسجيل وتوثيق حضور وغياب وتأخر الطلاب وإشعار أولياء الأمور.', en: 'Daily student attendance tracking, session notes, and parent notifications.' },
    icon: GraduationCap,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  },
  {
    id: 'students',
    label: { ar: 'شؤون الطلاب وسجل SIS', en: 'Student Affairs & SIS' },
    summary: { ar: 'ملفات الطلاب، التسكين الصفي، سجل السلوك، ورموز الربط الأبوي.', en: 'Student lifecycle, classroom placement, behavioral incidents, and parent link tokens.' },
    icon: UserCheck,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER'],
  },
  {
    id: 'academic',
    label: { ar: 'الهيكل الأكاديمي والصفوف', en: 'Academic Structure' },
    summary: { ar: 'إدارة السنوات الدراسية، الفصول، المراحل، والشعب المدرسية.', en: 'Academic years, terms, grade levels, and classroom management.' },
    icon: Layers,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN'],
  },
  {
    id: 'settings',
    label: { ar: 'إعدادات المؤسسة وسجل الأمان', en: 'Institution Settings & Security' },
    summary: { ar: 'بيانات المدرسة، الشعار، سياسات القبول وسجلات التدقيق الأمني.', en: 'Organization metadata, branding, admission policies, and audit logging.' },
    icon: Settings,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    roles: ['ORG_ADMIN', 'SUPER_ADMIN'],
  },
  {
    id: 'institutions',
    label: { ar: 'دليل المؤسسات والجامعات', en: 'Institutions Directory' },
    summary: { ar: 'دليل مخطط للمدارس والجامعات والمعاهد المشاركة، ولم يبدأ تشغيل خدمة بحث عامة عن المؤسسات بعد.', en: 'Planned directory for participating schools, universities, and institutes; public institution search is not operational yet.' },
    icon: Building2,
    status: 'PLANNED',
    category: 'INSTITUTIONS',
    badge: { ar: 'دليل عام', en: 'DIRECTORY', variant: 'indigo' },
  },
  {
    id: 'corporate-training',
    label: { ar: 'تدريب الشركات والمهنيين', en: 'Corporate Training' },
    summary: { ar: 'حلول تدريبية مؤسسية لرفع كفاءة موظفي الشركات والجهات الحكومية.', en: 'Enterprise learning solutions for workforce upskilling and professional development.' },
    icon: Briefcase,
    status: 'PLANNED',
    category: 'INSTITUTIONS',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },

  {
    id: 'university-programs',
    label: { ar: 'البرامج الجامعية والسجل الأكاديمي', en: 'University Programs & Records' },
    summary: { ar: 'برامج وتخصصات وساعات ومتطلبات سابقة وتسجيل وتخرج للجامعات والكليات؛ مسار جامعي موسع قيد التخطيط.', en: 'Planned university/college programs, credits, prerequisites, enrollment and graduation; not a completed university SIS.' },
    icon: GraduationCap,
    status: 'PLANNED',
    category: 'INSTITUTIONS',
  },

  {
    id: 'institution-timetables',
    label: { ar: 'الجداول وحجز الموارد', en: 'Timetables & Resource Booking' },
    summary: { ar: 'تخطيط جداول المعلمين والمجموعات والمرافق وكشف التعارضات؛ لم تُعتمد رحلة تشغيلية بعد.', en: 'Planned teacher, cohort and facility scheduling with collision checks; no operational scheduler is claimed.' },
    icon: Layers,
    status: 'PLANNED',
    category: 'INSTITUTIONS',
  },

  {
    id: 'institution-operations',
    label: { ar: 'خدمات المؤسسة الموسعة', en: 'Extended Institution Operations' },
    summary: { ar: 'تصورات منفصلة للرسوم والموارد البشرية والمخزون والنقل حسب الحاجة والاعتماد؛ ليست وظائف تشغيلية بعد.', en: 'Potential separate fee, HR, inventory and campus transport modules; none are claimed operational.' },
    icon: Settings,
    status: 'PLANNED',
    category: 'INSTITUTIONS',
  },

  // --- 10. GLOBAL CURRICULA & LIBRARY ---
  {
    id: 'library',
    label: { ar: 'المكتبة الرقمية المؤسسية', en: 'Institutional Digital Library' },
    summary: { ar: 'مكتبة رقمية موجودة للمؤسسات المصرح لها؛ المحتوى التعليمي العام يُعرض عبر الفهرس المنفصل.', en: 'Existing digital library for authorized institution members; public learning content is exposed through the separate catalog.' },
    icon: BookOpenCheck,
    status: 'LIVE',
    category: 'GLOBAL',
  },
  {
    id: 'global-curricula',
    label: { ar: 'مستكشف المناهج العالمية', en: 'Global Curricula Explorer' },
    summary: { ar: 'استكشاف ومقارنة المناهج التعليمية الدولية (العربية، البريطانية، الأمريكية، وغيرها).', en: 'Cross-national curriculum matrix aligning international educational frameworks.' },
    icon: Globe2,
    status: 'PLANNED',
    category: 'GLOBAL',
    badge: { ar: 'معاينة', en: 'PREVIEW', variant: 'amber' },
  },

  // --- 11. PLANS, BILLING & STORE ---
  {
    id: 'subscriptions',
    label: { ar: 'الخطط والباقات والترقيات', en: 'Plans & Subscriptions' },
    summary: { ar: 'تصور مستقبلي لخطط الأفراد والمؤسسات؛ لم تُعتمد أسعار أو مزايا مدفوعة بعد.', en: 'Future subscription concepts for learners and institutions; no prices or paid entitlements are approved.' },
    icon: CreditCard,
    status: 'PLANNED',
    category: 'SERVICES',
    badge: { ar: 'الباقات', en: 'TIERS', variant: 'emerald' },
  },
  {
    id: 'store',
    label: { ar: 'المتجر التعليمي ومستلزمات التعلم', en: 'Educational Store' },
    summary: { ar: 'متجر يضم الأدوات المعرفية والكتب والمعدات العلمية الداعمة للمناهج.', en: 'Marketplace for learning kits, hardware tools, and verified textbook materials.' },
    icon: ShoppingBag,
    status: 'PLANNED',
    category: 'SERVICES',
    badge: { ar: 'قريباً', en: 'SOON', variant: 'indigo' },
  },

  {
    id: 'integrations',
    label: { ar: 'التكاملات والاستيراد والتصدير', en: 'Integrations, Import & Export' },
    summary: { ar: 'عقود تكامل مؤسسي وتبادل بيانات مأذون مع الأنظمة الخارجية؛ واجهات الإدارة المتقدمة لم تُنفذ بعد.', en: 'Planned authorized institutional data exchange and external integrations; advanced administration is not live.' },
    icon: Globe2,
    status: 'PLANNED',
    category: 'SERVICES',
  },

  // --- 12. USER ACCOUNT & PROFILE ---
  {
    id: 'user-profile',
    label: { ar: 'الملف الشخصي والاهتمامات', en: 'Personal Profile & Settings' },
    summary: { ar: 'إدارة الهوية الشخصية، صورة الحساب، التفضيلات اللغوية، وخيارات الخصوصية.', en: 'Manage learner identity, credentials, locale preferences, and privacy controls.' },
    icon: UserCircle,
    status: 'LIVE',
    category: 'ACCOUNT',
    badge: { ar: 'حسابي', en: 'MY PROFILE', variant: 'emerald' },
  },
  {
    id: 'achievements',
    label: { ar: 'لوحة الأوسمة والإنجازات', en: 'Achievements & Milestones' },
    summary: { ar: 'عرض كافة الأوسمة والنقاط والشهادات المكتسبة وتاريخ التعلم الشخصي.', en: 'Showcase of earned badges, cumulative learning milestones, and course certificates.' },
    icon: Trophy,
    status: 'PLANNED',
    category: 'ACCOUNT',
    badge: { ar: 'إنجازاتي', en: 'HONORS', variant: 'amber' },
  },

  {
    id: 'family-safety',
    label: { ar: 'سلامة الأسرة والفئات العمرية', en: 'Family Safety & Age Controls' },
    summary: { ar: 'تصور لضبط العلاقات الأسرية والخصوصية والتجارب المناسبة للعمر؛ لا يَعِد بضوابط عمر مكتملة قبل تنفيذها.', en: 'Planned family relationships, privacy and age-appropriate controls; full child-safety workflows are not yet available.' },
    icon: Users2,
    status: 'PLANNED',
    category: 'ACCOUNT',
  },

  // --- 13. SUPPORT & SYSTEM STATUS ---
  {
    id: 'help-center',
    label: { ar: 'مركز المساعدة والدعم الفني', en: 'Help & Knowledge Base' },
    summary: { ar: 'أدلة الاستخدام الشاملة، الأسئلة الشائعة، وفتح تذاكر الدعم السريع.', en: 'Searchable knowledge base, platform guides, FAQs, and support ticket submission.' },
    icon: HelpCircle,
    status: 'PLANNED',
    category: 'SUPPORT',
  },
  {
    id: 'service-status',
    label: { ar: 'حالة المنصة ومؤشرات التشغيل', en: 'System Status & Reliability' },
    summary: { ar: 'صفحة حالة الخدمات ومؤشرات التشغيل مخططة؛ لا تتوفر مراقبة عامة لحظية بعد.', en: 'Planned service status page; real-time public operations monitoring is not available.' },
    icon: Activity,
    status: 'PLANNED',
    category: 'SUPPORT',
    badge: { ar: 'تشغيلي', en: 'LIVE OPS', variant: 'emerald' },
  },

  {
    id: 'course-detail',
    label: { ar: 'تفاصيل المقرر', en: 'Course Details' },
    summary: { ar: 'عرض وحدات ودروس مقرر محدد داخل المؤسسة.', en: 'Existing detail route for one institutional course.' },
    icon: BookOpen,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    requiresId: true,
    roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  },
  {
    id: 'quiz-author',
    label: { ar: 'محرر الاختبارات', en: 'Assessment Editor' },
    summary: { ar: 'تحرير اختبار محدد عبر الأدوات الحالية.', en: 'Existing assessment editor for an explicitly selected quiz.' },
    icon: ClipboardCheck,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    requiresId: true,
    roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  },
  {
    id: 'quiz-review',
    label: { ar: 'مراجعة الاختبارات', en: 'Assessment Review' },
    summary: { ar: 'مراجعة اختبار أو محاولة محددة.', en: 'Existing assessment and attempt review route.' },
    icon: ClipboardCheck,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    requiresId: true,
    roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  },
  {
    id: 'quiz-attempt',
    label: { ar: 'محاولة الاختبار', en: 'Quiz Attempt' },
    summary: { ar: 'فتح محاولة اختبار مصرح بها.', en: 'Existing authorized quiz-attempt route.' },
    icon: ClipboardCheck,
    status: 'LIVE',
    category: 'INSTITUTIONS',
    requiresId: true,
    roles: ['STUDENT'],
  },
  {
    id: 'catalog-item',
    label: { ar: 'تفاصيل المحتوى العام', en: 'Public Catalog Item' },
    summary: { ar: 'عرض مادة منشورة من الكتالوج العام.', en: 'Published catalog item detail view.' },
    icon: BookOpen,
    status: 'LIVE',
    category: 'LEARNING',
    requiresId: true,
  },

  {
    id: 'roadmap',
    label: { ar: 'خريطة طريق رتقاء', en: 'Rtiqa Roadmap' },
    summary: { ar: 'عرض شفاف للميزات الموجودة والمخططة، دون وعود بمواعيد إطلاق غير معتمدة.', en: 'Transparent existing and planned feature statuses without unapproved launch dates.' },
    icon: Compass,
    status: 'LIVE',
    category: 'SUPPORT',
  },

  // --- 14. GLOBAL PLATFORM ADMIN ---
  {
    id: 'users',
    label: { ar: 'إدارة المستخدمين والمصادقة', en: 'Users & IAM Management' },
    summary: { ar: 'إدارة صلاحيات الوصول، الأدوار الإدارية، ودعوات الانضمام المؤسسية.', en: 'Identity, authentication providers, institutional memberships, and RBAC policies.' },
    icon: Users,
    status: 'LIVE',
    category: 'ADMIN',
    roles: ['SUPER_ADMIN', 'ORG_ADMIN'],
  },
  {
    id: 'global-admin',
    label: { ar: 'لوحة القيادة العالمية لرتقاء', en: 'Rtiqa Global Admin Console' },
    summary: { ar: 'مراقبة المنظومة العالمية بالكامل، إحصاءات المؤسسات، الميزات المشغلة، والتقارير الاستراتيجية.', en: 'Super-admin oversight covering all tenants, feature flags, global policies, and platform metrics.' },
    icon: ShieldCheck,
    status: 'PLANNED',
    category: 'ADMIN',
    roles: ['SUPER_ADMIN'],
    badge: { ar: 'سيادي', en: 'SOVEREIGN', variant: 'purple' },
  },
];

const DEPENDENCIES: Partial<Record<PlatformPage, PlatformPage[]>> = {
  'smart-tutor': ['ai-assistant'],
  'course-detail': ['courses'],
  'quiz-author': ['quizzes'],
  'quiz-review': ['quizzes'],
  'quiz-attempt': ['quizzes'],
  'catalog-item': ['catalog'],
  'content-creator-ai': ['ai-assistant'],
  'parent-portal': ['dashboard'],
  'global-admin': ['users'],
};

export const FEATURE_REGISTRY: FeatureDefinition[] = FEATURE_ENTRIES.map((entry) => ({
  ...entry,
  path: `/platform/${entry.id}`,
  audience: entry.id === 'global-admin' ? 'PLATFORM_ADMIN'
    : INSTITUTIONAL_PAGES.has(entry.id) ? 'INSTITUTIONAL'
    // The sign-in-protected personal space is routable, but never public account data.
    : entry.id === 'personal' ? 'PERSONAL'
    : PUBLIC_PAGES.has(entry.id) ? 'PUBLIC' : 'PERSONAL',
  dependencies: DEPENDENCIES[entry.id] ?? [],
  badge: entry.status === 'PLANNED' ? { ar: 'قيد التطوير', en: 'IN DEVELOPMENT', variant: 'indigo' as const } : entry.badge,
}));

/** Parent entry for an implemented contextual page opened without a record ID.
 * Keeping this in the registry avoids duplicating detail-route knowledge in the UI.
 */
export const getMissingDetailParent = (page: PlatformPage, id?: string): PlatformPage | undefined => {
  if (id?.trim()) return undefined;
  const feature = FEATURE_REGISTRY.find((item) => item.id === page);
  if (!feature || feature.status !== 'LIVE' || !feature.requiresId) return undefined;
  return feature.dependencies.find((parent) =>
    FEATURE_REGISTRY.some((item) => item.id === parent && item.status === 'LIVE')
  );
};

export const getFeaturesForUser = (
  role: UserRole,
  isPersonalContext: boolean,
  isSuperAdmin = false
): FeatureDefinition[] => FEATURE_REGISTRY.filter((feature) =>
  isSuperAdmin || (
    feature.audience !== 'PLATFORM_ADMIN' &&
    (!isPersonalContext || feature.audience !== 'INSTITUTIONAL') &&
    (isPersonalContext || feature.audience !== 'INSTITUTIONAL' || isRouteAllowedForRole(feature.id, role)) &&
    (isPersonalContext || !PERSONAL_ONLY_VISION_PAGES.has(feature.id)) &&
    (isPersonalContext || role !== 'GUEST' || feature.audience === 'PUBLIC') &&
    (!feature.roles || feature.roles.includes(role))
  )
);
