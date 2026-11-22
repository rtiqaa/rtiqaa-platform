# 21 — الملفات الكبيرة وإعادة الهيكلة المرتبطة بالتنفيذ

التاريخ: 2026-11-07. الحالة: **قياس مصدر وخطة فصل مشروطة، لا تقسيم منفذ**. الأساس `5a4cb6b37f96762d8f68b90519669c41cc3ed511`. يكمل [خريطة الحزم20](20-delivery-packages.md) و[السجل الآلي](package-catalog.json).

## الحكم الهندسي

لا ننتظر اكتمال إصلاح كل الفجوات ثم نعيد هيكلة المشروع كله، ولا نوقف كل التطوير حتى نقسم كل ملف كبير. نحدد الحزمة أولًا، ثم نعالج أصغر تشابك يعيق تعديلها أو اختبارها. الحجم إشارة للفحص لا دليل خطأ؛ أسطر SQL أو DTO أو fixture ليست كمنطق يخلط الصلاحيات والحفظ والواجهة.

| الحالة | القرار | دليل الإغلاق |
| --- | --- | --- |
| التشابك يمنع حصر الصلاحيات/المعاملة أو اختبار التغيير | استخراج محافظ يسبق الميزة، وPR منفصل عندما يسهل مراجعته مستقلًا | اختبارات السلوك والمنع والواجهات قبل/بعد؛ ثم تبنى الميزة |
| مجال صغير يمكن فصله بعقد واضح أثناء التغيير | استخراج محدود معها إذا بقيت المراجعة قابلة للفهم؛ فصل commits عند الحاجة | العقد نفسه، تغير سلوكي محدد واختباره، لا خلط إعادة تصميم واسع |
| الملف كبير لكن الحزمة لا تحتاج تغييره أو الحد الموجود كافٍ | نحافظ عليه، ونسجل السبب؛ لا تقسيم لمجرد عدد أسطر | لا زيادة تشابك أو نسخ طبقة مركزية جديدة |
| عيب أمن/سلامة بيانات مثبت | تصحيح أصغر آمن مع regression؛ الفصل الضروري فقط | لا نؤخره لمشروع ترتيب كامل |

## جرد مقاس للملفات المختارة

الشجرة كاملة غير مبتورة، والأرقام التالية قياس نسخ مصدر مختارة طابقت Git blob SHA؛ ليست قياس cyclomatic complexity أو full dependency graph. الأسطر splitlines والبايتات UTF-8. لا ندعي تحليل كل imports بالمستودع.

| الملف | الأسطر | البايتات |
| --- | ---: | ---: |
| [server/platform/db.ts](../../server/platform/db.ts) | 5059 | 191850 |
| [server/platform/routes/authRoutes.ts](../../server/platform/routes/authRoutes.ts) | 1756 | 73962 |
| [src/platform/pages/AcademicStructurePage.tsx](../../src/platform/pages/AcademicStructurePage.tsx) | 1689 | 74531 |
| [src/platform/services/api.ts](../../src/platform/services/api.ts) | 1600 | 51908 |
| [src/platform/pages/GradebookPage.tsx](../../src/platform/pages/GradebookPage.tsx) | 1482 | 73595 |
| [server/platform/academicPersistence.ts](../../server/platform/academicPersistence.ts) | 1472 | 79816 |
| [server/platform/routes/academicRoutes.ts](../../server/platform/routes/academicRoutes.ts) | 1072 | 48574 |
| [server/platform/libraryPersistence.ts](../../server/platform/libraryPersistence.ts) | 975 | 38030 |
| [src/platform/pages/AssignmentsPage.tsx](../../src/platform/pages/AssignmentsPage.tsx) | 921 | 42149 |
| [src/platform/pages/AttendancePage.tsx](../../src/platform/pages/AttendancePage.tsx) | 906 | 41422 |
| [server/platform/routes/studentRoutes.ts](../../server/platform/routes/studentRoutes.ts) | 862 | 45326 |
| [server/platform/gradebookPersistence.ts](../../server/platform/gradebookPersistence.ts) | 777 | 49927 |
| [src/platform/pages/LessonsManagerPage.tsx](../../src/platform/pages/LessonsManagerPage.tsx) | 766 | 43017 |

db.ts يجمع adapters وseed ومسؤوليات مجالات متعددة؛ academicPersistence يجمع تقويمًا ودورات وتكليفات وقراءات أخرى؛ authRoutes يجمع وسائل دخول وسياق ودعوات؛ صفحات Gradebook/AcademicStructure تجمع حالاتها وحواراتها وعملياتها. هذه ملاحظات مسؤوليات من المقاطع المقروءة، لا وصف كل ملف بأنه معيب. gradebookPersistence أقصر سطرًا لكنه غني بمعاملات وأقفال حساسة؛ لا تقاس مخاطره بالطول وحده.

المخرجات المولدة مثل api/index.js وملفات lock لا تقسّم يدويًا؛ تُعدل مصادرها وأداة البناء عند الحاجة. الاختبارات الكبيرة لا تُحذف لتقصير الملف؛ تفصل fixture/سيناريوهات فقط إذا صار فهم التغطية أو تشغيلها عائقًا، مع حفظ assertions وعدم تغيير ترتيبها المؤثر. لا حد أسطر سحري أو وعد نسبة أخطاء.

## سجل الفصل المشروط RF01–RF08

### RF01

- المصدر: [server/platform/db.ts](../../server/platform/db.ts).
- الحزم المرتبطة: PK03, PK13, PK14.
- متى يلزم: تغيير مجال ما زال يستدعي Map/SQL في الملف أو عدم القدرة على مراجعة أثره منعزلًا.
- العمل: تثبيت facade ثم إخراج مجال واحد إلى persistence مملوكة؛ يظل adapter الذاكرة للاختبارات ولا تهاجر كل الأنواع دفعة واحدة.
- القبول: اختبارات المجال والديمومة والمنع وواجهات التوافق قبل/بعد؛ N1 لا يتطلب هذا الفصل الشامل.

### RF02

- المصدر: [server/platform/academicPersistence.ts](../../server/platform/academicPersistence.ts).
- الحزم المرتبطة: PK05, PK08, PK09, PK18.
- متى يلزم: تغيير قاعدة أكاديمية يتشابك مع قراءات الحضور/التسليم أو معاملة لا يمكن تتبعها.
- العمل: استخراج read model أو repository لمجال واحد مع facade academicPersistence محفوظة واتصال/transaction مملوك واضح.
- القبول: نفس SQL/locks/tenant وشكل النتيجة؛ دليل التزامن والعزل والرحلات التي تستعمله.

### RF03

- المصدر: [server/platform/routes/authRoutes.ts](../../server/platform/routes/authRoutes.ts).
- الحزم المرتبطة: PK03.
- متى يلزم: تغيير خاص بوسيلة دخول أو دعوة يتداخل مع سياق أو provider callbacks.
- العمل: استخراج handler محدد مع تسجيل route والترتيب والـlimiter والحراسات كما هي؛ لا تغيير token format أو مزود الهوية.
- القبول: اختبارات الجلسة والدخول والسياق والدعوات والفشل؛ لا نقل helpers مشتركة لمجرد تقليل الأسطر.

### RF04

- المصدر: [src/platform/pages/GradebookPage.tsx](../../src/platform/pages/GradebookPage.tsx)، [server/platform/gradebookPersistence.ts](../../server/platform/gradebookPersistence.ts).
- الحزم المرتبطة: PK10, PK14.
- متى يلزم: تعديل نشر/تصحيح لا يمكن مراجعته دون state أو locks غير مرتبطة.
- العمل: فصل view أو modal أو read projection أولًا؛ container يحافظ على invalidation والنسخ، والخادم يحتفظ بترتيب الأقفال.
- القبول: مصفوفة درجات وصفر/مفقود ونشر/تصحيح وأخطاء وrequests متأخرة وSQL integrity قبل/بعد.

### RF05

- المصدر: [src/platform/services/api.ts](../../src/platform/services/api.ts).
- الحزم المرتبطة: PK05, PK06, PK12, PK13.
- متى يلزم: إضافة client مجال تزيد تشابك طرق النقل ومستهلكين لا يخصهم التغيير.
- العمل: حد client صغير فوق request/response الحالي مع façade compatible؛ إعادة استخدام apiResponse/studentBehaviorApi المستخرجين في #171.
- القبول: contract envelope/meta/errors والسياق والرابط الحالي؛ لا this binding مكسور أو نسخة transport جديدة.

### RF06

- المصدر: [src/platform/pages/AcademicStructurePage.tsx](../../src/platform/pages/AcademicStructurePage.tsx)، [server/platform/routes/academicRoutes.ts](../../server/platform/routes/academicRoutes.ts)، [server/platform/routes/studentRoutes.ts](../../server/platform/routes/studentRoutes.ts).
- الحزم المرتبطة: PK08, PK09, PK18.
- متى يلزم: ميزة تقويم/تسجيل/جدول تتداخل مع عدة نماذج وحراسات غير متصلة.
- العمل: استخراج form/view أو مجموعة routes لمجال واحد؛ تسجيل guards وترتيبها قبل الوصول للمجموعة الجديدة.
- القبول: نفس حدود الأدوار والعلاقات والاستيراد/التسجيل والمخرجات؛ لا إعادة فصل views الطلاب المنجزة في #171.

### RF07

- المصدر: [server/platform/libraryPersistence.ts](../../server/platform/libraryPersistence.ts).
- الحزم المرتبطة: PK05, PK20.
- متى يلزم: تغيير حقوق/إصدار منشور يصعب عزله عن units/resources/activities الحالية.
- العمل: publication module مستقل، أو repository واحد إن لزم؛ قراءة مكتبة المؤسسة تبقى محمية ويعاد استخدام libraryReadModels.
- القبول: حقوق ونشر/سحب وإصدار وعزل وربط ملفات؛ لا تغيير معنى PUBLIC_SCHOOL أو استيراد مورد خاص.

### RF08

- المصدر: [src/platform/pages/LessonsManagerPage.tsx](../../src/platform/pages/LessonsManagerPage.tsx)، [src/platform/pages/AssignmentsPage.tsx](../../src/platform/pages/AssignmentsPage.tsx)، [src/platform/pages/AttendancePage.tsx](../../src/platform/pages/AttendancePage.tsx).
- الحزم المرتبطة: PK07, PK08, PK10.
- متى يلزم: شاشة مستهدفة فيها تداخل يؤدي لتغيير بيانات/استجابة سياق قديم.
- العمل: استخراج جزء تفاعل واحد مع props وحالة واضحة؛ لا تفريق state عبر hooks يفقد request guards أو تزامن upload.
- القبول: اختبارات UI وأخطاء وتنقل وبدل سياق/مقرر والطلبات المعلقة؛ لا قياس النجاح بعدد ملفات أصغر.

## قواعد الاستخراج والحماية

1. ابدأ من حزمة ودليل، لا من هدف «قسّم كل شيء». احصر callers وexports والعقود والـside effects والـtransaction والـrequest invalidation في الجزء المستهدف.
2. أثبت baseline واختبارات تغطي النجاح والمنع والفشل والتزامن المناسب. إن كان السلوك الحالي معيبًا يعالج regression العيب في تغيير واضح بدل تسميته مجرد نقل.
3. استخرج module واحدة بواجهة ضيقة؛ أبق facade/adapter الحالية حتى انتقال المستهلكين. لا تغيّر أسماء جداول أو شكلAPI أو roles أثناء استخراج محافظ.
4. الخادم يبقي guards وترتيبها وtenant context وملكية الاتصال والأقفال؛ الواجهة تبقي state identity وcontext keys وstale-response guards وfile-upload cancellation.
5. قارن diff والواجهات وشغل focused ثم checks المطلوبة وCI؛ لا snapshot نصي وحيد كبرهان عدم تغير أمان أو معاملة. لا يصير node import cycle أو نسخة ثانية من مصدر الحقيقة.
6. سجل النتيجة RF مع الحزمة والـSHA ودليل قبل/بعد. أي تحسين لا يثبت فائدته أو لا يخدم تغييرًا قريبًا يؤجل، ولا يعاد فصل مكتبة/طلاب/response helpers المنجزة في #171.

## مثال N1 دون إعادة بناء db.ts

PK13 يضيف notificationPersistence مستقلة ويعدل الخدمة/routes والواجهة؛ تبقى Map للتطوير/الاختبار فقط. لا يحتاج نقل الخمسة آلاف سطر أو تحويل جميع db methods إلى async. هذا يمنع زيادة المركزية الآن. أما استخراج بقية المجالات من db.ts فيؤخذ مجالًا مجالًا حين يثبت احتياجه، فلا ندفع تكلفة ترتيب المشروع مرتين أو نخلطها بميزة واحدة.

## ما لم نقسه بعد

لا full import graph أو profiling حي أو كلفة refactor أو عدد أيام بهذه القراءة. قبل RF محددة يحتاج المنفذ caller/reference scan على الرأس الحالي، واختبارات الحزمة وتقدير جهد وفق مواردها. هذه خطوات محددة عند الحاجة، وليست عودة لتدقيق كامل المستودع قبل كل PR.
