import { ProblemItem, SolutionItem, BeneficiaryItem, FaqItem, NavItem } from '../types/index';

export const navItems: NavItem[] = [
  { id: 'individual-learning', labelAr: 'للأفراد', labelEn: 'Individuals', href: '#individual-learning' },
  { id: 'institutions', labelAr: 'للمؤسسات', labelEn: 'Institutions', href: '#institutions' },
  { id: 'solutions', labelAr: 'الحلول', labelEn: 'Solutions', href: '#solutions' },
  { id: 'platform', labelAr: 'المنصة', labelEn: 'Platform', href: '#platform' },
  { id: 'offline', labelAr: 'التقنية المرنة', labelEn: 'Offline-First', href: '#offline' },
  { id: 'ai', labelAr: 'الذكاء التربوي', labelEn: 'Pedagogical AI', href: '#ai' },
  { id: 'about', labelAr: 'عن رتقاء', labelEn: 'About Rtiqa', href: '#about' },
];

export const problemsData: ProblemItem[] = [
  {
    id: 'teacher-scarcity',
    titleAr: 'عجز الكوادر التعليمية المتخصصة',
    titleEn: 'Shortage of Specialized Educators',
    descAr: 'تواجه مدارس ومجتمعات تعليمية عديدة نقصاً في معلمي المواد العلمية واللغات والرياضيات، مما يتطلب أدوات ذكية تساند المعلم المتاح وتمكّن الطالب من التعلم الذاتي.',
    descEn: 'Schools and educational communities frequently face shortages in specialized STEM and language educators, requiring digital tools that support available faculty and empower student inquiry.',
    icon: 'UserX',
    highlightAr: 'تفاوت في فرص التعليم الجيد بين مختلف البيئات',
    highlightEn: 'Unequal access to specialized instruction across learning environments'
  },
  {
    id: 'connectivity-blackout',
    titleAr: 'محدودية وتذبذب الاتصال بالإنترنت',
    titleEn: 'Intermittent & Constrained Connectivity',
    descAr: 'تعتمد كثير من حلول التعليم الرقمي السحابية على اتصال مستقر للوصول المستمر إلى المحتوى والخدمات، مما قد يحد من الاستفادة منها عندما يكون الاتصال متقطعاً أو محدوداً.',
    descEn: 'Many cloud-based digital learning tools depend on stable connectivity for continuous access to content and services, which can limit their usefulness when connections are intermittent or constrained.',
    icon: 'WifiOff',
    highlightAr: 'ينبغي للاتصال أن يحسّن تجربة التعلم الرقمي لا أن يرهن إمكانية وجودها',
    highlightEn: 'Connectivity should enhance digital learning, not determine whether it can exist'
  },
  {
    id: 'resource-shortage',
    titleAr: 'محدودية الموارد والوسائط التعليمية',
    titleEn: 'Constrained Access to Educational Resources',
    descAr: 'صعوبة الوصول إلى موارد وأنشطة تعليمية تفاعلية تلائم البيئات محدودة الموارد وتعمل بكفاءة على الأجهزة المتاحة.',
    descEn: 'Difficulty accessing interactive learning assets that function reliably in resource-constrained environments on available hardware.',
    icon: 'BookX',
    highlightAr: 'الحاجة إلى موارد تفاعلية لا تعتمد على التدفق الدائم للبيانات',
    highlightEn: 'A clear need for interactive learning assets that do not require continuous data streaming'
  },
  {
    id: 'teacher-overload',
    titleAr: 'أعباء إدارية وتحضيرية ترهق المعلمين',
    titleEn: 'Administrative Overhead on Educators',
    descAr: 'يقضي المعلمون وقتاً طويلاً في التحضير اليدوي والتنظيم الإداري، مما يقلص الوقت المتاح للتفاعل التربوي والإرشاد الصفي.',
    descEn: 'Educators spend substantial time on lesson preparation and administrative tasks, reducing time for direct student mentorship.',
    icon: 'Clock',
    highlightAr: 'أدوات مساندة تتيح مساحة أكبر للتفاعل التربوي',
    highlightEn: 'Supportive tools to create more room for pedagogical engagement'
  }
];

export const solutionsData: SolutionItem[] = [
  {
    id: 'offline-hub',
    titleAr: 'معمارية التعلم دون اتصال (Offline-First)',
    titleEn: 'Offline-First Learning Architecture',
    taglineAr: 'مصممة لدعم استمرارية التعلم عبر ظروف اتصال متفاوتة',
    taglineEn: 'Designed for learning continuity across changing connectivity conditions',
    descAr: 'تُطوَّر معمارية رتقاء وفق نهج Offline-First لإتاحة الموارد التعليمية الأساسية محلياً، مع العمل على مزامنة التحديثات الضرورية بكفاءة عند توفر الاتصال.',
    descEn: 'Rtiqa\'s offline-first architecture is being developed to keep essential learning resources available locally and synchronize selected updates efficiently when connectivity becomes available.',
    icon: 'HardDriveDownload',
    badgeAr: 'معمارية مرنة',
    badgeEn: 'Resilient Architecture',
    featuresAr: [
      'إتاحة تصفح الدروس والأنشطة والواجبات محلياً على الجهاز',
      'تصميم يراعي التخزين المحدود للأجهزة الاقتصادية',
      'تطوير مزامنة خفيفة تقتصر على البيانات التعليمية الضرورية',
      'تصميم مستقبلي يدعم التوزيع عبر الشبكات المدرسية المحلية (قيد التطوير)'
    ],
    featuresEn: [
      'Enabling local access to lessons, coursework, and exercises on client devices',
      'Engineered for compact storage footprints on modest hardware',
      'Developing lightweight synchronization focused on essential educational data',
      'Architectural design for local school network distribution (under development)'
    ]
  },
  {
    id: 'ai-copilot',
    titleAr: 'الذكاء الاصطناعي التربوي المساند',
    titleEn: 'Pedagogical AI for Learners & Educators',
    taglineAr: 'ذكاء اصطناعي تربوي يعزز التفكير النقدي بدلاً من تقديم الإجابات الجاهزة',
    taglineEn: 'Pedagogical AI designed to strengthen reasoning rather than simply provide answers',
    descAr: 'توجيه ذكي مبني على أسس تربوية؛ يقدم للطالب تلميحات سقراطية متدرجة تحثه على الاستنتاج والتفكير، ويساند المعلم في صياغة عناصر الدروس وتنظيم الأهداف والأنشطة.',
    descEn: 'Instructionally grounded AI guidance that supports students through progressive Socratic hints and reasoning prompts, while assisting teachers in structuring lesson components, objectives, and classroom activities.',
    icon: 'Sparkles',
    badgeAr: 'ذكاء تربوي',
    badgeEn: 'Pedagogical AI',
    featuresAr: [
      'مرشد سقراطي يطرح أسئلة توجيهية تدعم استنتاج الحلول ذاتياً',
      'مساعد إعداد الدروس لدعم المعلم في صياغة الأهداف والأنشطة التعليمية',
      'تصميم يهدف للتكيف مع مخرجات التعلم ومتطلبات المراحل الدراسية',
      'مراعاة خصوصية بيانات المتعلمين ضمن بيئة المؤسسة التعليمية'
    ],
    featuresEn: [
      'Socratic prompts and guiding questions that encourage independent student reasoning',
      'Lesson-planning assistance helping teachers structure objectives and activities',
      'Designed to adapt to curriculum objectives and grade-level requirements',
      'Privacy-conscious design focused on protecting student and institutional data'
    ]
  },
  {
    id: 'school-management',
    titleAr: 'إدارة العمليات المدرسية والبيانات التعليمية',
    titleEn: 'Educational Operations & Academic Management',
    taglineAr: 'تنظيم مهام الصف والمدرسة في منظومة رقمية موحدة',
    taglineEn: 'Streamlined coordination across classrooms, faculty, and administration',
    descAr: 'أدوات لتسجيل الحضور، وإدارة سجل الدرجات، وتنظيم الهيكل الأكاديمي، صُممت لتسهيل المتابعة الصفيّة وتوفير بيانات واضحة للإدارة المدرسية.',
    descEn: 'Core operational tools for attendance logging, gradebook management, and academic structure governance, designed to simplify classroom oversight without administrative friction.',
    icon: 'Building2',
    badgeAr: 'إدارة تعليمية',
    badgeEn: 'Learning Operations',
    featuresAr: [
      'سجل مرن وسريع لرصد الحضور والغياب الصفي',
      'إدارة سجل الدرجات ومتابعة التحصيل الدراسي للطلاب',
      'تنظيم الهيكل التعليمي: الصفوف، المواد، وتوزيع المعلمين',
      'سجلات أكاديمية منظمة تدعم إعداد التقارير ومشاركة مؤشرات الأداء'
    ],
    featuresEn: [
      'Flexible session attendance recording and management',
      'Gradebook tools supporting student academic assessment tracking',
      'Academic structure governance: grade levels, subjects, and instructional assignments',
      'Structured academic records to facilitate progress reporting and institutional visibility'
    ]
  }
];

export const beneficiariesData: BeneficiaryItem[] = [
  {
    id: 'students',
    titleAr: 'المتعلمون والطلاب',
    titleEn: 'Independent Learners & Students',
    subtitleAr: 'تعلم مستقل وتوجيه تربوي متدرج',
    subtitleEn: 'Independent learning with guided support',
    icon: 'GraduationCap',
    benefitsAr: [
      'تطوير تجربة للتعلم الذاتي مع دعم العمل دون اتصال مستقبلًا',
      'توجيه سقراطي يقدم تلميحات تدريجية تدعم التفكير وحل المسائل',
      'تمارين وتطبيقات تعليمية تدعم فهم واستيعاب المفاهيم الدراسية',
      'متابعة مستوى التقدم الصفي ومعرفة مواضع التحسين ذاتياً'
    ],
    benefitsEn: [
      'Developing self-paced learning with offline support planned',
      'Socratic guidance providing progressive hints to support problem solving and critical thinking',
      'Targeted exercises and practice activities to reinforce conceptual understanding',
      'Self-paced progress indicators helping learners identify areas for improvement'
    ]
  },
  {
    id: 'teachers',
    titleAr: 'المعلمون',
    titleEn: 'Educators',
    subtitleAr: 'مساندة في التحضير وتقليص الأعباء الروتينية',
    subtitleEn: 'Instructional support and streamlined classroom tasks',
    icon: 'UserCheck',
    benefitsAr: [
      'مساعد ذكي يساند في صياغة عناصر خطط الدروس والأنشطة التعليمية',
      'تنظيم الأهداف التعليمية وفق متطلبات المواد والمراحل الدراسية',
      'أدوات لتسجيل الحضور الصفي ورصد الدرجات وإرفاق الملاحظات',
      'هيكلة محتوى التدريس في بيئة رقمية مرتبة وميسرة'
    ],
    benefitsEn: [
      'AI assistance in drafting lesson plan outlines, objectives, and classroom activities',
      'Organizing instructional goals aligned with grade-level and subject needs',
      'Straightforward tools for session attendance logging and gradebook management',
      'Structured digital organization of instructional units and classroom resources'
    ]
  },
  {
    id: 'schools',
    titleAr: 'المدارس والمؤسسات التعليمية',
    titleEn: 'Schools & Institutions',
    subtitleAr: 'بنية رقمية مرنة تلائم مختلف الإمكانيات',
    subtitleEn: 'Resilient digital operations suited to available resources',
    icon: 'School',
    benefitsAr: [
      'برمجيات مصممة للعمل بكفاءة على الأجهزة المتاحة دون اشتراط خوادم مكلفة',
      'إشراف إداري على انتظام الحضور ومؤشرات الأداء الأكاديمي الصفي',
      'تنظيم الهيكل التعليمي وتوحيد سجلات الصفوف والمقررات',
      'تعزيز التواصل الأكاديمي وتوفير تقارير واضحة لأولياء الأمور'
    ],
    benefitsEn: [
      'Software engineered to run efficiently on accessible hardware without costly server requirements',
      'Administrative visibility into attendance trends and classroom academic indicators',
      'Academic structure governance consolidating grade levels, classes, and coursework records',
      'Clear academic records to strengthen school-family communication and institutional reporting'
    ]
  },
  {
    id: 'parents',
    titleAr: 'أولياء الأمور',
    titleEn: 'Parents & Families',
    subtitleAr: 'متابعة واضحة لمسيرة الأبناء التعليمية',
    subtitleEn: 'Clear visibility into student learning and academic milestones',
    icon: 'Users',
    benefitsAr: [
      'الاطلاع على سجلات الحضور ومستوى التحصيل والتقييمات الدورية',
      'معرفة متطلبات الواجبات والأنشطة المدرسية المستحقة',
      'إرشادات لدعم الاستذكار المنزلي ومتابعة تقدم الطالب الدراسي',
      'قناة تواصل منظمة مع إدارة المدرسة والكادر التعليمي'
    ],
    benefitsEn: [
      'Visibility into attendance records and periodic academic assessments',
      'Clarity on upcoming coursework requirements and academic milestones',
      'Actionable guidance to support constructive home study routines',
      'Structured communication with educators and school administration'
    ]
  }
];

export const howItWorksSteps = [
  {
    number: '01',
    titleAr: 'إتاحة الموارد محلياً',
    titleEn: 'Local Resource Availability',
    descAr: 'تُصمَّم المعمارية لإتاحة محتوى المنهج والموارد الرقمية الأساسية محلياً على أجهزة المدرسة أو الطلاب، لتعمل دون اشتراط اتصال دائم.',
    descEn: 'The architecture is being designed to keep essential curriculum modules and core resources accessible locally on client devices, without requiring continuous web access.'
  },
  {
    number: '02',
    titleAr: 'التعلم والتفاعل الصفي',
    titleEn: 'Interactive Classroom Learning',
    descAr: 'يتفاعل الطالب والمعلم مع المنظومة لمتابعة الدروس، وحل التمارين، والاستفادة من التوجيه السقراطي الذكي في استيعاب المفاهيم.',
    descEn: 'Students and educators engage with the system for lesson delivery, coursework activities, and Socratic guidance that strengthens conceptual understanding.'
  },
  {
    number: '03',
    titleAr: 'المزامنة الخفيفة عند توفر الاتصال',
    titleEn: 'Lightweight Sync When Connected',
    descAr: 'تُطوَّر آليات المزامنة لتبادل سجلات الحضور والدرجات خفيفة الحجم بكفاءة فور توفر اتصال دوري أو شبكة محلية (قيد التطوير).',
    descEn: 'Synchronization mechanisms are in development to transfer lightweight academic records and attendance updates whenever periodic connectivity or local networks become available.'
  }
];

export const faqsData: FaqItem[] = [
  {
    id: 'faq-1',
    questionAr: 'ما هي رتقاء (Rtiqa) وما هي فلسفتها؟',
    questionEn: 'What is Rtiqa and what is its guiding philosophy?',
    answerAr: 'رتقاء مشروع تقني وتعليمي عالمي يطور حلولًا للمتعلمين المستقلين والمعلمين والأسر والمؤسسات التعليمية والتدريبية. بعض القدرات مثل التعلم دون اتصال والمزامنة ما تزال قيد التطوير.',
    answerEn: 'Rtiqa is a global education technology initiative developing solutions for independent learners, educators, families, and educational and training institutions. Offline learning and synchronization remain in development.',
    categoryAr: 'نظرة عامة',
    categoryEn: 'General'
  },
  {
    id: 'faq-2',
    questionAr: 'كيف تُصمَّم تقنية التعلم دون اتصال (Offline-First) في رتقاء؟',
    questionEn: 'How is offline-first technology being designed in Rtiqa?',
    answerAr: 'تُطوَّر معمارية رتقاء لإتاحة المناهج والأنشطة التعليمية محلياً على أجهزة المستخدمين، بحيث تستمر الدراسة وإنجاز المهام دون اشتراط اتصال دائم بالإنترنت. ونعمل على تطوير آليات مزامنة خفيفة تتبادل التحديثات الأساسية وسجلات الإنجاز بكفاءة عند توفر اتصال مؤقت أو شبكة مدرسية محلية.',
    answerEn: 'Rtiqa\'s architecture is being engineered to make core coursework and learning activities accessible locally on client hardware, allowing study to proceed without continuous web access. We are developing lightweight synchronization methods to exchange essential progress records efficiently whenever periodic connectivity or local school networks become available.',
    categoryAr: 'التقنية والاتصال',
    categoryEn: 'Technology'
  },
  {
    id: 'faq-3',
    questionAr: 'ما هو دور الذكاء الاصطناعي في رتقاء وهل يحل محل المعلم؟',
    questionEn: 'What role does AI play in Rtiqa, and does it replace teachers?',
    answerAr: 'الذكاء الاصطناعي في رتقاء مصمم ليكون شريكاً مسانداً للمعلم وليس بديلاً عنه. بالنسبة للمتعلم، يعتمد أسلوب التوجيه السقراطي الذي يطرح أسئلة وتلميحات متدرجة تحفز التفكير التحليلي بدلاً من تقديم إجابات جاهزة. وبالنسبة للمعلم، يساند في صياغة عناصر خطط الدروس والأنشطة التعليمية لتسهيل الإعداد وإتاحة وقت أطول للتفاعل الإنساني الصفي.',
    answerEn: 'AI in Rtiqa is designed as an instructional assistant, not a replacement for human educators. For learners, it provides Socratic guidance with progressive prompts and guiding questions that stimulate critical reasoning rather than direct answers. For teachers, it assists in drafting lesson plan outlines and activities, reducing routine preparation overhead to create more room for direct classroom mentorship.',
    categoryAr: 'الذكاء الاصطناعي',
    categoryEn: 'AI'
  },
  {
    id: 'faq-4',
    questionAr: 'هل رتقاء مخصصة للمدارس فقط؟',
    questionEn: 'Is Rtiqa only for schools?',
    answerAr: 'لا. تدعم رؤية رتقاء التعلم الفردي دون اشتراط عضوية مدرسة، إلى جانب حلول المعلمين والمدارس والجامعات والمعاهد وجهات التدريب. تتطور هذه المسارات تدريجيًا.',
    answerEn: 'No. Rtiqa is designed for independent learners without school membership, as well as educators, schools, universities, institutes, and training organizations. Capabilities are being developed progressively.',
    categoryAr: 'المؤسسات والمدارس',
    categoryEn: 'Institutions'
  },
  {
    id: 'faq-5',
    questionAr: 'كيف يمكن للمؤسسات والمدارس استكشاف التعاون أو طلب عرض توضيحي؟',
    questionEn: 'How can schools and educational institutions explore collaboration or request a demo?',
    answerAr: 'نرحب بفتح قنوات الحوار وبحث فرص التعاون والإطلاق التجريبي المحتمل مع إدارات المدارس والمؤسسات التعليمية والمبادرات التنموية. يمكن التواصل معنا عبر نموذج الموقع لطلب عرض توضيحي أو مباشرة عبر البريد الإلكتروني info@rtiqa.com.',
    answerEn: 'We welcome exploratory dialogue and potential collaboration discussions with school leadership, educational institutions, and development initiatives. You can connect with us through the website demo request form or directly via info@rtiqa.com.',
    categoryAr: 'التعاون المؤسسي',
    categoryEn: 'Collaboration'
  },
  {
    id: 'faq-global-languages',
    questionAr: 'ما اللغات المتاحة حاليًا؟',
    questionEn: 'Which languages are currently available?',
    answerAr: 'الموقع التعريفي متاح بالعربية والإنجليزية. يجري التخطيط لتوسيع اللغات بحسب احتياجات الأسواق وجودة الترجمة؛ لا ندّعي دعم لغات لم تُنفذ بعد.',
    answerEn: 'The public website currently supports Arabic and English. Additional languages will be prioritized by market demand and translation quality; languages not yet implemented are not advertised as available.',
    categoryAr: 'اللغات',
    categoryEn: 'Languages'
  },
  {
    id: 'faq-support',
    questionAr: 'كيف أتواصل مع فريق رتقاء أو أبلغ عن مشكلة؟',
    questionEn: 'How can I contact Rtiqa or report an issue?',
    answerAr: 'استخدم نموذج التواصل أسفل الصفحة أو أرسل إلى info@rtiqa.com مع وصف المشكلة دون مشاركة كلمات المرور أو بيانات الطلاب الحساسة.',
    answerEn: 'Use the contact form below or email info@rtiqa.com with a description of the issue. Do not include passwords or sensitive student information.',
    categoryAr: 'الدعم',
    categoryEn: 'Support'
  }
];