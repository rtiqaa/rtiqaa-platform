# Durable In-App Notifications — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans لتنفيذ الخطة خطوة بخطوة بعد مراجعة المواصفة. لا تفتح تنفيذًا تلقائيًا لمجرد وجود الخطة.

**Goal:** حفظ إشعارات IN_APP وحالة قراءتها في PostgreSQL مع استمرار API v1 وعزل المؤسسة والمستلم، دون نجاح زائف عند فشل التخزين.

**Architecture:** persistence منفصلة تستعمل PostgreSQL الحالي ومعاملات tenant. البث يمرر الاتصال المحجوز للتحقق إلى الإدخال ويؤجل أي EMAIL إلى ما بعد commit؛ الواجهة تعتمد العدد الخادمي وتحمي استجابات السياق القديم. Map تبقى للتطوير/الاختبار بلا إعداد DB فقط.

**Tech Stack:** TypeScript، Express، pg/PostgreSQL، React، node:test/tsx، أدوات PostgreSQL المعزولة الموجودة؛ لا dependency جديدة.

**Spec:** [مواصفة N1](../specs/2026-11-07-durable-in-app-notifications-design.md). يقرأ المنفذ المواصفة والخطة معًا.

الخطة تخص PK13/N1؛ راجع [خريطة الحزم20](../../design/20-delivery-packages.md) قبل اختيارها للتنفيذ. ليست أمرًا تلقائيًا للبدء بها ولا بديلًا لخريطة جميع المراحل.

## Global Constraints

- أساس الدراسة main `5a4cb6b37f96762d8f68b90519669c41cc3ed511`؛ يعاد تثبيت main الصحي وopen work قبل التنفيذ، ولا يعاد جرد كل المشروع إن لم يتغير المصدر المؤثر.
- التنفيذ المقترح بصفة أصلية في جلسة العمل، مع مراجعة مستقلة للحزمة قبل تسليمها. هذا اقتراح أسلوب تنفيذ، لا تغيير لطريقة المستخدم أو تفويض بدمج/نشر.
- الفرع المستهدف عند بدء التنفيذ `fix/durable-in-app-notifications`، مستقل عن فرع التخطيط. إذا وجد فرع لنفس المهمة يُستأنف بعد التحقق بدل تكراره.
- no Production changes، no migration execution in Production، no paid provider، no merge دون إذن المالك. كل قواعد AGENTS.md والأمان وTLS والعزل مستمرة.
- لا تغيير /api/v1 أو الاستجابة typed؛ الاستثناء المقصود تحقق limit/filter ورسائل فشل التخزين ونص حفظ البث كما في المواصفة.
- RLS للمؤسسة وWHERE للمستلم؛ لا ادعاء أن tenant RLS وحدها تعزل مستخدمي المؤسسة نفسها.
- لا fallback بعد فشل DB معدة، ولا auto schema bootstrap ولا import seed/Map، ولا إرسال خارجي قبل commit.
- migration المتوقعة 009_durable_notifications.sql؛ يعاد التحقق من الرقم قبل إنشاء الملف، مع مطابقة schema.sql للتأسيس.
- مواصفة N1 وخطة التنفيذ وثيقتان مرجعيتان؛ إذا لم تكونا مدمجتين تُرفقان بفرع التنفيذ بإصدارها المحدد دون سحب بقية تعديلات فرع التخطيط أو تغيير main ضمنيًا.

## Review Focus

1. pool=1 مع بث متعدد المستلمين: لا nested connection أو SMTP داخل حراسة DB؛ اختبار T2.
2. عمليات mark متكررة/متزامنة ووصول إشعار جديد: أول readAt ثابت والعدد من SQL لا decrement/صفر ثابت؛ T1/T3.
3. تبديل المؤسسة أو المستخدم مع delayed poll/mutation/broadcast: لا بيانات أو نجاح من السياق السابق؛ T3.
4. قاعدة قائمة أو جدول جزئي أو fresh schema: migration لا تسجل نجاحًا متخيلًا ولا تمسح بيانات؛ T1.
5. تعطل SQL/الاتصال أو غياب schema: فشل واضح دون تسريب خطأ SQL أو نجاح Map/empty/واجهة؛ T1/T2/T3.

---

## خريطة الملفات والمسؤوليات

| الملف | مسؤولية التغيير |
| --- | --- |
| `server/platform/notificationPersistence.ts` جديد | SQL/DTO وتقييد النطاق ومعاملة/اتصال قابل لإعادة الاستخدام وadapter الذاكرة المحدود |
| `src/db/schema.sql` و`src/db/migrations/009_durable_notifications.sql` جديد | جدول/قيود/فهارس/RLS متطابقة للتأسيس والترقية |
| `server/platform/notificationService.ts` | فصل persistBroadcast عن deliverPersisted، والإبقاء على send/broadcast wrappers |
| `server/platform/rbacPersistence.ts` | إضافة client اختياري إلى callback البث فقط دون تغيير قواعد التفويض |
| `server/platform/routes/notificationRoutes.ts` | async persistence، أخطاء عامة، تحقق query، external effects بعد commit |
| `src/platform/components/NotificationCenter.tsx` | العدد الخادمي والأخطاء وإعادة المحاولة وsequence/context guards |
| `test/notification_persistence_postgres.test.ts` جديد | schema/SQL/ملكية/ديمومة/تكرار وفشل |
| `test/notification_api_postgres.test.ts` جديد | auth/API/broadcast transaction/rollback/connection reuse وأخطاء |
| `test/notification_center_ui.test.ts` جديد | أخطاء ونتائج الخادم وطلبات متأخرة وتبديل السياق |
| `test/rbac_integrity_postgres.test.ts` و`test/phase4_intelligent_platform.test.ts` | نقل assertions Map لمسار SQL عند وجود DB مع حفظ denied cases؛ إبقاء legacy memory test مقصودًا إن كان بلا DB |
| `scripts/test-identity-postgres.mjs` | تضمين اختبارات SQL الجديدة في قائمة التشغيل الافتراضية؛ لا تعديل حدود البيئة المعزولة |
| `docs/ACTIVE_WORK.md` و`docs/DATABASE.md` | نتائج التنفيذ الفعلية وmigration جديدة؛ لا تحديث حالة Production بلا دليل |

لا تغيير متوقع لـdb.ts أو types الحالية أو api.ts إلا إذا أثبتت اختبارات التوافق حاجة صغيرة محددة؛ Map تبقى adapter لا يعاد تصميمها. لا نقل مجلدات أو فصل ملفات كبيرة ضمن هذه الحزمة.

### T1 — مخطط وتخزين دائم مستقل مع دليل restart

**Files:** Create persistence/migration/notification_persistence_postgres.test.ts؛ Modify schema.sql وrunner.

**Interfaces:**
- Consumes: NotificationItem/NotificationType/NotificationChannel من `server/platform/types.ts`، وPoolClient وgetPostgresPool/withTenantClient الموجودة.
- Produces: NotificationScope/CreateInput/ListFilter/ListResult/MarkResult/MarkAllResult وnotificationPersistence.create/createMany/listForRecipient/unreadCount/markRead/markAllRead بالتوقيعات الحرفية في المواصفة.

- [ ] **1. تثبيت baseline وملكية الملفات.** اقرأ اتفاق المستودع وفروع العمل ومصدر الملفات المحددة وCI؛ ثبت SHA وابنِ بيئة اختبار معزولة وفق runtime المستودع. أنشئ الفرع المعزول، دون main أو حذف عمل مجهول. المتوقع: نطاق واضح وbaseline قابل لإعادة التشغيل.
- [ ] **2. اكتب اختبارات فاشلة للـschema والديمومة.** أسماء `fresh_and_upgrade_schema_match`, `partial_schema_fails_without_dropping_data`, `persists_across_two_node_processes`, `does_not_import_memory_seed`, `enum_defaults_dto_and_fk_cascades`. العملية الأولى تنشئ إشعارًا وتغلق؛ الثانية تستورد التطبيق في process جديد وتقرأ نفس ID وحالة قراءة من قاعدة واحدة، دون مشاركة heap. يمنع الاختبار fixture تعيد إنشاء الإشعار قبل القراءة. يثبت اختبار DTO defaults وJSON/القنوات/كل NotificationType وقيم role والوقت، ورفض القيم غير الصالحة؛ ويحذف مستخدمًا/مؤسسة في fixture ليثبت FK notifications المحددة دون تغيير سجل أكاديمي خارج قواعده القائمة.
- [ ] **3. شغّلها وتحقق من فشل مرتبط بالفجوة.** `node scripts/test-identity-postgres.mjs test/notification_persistence_postgres.test.ts`؛ المتوقع FAIL لغياب جدول/persistence أو عدم الديمومة، لا failure استيراد أداة أو غياب Docker. إذا كانت بيئة التشغيل محجوبة يسجل blocker ولا يدعى red/green.
- [ ] **4. نفذ schema/migration وcreate/createMany وDTO.** تحقق من النوع/JSON/قنوات/أزمنة وحدود scope، وINSERT لا يستخدم اتصالًا جديدًا مع client موجود؛ createMany تمنع خلط المؤسسات وتكون atomic. تحقق Shape الجدول الموجود قبل تسجيل migration؛ لا DROP.
- [ ] **5. أضف اختبارات read/mutation والفشل والعزل.** أسماء `recipient_scope_and_revocation`, `tenant_rls_runtime_role_and_pool_reuse`, `stable_order_and_snapshot_count`, `mark_read_is_idempotent`, `mark_all_reports_remaining_unread`, `configured_db_failure_never_uses_map`. استعمل إشعارين غير مقروءين ثم mark واحد مرتين: العدد =1 في المرتين وreadAt ثابت؛ read-all updatedCount=1 ثم 0 عند التكرار. نسق barrier لإنشاء إشعار بعد UPDATE read-all وقبل count وتوقع العدد الفعلي لا صفرًا مفروضًا. snapshot list/count تختبر وصول إدخال متزامن دون قائمة/عدد من snapshots مختلفة.
- [ ] **6. شغل الاختبارات الجديدة قبل تنفيذ بقية الدوال وتحقق من فشلها المحدد.** نفس أمر runner؛ المتوقع فشل الدالة/القيد المقصود، لا تخطي suite.
- [ ] **7. نفذ list/count/mark/read-all.** SQL snapshot واحدة للقائمة والعدد؛ WHERE لكل مؤسسة/مستلم وعضوية فعالة؛ first readAt محفوظ وCOUNT من SQL. عند production بلا pool أو DB configured failure ارمِ خطأ مصنفًا؛ adapter Map فقط في غير الإنتاج بلا إعداد DB. حصر هذا القرار مرة واحدة داخل persistence.
- [ ] **8. أعد أمر T1.** المتوقع PASS بلا skipped SQL cases، مع runtime role غير مالك وقيود الجدول وفشل pool/query/shape، وتحقق أن reused client لا يبدأ/ينهي المعاملة الخارجية.
- [ ] **9. سجل commit مركزًا.** أضف الملفات المذكورة بالاسم فقط؛ `git diff --check` ثم commit بعنوان `feat(notifications): persist in-app notifications with tenant scope`؛ لا push إلى main.

### T2 — ربط API والبث بنفس المعاملة دون تضعيف RBAC

**Files:** Modify notificationService.ts وnotificationRoutes.ts وrbacPersistence.ts وrbac_integrity_postgres.test.ts وphase4_intelligent_platform.test.ts؛ Create notification_api_postgres.test.ts؛ تحديث runner إن لزم من T1.

**Interfaces:**
- Consumes: واجهات T1 أعلاه وwithAuthorizedBroadcast الحالية.
- Produces: callback `(recipients?: Array<{id:string;role:UserRole}>, client?: PoolClient) => Promise<T>`؛ service.persistBroadcast(options,client?) → Promise<NotificationItem[]>، deliverPersisted(items) → Promise<void>، وsend/broadcast الحاليان محفوظان حسب المواصفة. v1 envelopes ثابتة.

- [ ] **1. اكتب اختبارات فاشلة API/broadcast.** `personal_peer_other_tenant_and_revoked_denied`, `broadcast_pool_one_reuses_client`, `broadcast_insert_failure_rolls_back_all`, `email_runs_only_after_commit`, `database_failure_is_sanitized_503`, `v1_shapes_and_query_validation`. ضع حد زمن اختبار pool1 =10 ثوانٍ مع تنظيف في finally كي لا يعلق CI. عداد الاتصال داخل guard لا يزيد، ولا provider call عند rollback. استخدم email fake لا إرسال حقيقي.
- [ ] **2. شغل اختبارات T2.** `node scripts/test-identity-postgres.mjs test/notification_api_postgres.test.ts`؛ المتوقع FAIL في الربط/الديمومة/الفشل المقصود، وليس hanging test. لا تغير pool عام أو تزيده لإخفاء التعطل.
- [ ] **3. مرر client من withAuthorizedBroadcast.** تغيير callback إضافي اختياري فقط؛ يبقى فحص الدور والصف وteacher assignments والجمهور الفعال كما هو. لا إعادة قراءة recipients عبر اتصال آخر داخل callback.
- [ ] **4. افصل الخدمة.** persistBroadcast يحفظ الدفعة فقط باستخدام T1؛ deliverPersisted يجرب EMAIL بعد commit ويتعامل معه best effort؛ send/broadcast wrappers تحفظ التوافق. لا إرسال في transaction، ولا retry مجهول للرسائل، ولا دور لنصوص العميل في تحديد المالك.
- [ ] **5. حوّل routes إلى async وربطها بالتخزين.** scope من req الموثوق. تحقق limit بصيغة عشرية canonical دون whitespace/sign/leading zeros ثم integer1–200؛ غائب=50. unreadOnly غائب/true/false فقط. بعد الفشل الأخطاء والحالات حرفيًا من المواصفة بلا SQL الخام؛ بعد read-all العدد الفعلي. رسالة البث تقول حفظ لا تسليم بريد.
- [ ] **6. انقل اختبارات RBAC التي تستخرج notices من Map إلى query/async persistence في وضع PostgreSQL.** حافظ على كل assert denied، وتحقق empty/no side effects بعد رفض البث. اختبارات phase4 بلا DB تبقى adapter مقصودة؛ لا تمسحها كي تجعل SQL ناجحًا.
- [ ] **7. شغل الجوار.** `node scripts/test-identity-postgres.mjs test/notification_api_postgres.test.ts test/notification_persistence_postgres.test.ts test/rbac_integrity_postgres.test.ts` ثم `npx tsx --test --test-concurrency=1 test/phase4_intelligent_platform.test.ts`. المتوقع PASS، وتسجيل حالات SQL التي نفذت لا الاكتفاء بعنوان suite.
- [ ] **8. سجل commit مركزًا.** الملفات المعدلة بالاسم و`git diff --check`؛ العنوان `fix(notifications): reuse broadcast transaction and await durable writes`.

### T3 — واجهة صادقة تحت الفشل والتكرار وتبديل السياق

**Files:** Modify NotificationCenter.tsx؛ Create notification_center_ui.test.ts، مع استخدام نمط React/pageJourneyHost الموجود. لا dependency UI جديدة.

**Interfaces:**
- Consumes: ردود v1 وPlatformAuthContext القائمة؛ API get/list/count/mark/read-all/broadcast الموجودة.
- Produces: props NotificationCenter الحالية دون تغيير؛ state مع سياق user+org+activeContext وحماية ترتيب نتائج الطلبات، error/retry وعدد يعتمد الخادم.

- [ ] **1. اكتب اختبارات فاشلة.** `uses_server_count_after_repeated_mark`, `read_all_does_not_force_zero`, `fetch_failure_is_not_empty_success`, `mutation_failure_keeps_read_state`, `ignores_delayed_poll_after_newer_count`, `context_switch_discards_delayed_list_mark_and_broadcast`, `unmount_cleans_polling`. fake رد mark بعدده=2 رغم أن المعروض قبل الطلب=2: يبقى2 ولا يصبح1. fake read-all بعدده=1: يبقى1 ولا يصبح0؛ reload يعكس النتيجة الفعلية.
- [ ] **2. شغل الاختبار قبل التغيير.** `npx tsx --test --test-concurrency=1 test/notification_center_ui.test.ts`؛ المتوقع FAIL لقيم العدد/الخطأ/الاستجابة القديمة، لا fail لتجهيز mock auth.
- [ ] **3. نفذ scope/sequence guards والأخطاء.** امسح الحالة عند تبديل السياق، وتجاهل نتائج scope قديم أو count request أقدم. حدث العدد من رد الخادم ثم refresh؛ لا نجاح optimistic لطلب فاشل. أظهر فشل القراءة/الحفظ وإعادة المحاولة؛ polling failure لا يصفر آخر عدد معروف. نظف interval وbroadcast timer عند unmount/التبديل.
- [ ] **4. أعد أمر T3 واختبار تنقل الجوار.** `npx tsx --test --test-concurrency=1 test/notification_center_ui.test.ts test/mobile_personal_navigation.test.ts`؛ المتوقع PASS مع تبديل المستخدم والمؤسسة وresponses تأخرت فعليًا بوعود مضبوطة دون sleeps.
- [ ] **5. سجل commit مركزًا.** `git diff --check` والملفات المحددة؛ العنوان `fix(notifications): show server counts and ignore stale context responses`.

## إغلاق الحزمة وتسليم PR

- [ ] راجع N01–N10 واربط كل بند بملف اختبار ونتيجة فعلية؛ لا تسجل checkbox مكتملة دون دليل SHA/بيئة.
- [ ] شغل `npm run lint` و`npm test` و`npm run build` والـPostgreSQL runner الافتراضي و`node scripts/test-identity-postgres.mjs --rls`؛ build بلا DATABASE_URL/DIRECT_DATABASE_URL ومع RUN_MIGRATIONS=false كما في CI. لا تستخدم Production لتجاوز fixture أو TLS.
- [ ] راجع diff كاملًا، ثم مراجعة مستقلة مركزة للحزمة؛ أصلح أي Critical/Important وأعد فقط الاختبارات المتأثرة قبل CI.
- [ ] حدث ACTIVE_WORK/DATABASE بأسماء migration وحالة التنفيذ والاختبارات الحقيقية دون ادعاء تطبيقها في النشر، وافتح PR مستقلًا مع scope/rollback/الاختبارات/القيود. لا merge.
- [ ] افحص CI للرأس النهائي، ثم قبول NotificationCenter في Preview مأذونة: حفظ/قراءة/refresh/تبديل سياق/خطأ واضح. إن لم تتوفر Preview يسجل ذلك Not release-ready بدل وصف النتيجة مكتملة تشغيلًا.
- [ ] قدم للمالك نتيجة Ready for Review أو Not Ready، وSHA وCI والقيود. نشر migration/الكود وتفعيل الميزة قرار مستقل بخطة تحقق؛ لا drop للجدول عند التراجع.

هذه الخطة لم تنفذ أي خطوة برمجية أو اختبار تطبيق بعد. المواصفة الحالية تحسم التصميم الهندسي، ويُعرض نطاقها للمراجعة قبل بدء التنفيذ؛ لا نعيد كتابة الخطة العامة أو نفتح جولة أسئلة عن الرؤية.
