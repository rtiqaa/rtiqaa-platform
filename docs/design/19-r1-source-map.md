# 19 — مطابقة مرشح الإطلاق بالمصدر وحزمة مساندة مرشحة

التاريخ: 2026-11-07. الحالة: **دراسة مصدر مكتملة ضمن النطاق أدناه؛ ليست قبول إطلاق أو تنفيذًا للميزات المقترحة**.

أساس التطبيق: `5a4cb6b37f96762d8f68b90519669c41cc3ed511` على `main`. أساس وثائق التخطيط قبل هذه الإضافة: `62ff1f448f2f82d5bab5cdcb85d3e5d9e8b2b427`، PR #172. المرجع: [مرشح R1](../MVP_ROADMAP.md) و[الخريطة الموحدة](18-product-system-and-delivery-map.md).

## 1. نطاق الدراسة ومعنى الأحكام

فُحصت شجرة المستودع كاملة كقائمة مسارات غير مبتورة، وجُلبت 79 نسخة ملفات مختارة وطابقت بصمتها Git blobs عند أساس التطبيق. تمت قراءة المقاطع ذات الصلة وربط route/persistence/schema/screen/test، لا تدقيق كل سطر أو كل مسار. نطاقنا: الحساب والسياق، المحتوى والتعلم الشخصي، الدورة المؤسسية، AI، الملفات، الإشعارات والتدقيق، اللغة، وأدلة التشغيل. لم نتصل بقاعدة بيانات أو مزود أو Preview/Production.

- **نحافظ عليه:** مسار مصدر موجود يمكن تطويره؛ ليس حكم جاهزية نهائيًا.
- **يحتاج تحققًا:** كود/اختبار موجود، لكن البيئة أو قبول الرحلة أو تغطية المتطلب لم تثبت بهذه الدراسة.
- **يحتاج بناءً:** فجوة موصوفة بدليل في المسار المقروء؛ لا ادعاء غياب أي كود مشابه في كل التاريخ.
- **تصميم مستهدف:** كيانات وعقود في 01–18؛ لا نعامل أسماءها كجداول منشأة أو APIs منشورة.

نطاق R1 ما زال مرشحًا يحتاج اعتماد المنتج والموارد. نتيجة المطابقة لا تعتمد أسعارًا أو سوقًا أو موعدًا، ولا تتبع أمثلة الهدايا والمال كمتطلبات.

## 2. مصفوفة المطابقة

مسارات الشاشات التالية معرفات ملفات موجودة/مرتبطة من AppPlatform أو اختبارات UI؛ لا تعني فتحها في متصفح حقيقي. الاختبارات أدلة مصدر مقروءة أو مستهدفة للرجوع، وليست إعادة تشغيل محلية بهذه المهمة.

| ID / متطلب R1 | مصدر الخادم والبيانات | الشاشة والاختبار المرجعي | القرار والعمل الباقي |
| --- | --- | --- | --- |
| M01 الحساب والعضويات وتبديل السياق | [auth](../../server/platform/auth.ts)، [authRoutes](../../server/platform/routes/authRoutes.ts)، [هوية PostgreSQL](../../server/platform/identity/postgresRepository.ts)؛ users/organizations/organization_memberships و003 | PersonalSpacePage وPlatformAuthContext؛ [identity foundation](../../test/identity_auth_foundation.test.ts)، [mobile navigation](../../test/mobile_personal_navigation.test.ts) | نحافظ؛ تحقق إعادة الدخول وسحب العضوية وتبديل السياق في Preview؛ لا إعادة كتابة هوية |
| M02 عزل المؤسسات والأدوار | [تركيب الحراسات](../../server/platform/index.ts)، [withTenantClient](../../src/db/postgres.ts)؛ transaction-local tenant وRLS | [اختبار RLS](../../test/isolated/postgres_tenant_rls_isolation.test.ts) يميز runtime role عن table owner ويختبر إعادة استخدام الاتصال | نحافظ؛ قبول البيئة يحتاج دور اتصال فعليًا وسجل schema، وليس وجود policy فقط |
| M03 تعلم مستقل بلا مؤسسة | [AppPlatform](../../src/platform/AppPlatform.tsx) يعرض PersonalSpacePage لكل PERSONAL؛ [الصفحة](../../src/platform/pages/PersonalSpacePage.tsx) حساب ودعوات وانضمام | اختبارات mobile/pending invitations تخص الوصول والدعوات، لا إكمال درس مستقل | يحتاج بناء كتالوج شخصي واستهلاك محتوى وتسجيل/تقدم؛ ممنوع تحويل requireOrg إلى اختياري |
| M04 محتوى ودروس مؤسسة | [courseRoutes](../../server/platform/routes/courseRoutes.ts)، [lessonPersistence](../../server/platform/lessonPersistence.ts)، [libraryPersistence](../../server/platform/libraryPersistence.ts)؛ courses/lessons/curriculum_units/library_resources | CoursesListPage وLessonsManagerPage وDigitalLibraryPage؛ [اختبار المحتوى](../../test/academic_courses_curriculum_lessons_units_completion.test.ts) يختبر النشر والترتيب والتكليف والتسجيل والعزل | نحافظ؛ لا ننسخ محركات المحتوى. يلزم فصل حق النشر العام والترخيص والإصدار قبل استخدامه شخصيًا |
| M05 مكتبة شخصية وحقوق نشر عامة | [library routes](../../server/platform/routes/libraryRoutes.ts) داخل requireOrg؛ [سياسة المورد](../../server/platform/libraryResourceSecurity.ts) تجعل PUBLIC_SCHOOL إتاحة مؤسسية مرتبطة بالأهلية | DigitalLibraryPage؛ [library completion](../../test/digital_library_end_to_end_completion.test.ts) يغطي أهلية طالب/ولي أمر وملفات مؤسسة | يحتاج بناء حد نشر عام مأذون؛ لا إعادة تفسير PUBLIC_SCHOOL بأنه متاح لكل العالم؛ المحتوى الحقيقي وحقوقه قرار تشغيلي |
| M06 تقدم شخصي واستئناف | LessonPersistence يقرأ/يكتب درس مؤسسة؛ لا persistence لتقدم شخصي في الملفات/SQL المقروءة؛ resource_activities سجل نشاط مكتبة مؤسسي ويشمل COMPLETED | لا رحلة تعلم مستقل في PersonalSpacePage | يحتاج بناء سجل تقدم بسياق ومالك وإصدار؛ نشاط VIEWED/DOWNLOADED وحتى COMPLETED لمورد مكتبة لا يثبت سجل تقدم شخصي أو إتقان مقرر |
| M07 الهيكل والتسجيل والدور المؤسسي | [academicPersistence](../../server/platform/academicPersistence.ts)، [studentPersistence](../../server/platform/studentPersistence.ts)؛ academic_years/terms/grade_levels/classrooms/subjects/teacher_assignments/student_enrollments/student_records | AcademicStructurePage وStudentsPage؛ [اختبار المحتوى](../../test/academic_courses_curriculum_lessons_units_completion.test.ts) يثبت أهلية التسجيل الفعال وتكليف المعلم في عينته | نحافظ؛ قبول تجهيز مؤسسة واستيراد وتاريخ على schema البيئة؛ لا افتراض أن سجل الطالب هو الحساب |
| M08 تكليف وتسليم وتقييم | [assignmentRoutes](../../server/platform/routes/assignmentRoutes.ts)، [gradebookPersistence](../../server/platform/gradebookPersistence.ts)؛ assignments/submissions/assessments/assessment_grades | AssignmentsPage وGradebookPage؛ [gradebook completion](../../test/gradebook_assessment_management_completion.test.ts) يختبر تعديلًا وحذفًا ومنعًا ودرجة صفر وfeedback | نحافظ؛ تحقق الرحلة المترابطة ونشر النتيجة والتصحيح التاريخي وفق عقد الإصدار؛ وجود الدرجة لا يثبت كل قواعد التصميم الجديدة |
| M09 اختبارات ومحاولات | [فحص schema](../../server/platform/quiz/schema.ts)، migrations [007](../../src/db/migrations/007_online_assessments.sql) و[008](../../src/db/migrations/008_question_bank.sql) | QuizzesList/QuizAuthor/QuizAttempt/QuizReview؛ [quiz journey](../../test/quiz_journey_postgres.test.ts) من التأليف إلى المحاولة والمراجعة وربط الدرجة | نحافظ؛ schema/feature gates وأدلة بيئة قبل تفعيل؛ لا اختبار شخصي بمجرد فتح route المؤسسة |
| M10 حضور ومتابعة ولي الأمر | [attendancePersistence](../../server/platform/attendancePersistence.ts)، [attendanceRoutes](../../server/platform/routes/attendanceRoutes.ts)؛ attendance_sessions/attendance_records و004/005، parent_student_links | AttendancePage وParentDashboardPage؛ [attendance journey](../../test/attendance_teacher_parent_journey.test.ts)، [unlink/relink](../../test/parent_unlink_relink_journey.test.ts) | نحافظ؛ رحلة Preview وسحب العلاقة وتصحيح السجل مطلوبة؛ اختبارات fixtures ليست قبول متصفح/دور نشر فعلي |
| M11 AI مؤسسي وشخصي | [aiRoutes](../../server/platform/routes/aiRoutes.ts) requireAuth + requireOrg؛ [featureAuthorization](../../server/platform/ai/featureAuthorization.ts) يرفض GUEST/PENDING؛ [conversation](../../server/platform/ai/conversationPersistence.ts) و[usage](../../server/platform/ai/usagePersistence.ts) مقيدان بالمؤسسة | AIAssistantPage؛ [feature authorization](../../test/ai_feature_authorization.test.ts)، [conversation API](../../test/ai_conversation_api_postgres.test.ts) | نحافظ على المحرك المؤسسي؛ يحتاج الشخصي عقد ملكية/ميزانية واسترجاع وصرف استخدام؛ لا منح GUEST كل صلاحيات STUDENT. المزود والجودة والكلفة تحتاج تحققًا |
| M12 رفع وتنزيل ملفات | [storage persistence](../../server/platform/storage/persistence.ts)، library routes؛ storage_objects ومرجع library_resources | DigitalLibraryPage؛ اختبار library completion يستخدم بيئة تخزين اختبارية | نحافظ؛ تجربة مزود اختبار معزول وحقوق تنزيل وإبطال ورفض وصول؛ لا اعتبار mock تسليمًا حيًا |
| M13 إشعارات وتدقيق | [notificationService](../../server/platform/notificationService.ts) و[notificationRoutes](../../server/platform/routes/notificationRoutes.ts) → Map في [db](../../server/platform/db.ts)؛ [audit persistence](../../server/platform/auditLogPersistence.ts) → audit_logs | NotificationCenter؛ [RBAC notifications](../../test/rbac_integrity_postgres.test.ts) يفحص recipients داخل Map؛ [audit wiring](../../test/audit_log_durable_wiring.test.ts) فحص نصي للمسار | يحتاج بناء ديمومة إشعار داخل التطبيق. التدقيق موجود جزئيًا؛ لا نعيد بناء audit، ولا نعمم ديمومته على كل db.logAction |
| M14 لغة وهاتف وتشغيل | [ترجمات عامة](../../src/data/translations.ts)، AppPlatform/PersonalSpacePage/AIAssistantPage بها نصوص عربية وdir ثابت؛ [CI](../../.github/workflows/ci.yml) و[التشغيل](11-operations-quality.md) | mobile navigation اختبار مكونات؛ لا قياس وصول أو جهاز/شبكة أو استعادة في هذه المهمة | يحتاج تحقق/تطوير تدريجي لترجمة كل رحلة مرشحة والزمن والوصول والأداء والدعم والاستعادة؛ لا وصف المنصة ثنائية اللغة اعتمادًا على الموقع العام |

## 3. مطابقة النماذج المستهدفة بالجداول الحالية

مرجع المخطط الفعلي للمستودع: [migrate.ts](../../src/db/migrate.ts) يحمل [schema.sql](../../src/db/schema.sql) عند تأسيس 001 ثم يطبق ملفات migrations بالترتيب. ملف 001 نفسه تعليقات، وليس إنشاء الجداول كاملًا. عند وجود سجل 001 سابق لا نضمن تحديث جدول قديم بتعديل schema.sql؛ التغيير لبيئة قائمة يحتاج migration صريحة. لا تثبت هذه القراءة ما طُبق فعليًا في أي بيئة.

| مفهوم التصميم | مصدر حالي مثبت في SQL/persistence | قرار المطابقة |
| --- | --- | --- |
| Account / Membership / Organization | users / organization_memberships / organizations، وتعديلات 003 | KEEP/EVOLVE بعقد توافق؛ لا إعادة تسمية شاملة |
| StudentRecord / Enrollment / Family relation | student_profiles/student_records/student_enrollments/parent_student_links | EVOLVE بعد mapping الحقول والعلاقة؛ لا ندمج جداول الطالب عميانيًا ولا نساوي student_id تلقائيًا بـLearnerRef الجديد |
| Course / Lesson / Unit / LibraryAsset | courses/lessons/curriculum_units/library_resources/storage_objects | KEEP؛ ContentVersion/حقوق النشر العامة ليست حقولًا نفترض اكتمالها هنا |
| Assessment / OfficialGrade | assessments/assessment_grades/assignments/submissions | KEEP/EVOLVE؛ أسلوب التحويل من النتيجة للسجل الرسمي يحتاج عقد الشريحة |
| Quiz attempt / question bank | assessment_quizzes/quiz_questions/quiz_attempts/quiz_attempt_answers/question_bank_items في 007/008 | KEEP؛ لا إنشاء محرك آخر للاختبار الشخصي؛ يفصل السياق أولًا |
| Attendance | attendance_sessions/attendance_records، تعديلات 004/005 | KEEP؛ تحقق rollout والتاريخ والعزل |
| AI conversation / usage | ai_conversations/ai_messages/ai_usage/ai_document_chunks، و006 يضيف membership context | KEEP للمؤسسة؛ الملكية الشخصية ليست organization_id فارغًا بلا سياسة |
| Audit event | audit_logs ومسار recordAuditLog/listAuditLogs | KEEP؛ راجع تغطية الأحداث؛ gradebookRoutes ما زال يستدعي db.logAction في عدة عمليات |
| Notification | Map وإجراءات create/get/read/count؛ لا CREATE TABLE للإشعارات في schema.sql و001–008 المقروءة | ADD persistence ومخطط صريح؛ لا افتراض وجود جدول notifications في النشر |
| PersonalEnrollment / Progress / ContentVersion | لم تثبت كجداول ومسار شخصي متكامل في SQL والملفات المراجعة | ADD/EVOLVE بعقد ملكية وإصدارات بعد تصميم الشريحة؛ لا SQL من قاموس 09 مباشرة |

## 4. الفجوات والأولوية الموصى بها

| ID | الفجوة والدليل | الأثر على مرشح الإطلاق | المسار المقترح |
| --- | --- | --- | --- |
| R1-G01 | PERSONAL يعرض صفحة عضويات؛ routes التعلم requireOrg | المتعلم المستقل لا يملك الرحلة التعليمية المرشحة | تصميم/تنفيذ نشر مأذون وتعلم وتقدم في شرائح لاحقة؛ لا تعديل حراسة المؤسسة |
| R1-G02 | create/get/read/count للإشعار تستعمل Map فقط؛ لا schema إشعارات في المدخلات المقروءة | الإشعار وحالة قراءته ليسا دائمين عبر إعادة تشغيل العملية/تعدد النسخ | **PK13 حزمة مساندة مرشحة**، ترتيبها الأحدث في20 |
| R1-G03 | تدقيق durable موجود للقراءة ومسار محدد، وgradebookRoutes تستعمل db.logAction | لا إثبات تدقيق دائم لكل فعل حساس مرشح | حزمة مستقلة لحصر الأحداث الحرجة واختبارها؛ لا إعادة بناء audit كامل |
| R1-G04 | UI شخصية/AI عربية ثابتة، وAI/routes/usage مؤسسية | شروط اللغة وAI الشخصي غير مستوفاة بالمصدر الحالي | ترجمة الرحلات، وAI شخصي مأذون بعد محتوى/سياق وميزانية |
| R1-G05 | لم نتحقق من schema/دور DB/مزود/restore/حقوق محتوى/دعم فعلي | يمنع إعلان إطلاق جاهز أو تكلفة/سعة مؤكدة | سجل قبول في بيئة مأذونة وتعيين مسؤول ومصدر محتوى وميزانية |

هذه فجوات إصدار مقترح، لا بلاغات حوادث إنتاج ولا وصف كل منها بأنه P0. يتقدم أي عيب أمان/سلامة بيانات أشد مثبت على ترتيب البناء. لا يعالج إصلاح الإشعارات وحده فجوة التعلم المستقل أو التدقيق؛ تبقى معلنة في سجل الإصدار.

## 5. حزمة محددة قابلة للترشيح: حفظ الإشعارات داخل التطبيق

**لماذا تصلح كحزمة محددة؟** فجوة مثبتة بسلسلة منتج → خدمة → مخزن، محدودة ويمكن إثباتها بإعادة تشغيل وعزل ورفض، تخدم التشغيل المؤسسي الموجود، ولا تحتاج شراء مزود أو اختيار نموذج أرباح أو حقوق مكتبة عامة. وضوحها لا يجعلها أول أولوية للمنتج تلقائيًا ولا يعني جاهزية بقية R1. [الخريطة20](20-delivery-packages.md) تقارن المسار التعليمي وشروط الحماية والحزم المساندة؛ ترتيبها أحدث من توصية البدء السابقة هنا.

**الناتج المطلوب:** إشعار IN_APP أنشئ بنجاح يظل قابلًا للقراءة من مستلمه داخل المؤسسة بعد إغلاق العملية وبدء أخرى، وتبقى حالة القراءة والعدد متطابقين. PostgreSQL هو مصدره عند استخدامه؛ فشل قاعدة البيانات لا يتحول إلى نجاح محفوظ في الذاكرة.

**الحدود:** لا تغيير لصلاحيات البث أو عضويات المؤسسة، ولا إرسال SMS/WhatsApp، ولا شراء مزود، ولا منصة رسائل عامة، ولا ترحيل كامل audit. الإبقاء على أشكال استجابة v1 ومستهلكي NotificationCenter. durable outbox وربط إنشاء الإشعار بمعاملة الحدث التعليمي وتسليم البريد بضمان retries حزم منفصلة؛ هذه الحزمة لا تعد exactly-once أو تسليمًا خارجيًا أو عدم فقد حدث لم يُنشأ إشعاره أصلًا.

| نطاق ملفات التنفيذ المتوقع | التغيير المقصود بعد اعتماد الحزمة |
| --- | --- |
| `server/platform/notificationPersistence.ts` جديد مقترح | async create/list/unreadCount/markRead/markAllRead بسياق مؤسسة ومستلم موثوق؛ لا أخذ مالك من العميل |
| notificationService.ts وnotificationRoutes.ts | await التخزين قبل نجاح API؛ استمرار فحص broadcast recipients؛ عدم تحويل فشل SQL إلى Map أو رد نجاح |
| schema.sql وmigration تالية بالرقم المتاح عند التنفيذ | جدول دائم يطابق NotificationItem وملكية org/recipient ومؤشرات وقيود وRLS؛ مسار fresh install ومسار بيئة قائمة كلاهما يختبر |
| db.ts | Map تبقى adapter اختبار/تطوير إن لزم، وليست مصدر Production؛ فحص كل المستدعين قبل التعديل دون إعادة تقسيم الملف كله |
| test/rbac_integrity_postgres.test.ts واختبارات مستهدفة جديدة | استبدال assertions Map بما يناسب المسار الدائم دون تقليل اختبارات المنع الحالية؛ اختبار API وrestart/SQL failure/migration/RLS |
| scripts/test-identity-postgres.mjs | إدراج التغطية الجديدة في تشغيل PostgreSQL المعزول إذا احتاجت متغيراته؛ لا الاعتماد على اختبار متخطى |

شكل الجدول والقيود وتوقيع الدوال التفصيلي وخطة التوافق/التراجع تثبت في مواصفة الحزمة قبل الكود؛ هذه توصية نطاق، وليست migration جاهزة أو تصريح تنفيذ. يجب مراعاة أن users عالمية والعضوية مؤسسية؛ لا إضافة FK مفترضة تربط user.organization_id بالسياق الحالي دون فحص 003.

### دليل قبول الحزمة قبل اعتبارها جاهزة

1. اختبار يثبت فقد الإشعار في العملية الجديدة على السلوك القديم، ثم يثبت الحفظ والحالة/العدد على المسار الجديد؛ لا fixture يعيد تكوين Map كأنها بيانات دائمة.
2. إنشاء وقراءة وتحديد مقروء/الكل للمستلم الصحيح؛ رفض مستخدم آخر في المؤسسة ومؤسسة أخرى وسياق شخصي وعضوية مسحوبة، مع اختبار دور DB غير مالك الجداول.
3. تكرار markRead وmarkAllRead لا يفسد العدد؛ فشل SQL للإنشاء/القراءة/التحديث يظهر فشلًا صريحًا، ولا أثر ناجح في Map عند وجود PostgreSQL.
4. اختبار migration على قاعدة قائمة وfresh schema في PostgreSQL معزول، وفهارس وقيود وسياسات؛ لا تشغيل إنتاج.
5. استمرار RBAC للبث واستجابة API وواجهة العدد/قائمة الإشعارات؛ إثبات عدم الاعتماد على ذاكرة نسخة خادم بعينها.
6. focused tests ثم lint/test/build وPostgreSQL gates وCI، وبعدها قبول واجهة في Preview مأذونة. التراجع يحفظ البيانات ولا يسقط الجدول عميانيًا.

لا تقدير ساعات أو تكلفة نهائية بلا توفر منفذ وبيئة ومواصفة؛ لا حاجة إلى خدمة مدفوعة جديدة لهذا التصميم بحد ذاته. تكلفة التخزين/التشغيل الفعلية تعتمد على المزود والاستخدام والاحتفاظ وتدرس قبل النشر.

## 6. ما أثبتناه وما لم نثبته بالاختبارات

- CI [42374561652](https://github.com/rtiqa/rtiqa-website/actions/runs/42374561652) نجح على رأس التخطيط `62ff1f448f2f82d5bab5cdcb85d3e5d9e8b2b427` قبل هذه الإضافة. فُحصت نتيجة خطوات typecheck/build/Docker/tests وPostgreSQL identity/security وquiz guards وRLS. المصدر البرمجي لذلك الرأس مطابق لأساس التطبيق لأن تغييرات #172 توثيق فقط؛ هذا لا يثبت صحة كل متطلب تصميم أو نجاح تشغيل حقيقي.
- npm test يختار `test/*.test.ts`؛ بعض ملفات PostgreSQL تتخطى بلا URL معزول. runner الافتراضي يدرج quiz_journey وAI conversation وملفات أكاديمية أخرى، وخطوة --rls تضيف ملف test/isolated المحدد. لا نستنتج تنفيذ كل test/isolated من نجاح npm test وحده.
- اختبارات academic/library/gradebook المسماة completion تستخدم PGlite وإبدال pg في أجزاء منها؛ attendance/parent journeys تشمل fixtures وReact hosts. هذه أدلة مفيدة ذات حدود، وليست متصفحًا حقيقيًا أو PostgreSQL runtime role لكل رحلة. اختبار audit wiring يقرأ النص، فلا نعتبره اختبارًا لديمومة كل حدث.
- لم نشغل اختبارات التطبيق محليًا ولم ننفذ migrations أو نفتح Preview أو نرسل بريدًا/AI حقيقيًا. تحقق هذه المهمة: نسخ المصدر وبصماتها، الروابط وأسماء الأدلة، وفحوص اتساق وثائق التصميم. CI للرأس الذي يحمل هذه الإضافة يُسجل منفصلًا.

أصبحت التفاصيل في [مواصفة N1](../superpowers/specs/2026-11-07-durable-in-app-notifications-design.md) و[خطتها](../superpowers/plans/2026-11-07-durable-in-app-notifications.md). تحسمان إعادة استخدام client البث والتسليم بعد commit وتصحيح العدد/الأخطاء/السياق في الواجهة؛ لا تعيدان بناء التوثيق العام.

## 7. الحالة والتسليم التالي

تمت المطابقة المحددة والتوصية، وأصبحت مواصفة N1 وخطتها جاهزتين للمراجعة. تبقى قرارات نطاق الإصدار والموارد وحقوق المحتوى وبوابات تشغيله مفتوحة. أوصي بمراجعة20 وتثبيت الموجة القريبة؛ تظل N1/PK13 مرشحة ذات خطة مفصلة، وتنفذ فقط عند اختيارها بحسب الأولوية والنطاق والموارد. لا نفتح فرع تنفيذ أو نغير الكود أو schema ضمن هذه الحزمة التوثيقية، ولا ندمج #172 أو ننشره تلقائيًا.
