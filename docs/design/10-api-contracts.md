# 10 — عقود الواجهات والأخطاء والأحداث

العقد الآلي في [openapi.json](openapi.json). هو API مستهدف، لا endpoints منفذة أو منشورة. الخادم المثال `api.invalid` غير صالح للنشر عمدًا. `/api/v1` الحالي يبقى بعقوده؛ `/api/v2` أسماء هدف لا إذن لتكرار محركاته. auth token/session الحالي عبر adapter، لا ادعاء JWT قياسي ولا تغيير login/OAuth.

## envelope والحقول

نجاح: `{success:true,data,requestId,meta?}`؛ خطأ: `{success:false,error,message,requestId,retryAfterSeconds?}`. error code مستقر ورسالة مترجمة لا stack/SQL/provider secrets. DTOs output وفق schema ولا تتضمن password hashes/answer keys/raw evidence حساس. readOnly وunknown request fields مرفوضة، وليس ignored أو mass assignment. null لا يستبدل omission لحقل optional؛ اختيار clear حقل له action/contract صريح.

Ids selectors لا سلطة. organizationId في URL يطابق current server context؛ personal owner من actor لا body. جميع queries parameterized. inaccessible resource =404 عندما يكشف403 وجود بيانات خاصة؛ action not permitted على مورد معروف للمستخدم403. identity/policy DB unavailable =503 لا cache bypass.

List cursor opaque مربوط filter/order/scope/user/version، default20 maximum100. sort ثابت (createdAt,id) أو وصف endpoint؛ nextCursor عند وجود صفحة لاحقة فقط. لا total count يكشف نطاقًا مخفيًا. البحث `q/locale/countryCode/curriculumVersionId/outcomeId` مرشحات لا حقوق. date/time/decimal/money حسب قاموس البيانات؛ طول body افتراضي 256KiB للـJSON، exception ملف عبر signed upload، AI prompt cap8000 characters، answers/act sequences تقييدها حسب game/assessment definition والحد العام500.

## التكرار والتزامن

كل command/mutation مقترح يحمل Idempotency-Key عشوائيًا 16–128 حرفًا؛ namespace actor+context+operation+key مع hash canonical request. duplicate same payload يعيد original status/result، different hash409 IDEMPOTENCY_CONFLICT، running409 REQUEST_IN_PROGRESS مع status reference. سجل التكرار transactionally مع effect، retention ابتدائي7days للعمليات العادية؛ المالية/الجوائز لها source uniqueness دائم ودليل provider مستقل فلا يسمح انتهاء cache بدفع جديد.

updates/transitions تحمل expectedVersion؛ stale409 VERSION_CONFLICT مع currentVersion المسموح، ولا last-write-wins للدرجات والمالية. row locks/unique constraints للـcapacity والـattempt quota والـloan والـwallet reservation. long jobs تعيد data.state QUEUED/PENDING دون ادعاء اكتمال. contract يسمح200 لهذه commands، وتبقى الحالة هي مصدر الحقيقة لا toast «تم التسليم».

## الحالات والأخطاء الأساسية

| الفئة | الأكواد المستقرة | أثر العميل |
| --- | --- | --- |
| validation | INVALID_REQUEST, UNKNOWN_FIELD, PAYLOAD_TOO_LARGE, INVALID_DATE_RANGE | يصلح المدخلات؛ لا retry أعمى |
| auth/policy | UNAUTHORIZED, CONTEXT_REQUIRED, FORBIDDEN, POLICY_UNAVAILABLE, NOT_FOUND | دخول/سياق/حالة منع؛ لا تسريب مورد |
| concurrency | VERSION_CONFLICT, IDEMPOTENCY_CONFLICT, REQUEST_IN_PROGRESS | refresh/متابعة status، لا تكرار عملية جديدة |
| education | PREREQUISITE_UNMET, CAPACITY_REACHED, SCHEDULE_CONFLICT, PERIOD_LOCKED, INVALID_SCORING_POLICY | عرض أسباب مسموحة ومسار معالجة |
| content | RIGHTS_REQUIRED, CONTENT_NOT_ELIGIBLE, ASSET_NOT_VERIFIED, REVISION_IMMUTABLE | منع نشر/تسليم مبكر، عرض حالة المصدر |
| AI/cost | QUOTA_EXCEEDED, CONCURRENCY_LIMIT, PROVIDER_UNAVAILABLE, EXECUTION_TIMEOUT | budget message/status/retry محدد |
| finance | FUNDING_REQUIRED, ELIGIBILITY_REQUIRED, CURRENCY_MISMATCH, JOURNAL_UNBALANCED, PAYOUT_UNKNOWN | hold/reconciliation؛ لا إعادة دفع تلقائية |
| moderation | AGE_POLICY_RESTRICTED, REVIEW_REQUIRED, TARGET_BLOCKED, DISPUTE_OPEN | قيود/مراجعة/استئناف، لا bypass بالعميل |

الأخطاء domain values داخل Error.error؛ status حسب OpenAPI. protocol401/403/404/409/422/429/503 لا يلغي domain codes. retry بعد timeout write يبدأ باسترجاع حالته بنفس المفتاح.

## تحويل عقود v1 القائمة

لا نغير مسارًا/DTO قديمًا دون compatibility tests لمستهلكيه. auth/switch-context وregister-school والدعوات تبقى كما هي حتى mapping صريح؛ v2 سياقات وأفعال domain تستدعي المنطق المشترك. الكيانات المدرسية/quiz الحالية ليست global/public افتراضيًا. new service adapter يثبت ownership ويُقارن بالمخرجات القديمة قبل switch؛ لا إضافة route v2 يقفز عبر legacy guard إلى db methods مباشرة.

## الأحداث والتكاملات

حدث داخلي: `{eventId,eventType,schemaVersion,aggregateId,aggregateVersion,ownerScopeId,occurredAt,traceId,payloadReferenceId}`. أمثلة: MembershipRevoked، ContentPublished/Retired، AttemptFinalized، GradePublished/Corrected، AttendanceCompleted/Corrected، CompetitionFinalized، AwardApproved، PaymentVerified، CredentialRevoked. payload minimal، consumer inbox unique، ولا ترتيب شامل مفترض؛ aggregateVersion يمنع تطبيق حدث قديم بعد جديد. audit append مع actor/reason/correlation/source، دون raw secrets.

API integration credentials منفصلة عن user login بscopes وtenant وexpiry وrotation وrate limit؛ إنشاءها وتوسيعها قرار admin مفوض. import dry-run ثم confirm version/hash مع per-row errors وmapping allowlist؛ CSV export يعالج formula injection ويُعاد تفويض تنزيله. webhook outbound signed مع eventId وإصدار وretry/dead-letter؛ no payload private scope دون contract opt-in.

Provider webhook inbound ليس bearer user API. يتحقق raw payload/signature/timestamp/provider account وفق مزود مؤهل عند اختياره، ثم يولد normalized internal event. العقد العام لا يختلق حقول wire مشتركة بين المزودين؛ provider adapter spec بوابة تفعيل خارجية.

## اختبار العقود

تحقق كل operation: request strict، response schema بلا حقول محمية، role/resource/tenant/age/entitlement denial، duplicate/hash conflict، stale version، body limits، dependency fail. operationId يربط V وacceptance IDs في requirements.json. هذه IDs مواصفات اختبارات وليست ادعاء test files منفذة.
