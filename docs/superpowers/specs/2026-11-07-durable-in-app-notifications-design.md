# مواصفة حفظ الإشعارات داخل التطبيق — N1

التاريخ: 2026-11-07. الحالة: **مواصفة تنفيذ للمراجعة؛ لا كود أو SQL منفذ بهذه الوثيقة**. أساس التطبيق `5a4cb6b37f96762d8f68b90519669c41cc3ed511`. تكمل [مطابقة R1](../../design/19-r1-source-map.md)؛ بعد مراجعتها تُستخدم [خطة N1](../plans/2026-11-07-durable-in-app-notifications.md). لا تثبت هذه الوثيقة جاهزية بقية R1.

هذه المواصفة تخص PK13/N1 في [خريطة الحزم20](../../design/20-delivery-packages.md). جاهزية تفاصيلها لا تعني اختيارها أولًا؛ الخريطة الحالية تحكم الأولوية، وتبقى قواعدها التقنية كما هي.

## الهدف والحدود

إذا نجح حفظ إشعار IN_APP، يبقى موجودًا للمستلم نفسه في المؤسسة نفسها بعد إنهاء العملية وتشغيل أخرى، وتبقى حالة القراءة والعدد صحيحتين. فشل SQL لا يعيد نجاحًا أو يرجع إلى Map عندما يكون PostgreSQL هو المسار المختار.

نحافظ على API v1 وأدوار المؤسسة والتحقق من recipients في البث. تدخل الحزمة: مخطط دائم، persistence صغيرة، ربط الخدمة والـroutes، تصحيح محدود لواجهة العدد/الأخطاء/تبديل السياق، واختبارات فعلية للديمومة والعزل والفشل. لا شراء مزود أو تعديل إنتاج أو إعادة تقسيم db.ts، ولا outbox أو ضمان تسليم بريد أو exactly-once أو replay للأحداث التعليمية.

البدائل: جعل db.ts كله async يوسع الأثر على المستهلكين؛ إضافة مخزن جديد تكرر البنية والتكلفة؛ persistence منفصلة على PostgreSQL الحالي تحفظ الحدود. التوصية المعتمدة هندسيًا لهذه المسودة هي الأخيرة؛ اعتماد نطاق التنفيذ من المالك ما زال منفصلًا.

## الواقع الذي يحدد التصميم

- notificationService.send وnotificationRoutes تستعمل إجراءات Map في db.ts. توجد seed إشعارات تجريبية؛ لا تُنقل إلى SQL تلقائيًا.
- withAuthorizedBroadcast في rbacPersistence يحتفظ باتصال withTenantClient حتى اكتمال callback. فتح اتصال آخر من callback قد يعلق عند pool=1؛ تمرر هذه الحزمة الاتصال نفسه.
- NotificationCenter ينقص unreadCount محليًا بعد markRead ويضع صفرًا بعد read-all، ويخفي فشل fetch. هذا لا يفي بحالات التكرار والتزامن وفشل SQL.
- المستخدم عالمي؛ عضويته بالمؤسسة ليست user.organization_id. جدول 001 الفعلي يحمّل من schema.sql، والبيئة القديمة تحتاج migration مستقلة.

## جدول notifications المستهدف

نفس التعريف في schema.sql للتأسيس و`src/db/migrations/009_durable_notifications.sql` للبيئة القائمة. رقم 009 متاح عند الأساس الحالي؛ يعاد فحصه قبل التنفيذ ويعدل الرابط إن سبقته migration أخرى. هذا اسم ملف مستهدف وليس ملفًا موجودًا الآن.

| الحقل | النوع والقاعدة |
| --- | --- |
| id | varchar(64) PRIMARY KEY؛ UUID مولد من الخادم مع prefix `notif_`، لا Date.now/Math.random للإنتاج |
| organization_id | varchar(64) NOT NULL REFERENCES organizations(id) ON DELETE CASCADE |
| recipient_id | varchar(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE؛ لا FK على users.organization_id |
| recipient_role | varchar(32) NULL؛ لقطة وصفية من UserRole الحالي، لا تمنح صلاحية |
| type | varchar(32) NOT NULL؛ قيم NotificationType التسع الحالية فقط |
| title / body | text NOT NULL؛ لا نص فارغ بعد trim؛ لا حد طول جديد مخترع ضمن ترحيل التوافق |
| data | jsonb NOT NULL DEFAULT '{}'؛ JSON object فقط |
| channels | jsonb NOT NULL DEFAULT '["IN_APP"]'؛ array غير فارغة من IN_APP/EMAIL/SMS/WHATSAPP فقط؛ وصف مطلوب لا دليل تسليم |
| read_at | timestamptz NULL؛ عدم وجوده = غير مقروء؛ لا عمود is_read متنافس |
| created_at | timestamptz NOT NULL DEFAULT clock_timestamp()؛ وقت الخادم |

تثبت CHECK لقيم type والrole إن لم يكن NULL وdata/channels وعدم فراغ النصوص في تعريف مشترك متطابق. DTO يعيد NotificationItem الحالي: organizationId/recipientId/camelCase، isRead = read_at !== null، وأزمنة ISO، ويحذف readAt عندما NULL. لا نضيف createdAt أو id يتحكم بهما العميل.

فهارس: `(organization_id,recipient_id,created_at DESC,id DESC)` للقائمة، وفهرس جزئي بنفس بادئة المؤسسة/المستلم WHERE read_at IS NULL للعدد. الترتيب ثابت created_at DESC ثم id DESC؛ لا pagination جديدة بهذه الحزمة.

RLS: ENABLE وFORCE على notifications، سياسة tenant USING/WITH CHECK تقارن organization_id بـNULLIF(current_setting('app.current_tenant_id',true),''). العزل بين مستلمين في المؤسسة نفسها تفرضه حراسة الطلب وWHERE organization_id/recipient_id في كل read/update؛ **لا ندعي أن tenant RLS وحدها تعزل مستلمين يشتركان في tenant**. قاعدة البيانات ليست API متاحة للمستخدمين مباشرة. لا تخفيف لدور runtime أو جعله مالكًا لتجاوز السياسات.

عند وجود جدول جزئي أو غير متوافق، تفشل migration بفحص shape/constraints بدل تسجيل نجاح زائف من IF NOT EXISTS. لا drop أو مسح لإصلاح التعارض. اختبارات fresh schema ثم migration، وbaseline قائم ثم migration، وpartial-schema rejection مطلوبة. لا نستورد Map أو fixtures إلى الإنتاج، ولا نمحو بيانات قديمة إن ظهرت من مصدر آخر؛ تُعرض لأي انتقال مستقل.

## واجهات persistence والتخزين

ملف جديد صغير `server/platform/notificationPersistence.ts`، وتبقى NotificationItem/Type/Channel من types.ts الحالية.

```ts
type NotificationScope = { organizationId: string; recipientId: string };
type NotificationCreateInput = Omit<NotificationItem, 'id' | 'createdAt' | 'isRead' | 'readAt'>;
type NotificationListFilter = { unreadOnly: boolean; limit: number };
type NotificationListResult = { items: NotificationItem[]; unreadCount: number };
type NotificationMarkResult = { found: boolean; unreadCount: number };
type NotificationMarkAllResult = { updatedCount: number; unreadCount: number };

notificationPersistence.create(input: NotificationCreateInput, client?: PoolClient): Promise<NotificationItem>;
notificationPersistence.createMany(inputs: NotificationCreateInput[], client?: PoolClient): Promise<NotificationItem[]>;
notificationPersistence.listForRecipient(scope: NotificationScope, filter: NotificationListFilter): Promise<NotificationListResult>;
notificationPersistence.unreadCount(scope: NotificationScope): Promise<number>;
notificationPersistence.markRead(scope: NotificationScope, id: string): Promise<NotificationMarkResult>;
notificationPersistence.markAllRead(scope: NotificationScope): Promise<NotificationMarkAllResult>;
```

هذه توقيعات تصميم، وليست TypeScript جاهزة للصق كما هي. input يأتي من خدمة موثوقة فقط؛ scope من req.organization/req.user، لا body/query/header منفردًا. الخادم يعيد التحقق من العضوية الحالية كما في المسار القائم؛ استعلامات القراءة/التحديث تقيد المؤسسة والمستلم وتتحقق من مستخدم فعال وعضوية ACTIVE في المؤسسة. لا تُحذف الإشعارات عند تعليق العضوية؛ تصبح غير متاحة ويختبر ذلك بعد السحب.

create/createMany تتحقق من وجود مستلم فعال بعضوية ACTIVE في المؤسسة قبل الكتابة، ولا تعتمد recipientRole كدليل سلطة. أي مستلم غير مؤهل يرفض العملية بخطأ NOTIFICATION_RECIPIENT_UNAVAILABLE؛ createMany كلها في معاملة واحدة، وليس نجاحًا جزئيًا معلنًا. جهة الاستدعاء مسؤولها تحديد الجمهور المأذون، لا أن persistence تمنح مستخدمًا حق البث.

بوجود client تستعمل الكتابة الاتصال نفسه دون BEGIN/COMMIT/release أو pool.connect إضافية؛ مالك المعاملة الخارجية مسؤول commit/rollback. بدونه تستخدم withTenantClient للمؤسسة. createMany ترفض خلط مؤسسات في دفعة واحدة. لا HTTP/SMTP أو query هوية عبر اتصال جديد داخل callback البث الممسك بالاتصال.

listForRecipient ترجع items والعدد من snapshot SQL واحدة (استعلام واحد/CTE)، بما في ذلك القائمة الفارغة؛ meta.total لاحقًا هو طول items لا إجمالي محفوظات المؤسسة. unreadCount عدد كل غير المقروء للمستلم، لا عدد الصفحة المعروضة.

markRead يقيّد org+recipient+id؛ تكراره على إشعار مقروء يرجع found=true ويحفظ أول read_at. مفقود أو إشعار مستلم آخر يرجع found=false دون تمييز. markAllRead يحدث غير المقروء فقط ويعيد عدد الصفوف التي تغيرت بالفعل. بعد mutation تحسب unreadCount من SQL داخل المعاملة؛ قد تكون غير صفر إذا وصل إشعار جديد، ولا نثبت صفرًا في الرد. لا ضمان snapshot أبدي بين عمليتين متزامنتين؛ يحصل العميل على أحدث نتيجة طلب مقبولة ثم refresh.

قرار backend: إن كان PostgreSQL متاح الإعداد يُستخدم وحده؛ تعطل pool/query أو غياب الجدول يفشل صراحة. Production بلا pool يفشل NOTIFICATION_DATABASE_UNAVAILABLE. في test/development بلا إعداد قاعدة بيانات فقط يجوز adapter Map الحالي للتوافق؛ لا fallback بعد فشل اتصال معد ولا bootstrap جدول من request. اختيار المسار يعتمد إعداد القاعدة قبل محاولة الاتصال، لا catch يحول الفشل إلى ذاكرة.

## البث والخدمة والمعاملة

تتوسع callback الخاصة بـwithAuthorizedBroadcast بإضافة معامل ثانٍ اختياري `client?: PoolClient`، مع إبقاء argument recipients الحالي. PostgreSQL يمرر recipients المحسوبة وclient، والفرع غير PostgreSQL يمرر undefined للاتصال. لا إعادة تصميم authorizedCourse أو قواعد دور المعلم أو التحقق من الصف.

```ts
NotificationService.send(options: SendNotificationOptions): Promise<NotificationItem>;
NotificationService.persistBroadcast(options: BroadcastNotificationOptions, client?: PoolClient): Promise<NotificationItem[]>;
NotificationService.deliverPersisted(items: NotificationItem[]): Promise<void>;
NotificationService.broadcast(options: BroadcastNotificationOptions): Promise<{ count: number }>;
```

send يحفظ أولًا ثم يجرب تسليم EMAIL كما في السياسة الحالية. persistBroadcast يحول recipients الموثوقة إلى inputs ثم createMany؛ عندما client موجود يجب أن تكون recipients محددة، ويمنع إعادة جلب الجمهور عبر identity/pool آخر. للتوافق الداخلي دون client يمكن حل الجمهور عبر identity قبل فتح معاملة الكتابة، وفق التصفية الحالية؛ لا يدخل العميل المباشر لهذه الدالة.

مسار API للبث: تحقق body والحراسات الحالية → withAuthorizedBroadcast(..., (recipients,client) => persistBroadcast(...)) → اكتمال commit → deliverPersisted → رد. واجهة broadcast العامة القديمة تبقى wrapper لحفظ ثم تسليم، ولا تستخدم داخل المعاملة الخارجية. معالجة EMAIL best effort بعد commit لا تقلب نجاح الحفظ إلى فشل، ولا تعيد إرسال تلقائيًا عند مهلة مجهولة. SMS/WhatsApp لا تُضاف لهما خدمة هنا ولا يُدعى تسليمهما.

recipientsCount عدد الإشعارات المحفوظة المأذونة، وليس عدد الرسائل الخارجية المسلمة. نص النجاح: «تم حفظ الإشعار إلى {count} مستلم.» لا «تم تسليم البريد». فشل حفظ عنصر في الدفعة يرجع rollback لكل IN_APP ولا يرسل بريدًا. إعادة طلب بث بعد فقد الرد قد تكرر إشعارًا؛ لا نعد بمنع ذلك دون idempotency/outbox مستقلين، ولا نضيف retry تلقائيًا.

## API والأخطاء والتوافق

المسارات `/api/v1/notifications` الحالية تبقى مع requireAuth وrequireOrg القائمة في index.ts. الأشكال:

| العملية | شكل نجاحها المحفوظ |
| --- | --- |
| GET / | `{success:true,data:items,meta:{total:items.length,unreadCount}}` |
| GET /unread-count | `{success:true,data:{unreadCount}}` |
| POST /:id/read | `{success:true,data:{unreadCount}}` أو 404 NOTIFICATION_NOT_FOUND |
| POST /read-all | `{success:true,data:{updatedCount,unreadCount}}` |
| POST /broadcast | `{success:true,data:{recipientsCount,message}}` |

limit: 50 افتراضيًا؛ قيمة integer نصية كاملة من 1 إلى 200 فقط. غير ذلك 400 INVALID_LIMIT؛ unreadOnly غائب/true/false فقط وإلا 400 INVALID_FILTER. هذا تضييق تحقق مقصود للمدخلات غير الصحيحة؛ المستهلك الحالي يرسل قيمًا صحيحة. لا أخذ recipientId/organizationId من query. body البث يبقى بحراسته الحالية. تظل أخطاء RBAC الحالية وحالاتها كما هي. recipient غير المؤهل أثناء إنشاء داخلي/بث يعيد 409 NOTIFICATION_RECIPIENT_UNAVAILABLE دون كشف هوية المستلم. فشل SQL أو الجدول/الاتصال يعيد 503 NOTIFICATION_DATABASE_UNAVAILABLE بلا raw SQL أو بيانات أو credentials؛ خطأ غير مصنف 500 NOTIFICATION_OPERATION_FAILED. لا نجاح فارغ عند فشل القراءة.

## واجهة المستخدم المحدودة

NotificationCenter يقرأ سياق auth الحالي بنفسه؛ مفتاحه user.id + organization.id + activeContext.type. عند التبديل يمسح القائمة والعدد والأخطاء وحالة البث ويغلق الحوار. sequence/context guard لكل طلب يمنع وصول response قديم لقائمة أو عدد أو mutation أو broadcast إلى السياق الجديد؛ cleanup يلغي timers والطلبات الممكن إلغاؤها، وunmount لا يحدّث state.

بعد markRead/read-all يعتمد unreadCount من response لا c-1 ولا صفرًا ثابتًا، ثم يعيد تحميل القائمة للتحقق من readAt الخادمي والتزامن. العدد مقيد بإصدار الطلب حتى لا يستبدله polling أقدم. فشل list لا يعرض «لا توجد إشعارات» كأنه نجاح؛ يظهر نص خطأ وزر إعادة محاولة. فشل mutation لا يغير حالة قراءة محلية ولا يعرض نجاحًا؛ خطأ polling يحفظ آخر عدد معروف ويعرض تعذر التحديث عند فتح القائمة. لا redesign بصري أو إعادة ترجمة المنصة كاملة؛ نستخدم نمط الواجهة الحالي.

## معايير القبول N01–N10

| ID | الدليل المطلوب قبل جاهزية التنفيذ للنشر |
| --- | --- |
| N01 | إنشاء ناجح وعملية Node جديدة تقرأ السجل من PostgreSQL نفسه دون Map/seed؛ تبقى readAt بعد restart |
| N02 | نجاح للمستلم الصحيح، رفض peer وtenant آخر وPERSONAL وعضوية مسحوبة؛ اختبار RLS بدور غير مالك/غير BYPASSRLS وcontext فارغ/اتصال معاد الاستخدام |
| N03 | markRead مكرر لا يغير أول readAt ولا ينقص العدد مرتين؛ read-all يعيد updatedCount الصحيح، ويحترم إشعارًا وصل متزامنًا |
| N04 | تعطل connect/query/read/write أو schema غائب لا يرجع نجاحًا أو بيانات Map؛ API لا يكشف خطأ SQL |
| N05 | fresh schema وupgrade من001–008 وتعريف جدول/فهرس/قيود/RLS متكافئ، وpartial schema يفشل بوضوح |
| N06 | بث تحت pool=1 يكتمل دون اتصال ثانٍ داخل guard؛ فشل إدخال recipient لاحق يرجع rollback كاملًا، ولا external send قبل commit |
| N07 | تبقى حالات teacher scope/role/tenant وdisabled recipients في RBAC الحالية؛ تجاوز الجمهور بالـbody لا يوسعه |
| N08 | GET list count من snapshot واحدة، ترتيب تعادل الوقت ثابت، وحدود limit/filter وأشكال v1 صحيحة بما فيها empty |
| N09 | UI تعتمد العدد الخادمي، تظهر أخطاء القراءة والحفظ وإعادة المحاولة، وتتجاهل delayed responses بعد تبديل المستخدم/المؤسسة/polling |
| N10 | defaults وenums وDTO/JSON/أزمنة ISO صحيحة؛ بذور Map لا تظهر في SQL؛ حذف حساب/مؤسسة يتبع FK الموثقة دون توسع حذف للسجلات الأكاديمية |

## التسليم والتراجع

تنفيذ صغير في فرع مستقل عند اعتماد المواصفة؛ لا كود في فرع التخطيط. rollout بعد migration معتمدة ومتحقق منها في بيئة الهدف؛ إن غابت schema تفشل الميزة بوضوح بدل ذاكرة بديلة. لا نشر تلقائي بهذه الوثيقة. الرجوع إلى الكود القديم قد يفقد الإشعارات الظاهرة لأنه Map؛ لذلك ليس rollback تشغيليًا صالحًا يدعي استمرار الخدمة. عند عطل بعد التفعيل: تعطيل مسار الإشعارات/البث عبر إجراء مضبوط أو إصلاح للأمام مع حفظ الجدول، لا إسقاط البيانات. قرار مدة الاحتفاظ وسقف النمو جزء بوابة التشغيل قبل الإطلاق العام؛ لا auto-delete جديد في هذه الحزمة.
