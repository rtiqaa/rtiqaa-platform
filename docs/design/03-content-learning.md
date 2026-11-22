# 03 — المحتوى والمناهج والتعلم والشهادات

نطاق V06/V07/V08/V12/V19/V20/V25. محرك مشترك مع ملكية سياق مستقلة.

## النشر وحقوق المحتوى

ContentItem هوية مستمرة يملكها مستخدم أو مؤسسة. ContentVersion نسخة ثابتة من العنوان/اللغة/العمر/الصيغ/المحتوى/الترخيص/المخرجات/الأصول. lifecycle: DRAFT → IN_REVIEW → PUBLISHED → RETIRED؛ رفض مراجعة يعيد DRAFT بملاحظات. تعديل منشور ينشئ version جديدًا، ولا يبدل ما استندت إليه محاولة/شهادة سابقة.

Visibility: PRIVATE_OWNER، ORGANIZATION، ENROLLED_CONTEXT، PLATFORM_PUBLIC. لا تحويل PUBLIC_SCHOOL الحالية إلى PLATFORM_PUBLIC. نشر عام يحتاج publisher authority وContentRights صالحًا وreview log. روابط PDF/الفيديو أو وجود كتاب على الإنترنت ليست إثبات حق إعادة توزيع. الحقوق تتضمن source URL/issuer/licenseCode/evidence/allowedMarkets/validUntil؛ unknown يمنع النشر العام والتنزيل وإدخال RAG خارج scope المسموح.

سحب الحق يجعل النسخة غير قابلة للاكتشاف أو تشغيل جديد، ويبطل download grants وindexes؛ يبقى reference التاريخي دون إعادة توزيع الأصل. نشر/سحب محتوى في outbox واحد مع transaction؛ فشل الفهرسة لا يجعل المادة الخاصة عامة. HTML ينظف على الخادم؛ iframe sandbox وURL allowlist وسياسة CSP؛ لا إدراج script من مؤلف.

## مناهج الدول

Country/Authority/Curriculum/CurriculumVersion/Stage/Level/Subject/Unit/LearningOutcome؛ country مجرد تصنيف لا يثبت اعتماد وزارة. CurriculumVersion يحدد تواريخ السريان والجهة والمصدر؛ content mapping many-to-many بإصدار ومراجع ومراجعة تربوية. مؤسسة تختار إصدار منهج أو mixed/custom mapping، لا يتغير منهجها بصمت عند تحديث catalog عالمي.

تحديث منهج = draft جديد + change report + مراجعة + publish + اختيار migration المحتوى للمؤسسة. لا إعادة ترقيم محاولات أو درجات تاريخية. البحث يسمح state/language/country/authority/level/outcome؛ لا يفرض دولة IP على المستخدم، ولا يخلط لغة الواجهة بلغة المادة.

## المسار الشخصي

Catalog يعرض PLATFORM_PUBLIC مؤهلًا لسياسة العمر والسوق والترخيص، دون عضوية. المستخدم ينشئ LearningEnrollment على LearningPathVersion أو ContentVersion. Context owner هو account؛ organizationId لا يستخدم كحيلة لتجاوز العزل. سياق المؤسسة يربط offering/enrollment، وسياق المنافسة يربط competition registration؛ لا وصول متبادل ضمني.

LearningPathVersion = ordered nodes مع required/optional وprerequisites غير دورية. ProgressEvent = enrollmentId/eventId/server actor/context/contentVersion/action/position/receivedAt. قيد unique(account, enrollmentId, eventId)؛ replay يرد الأصل، وتغيير payload لنفس id يرفض. position ≥0 داخل طول الوسيط المعروف، completed لا يعتمد على client flag في اختبار أو مكافأة.

اكتمال نص/فيديو ذاتي يمكن تسجيله self-reported بإشارة واضحة؛ إتقان skill يحتاج evidence policy/assessment/practical review. Path completion يحتسب من nodes المطلوبة وإصداراتها والسياسة، ويصدر مرة واحدة لكل enrollment/version. انقطاع الشبكة يظهر unsaved؛ retries لا تضاعف الأحداث. لا silent data loss عند حفظ من جهازين؛ position آخر حدث خادم مقبول، completion monotonic ضمن الإصدار، reset/restart فعل مستقل يؤرشف run قديمًا وينشئ enrollment run جديدًا تحت lock؛ لا يبدل تاريخ الشهادات أو يخلط الأحداث القديمة بالجديدة.

## الوصول والمهارات والتوصيات

دروس نصية مبسطة، captions/transcripts، صوت، حجم تنزيل معلوم، بديل منخفض البيانات. حفظ للقراءة لاحقًا لا يمنح حقوق تنزيل ممنوعة. Goal له target/outcomes/deadline اختياري ولا يغير السجل الرسمي. SkillEvidence مصدره ونوعه وإصداره ومراجعته؛ mastery status UNKNOWN/DEVELOPING/DEMONSTRATED مع سياسة واضحة، لا ادعاء علمي من عدد النقرات.

التوصية مرشحها الأول authorization/age/rights/language، ثم ملاءمة للهدف والمتطلبات والجودة والتقدم؛ engagement عامل محدود، لا يعظم وقت الشاشة على حساب التعليم. يظهر سبب مبسط ويمكن تغيير الهدف وإيقاف personalization. cold start يعرض اختيار اهتمام ومواد محررة، لا بيانات أو نتائج مختلقة. Search index يحتفظ projection فقط، ويعيد فحص الإتاحة عند الفتح.

## الشهادات

المستفيد LearnerRef قد يكون حسابًا شخصيًا أو سجل طالب مؤسسيًا بلا حساب؛ ربط الحساب لاحقًا لا ينسخ الشهادة. تحدد سياسة repeat scope ثابتًا، ولا يغير evidenceSnapshotId مفتاح الاستحقاق كما في [14](14-cross-domain-lifecycles.md).

CredentialTemplateVersion يحدد issuer ونوع COMPLETION/SKILL/INSTITUTIONAL ومصدر شروطه وتوقيعه. EligibilitySnapshot يحتوي ruleVersion وevidence IDs ونتيجتها؛ المنح عملية خادم idempotent بمفتاح issuanceKey خادمي ثابت من issuer/templateFamily/LearnerRef/issuanceScope، مع unique(issuanceKey,revision) ونسخة ISSUED واحدة فقط. الشهادة ISSUED → REVOKED أو SUPERSEDED، مع سبب وسجل غير قابل للاستبدال.

Public verify token عشوائي عالي entropy وليس student ID؛ يعرض status/issuer/type/issueDate واسمًا حسب موافقة أو masked افتراضيًا. لا يعرض الدرجات أو DOB أو school roster. PDF مشتق من snapshot ويمكن إعادة توليده بإصدار renderer؛ نجاح PDF وحده ليس إصدار شهادة. الإلغاء يظهر فورًا في verify؛ الاعتماد الخارجي حقل evidence verified وليس نصًا يستطيع المؤلف اختياره.

## Offline المستهدف

DownloadGrant محدد المستخدم/الجهاز/الإصدار/الحق/expiry. يمكن تنزيل محتوى مسموح وتخزين تقدم ذاتي في outbox محلي مشفر وفق قدرات الجهاز؛ مزامنة batch event IDs. الخادم يعيد التحقق من الحساب/الحق، ويرفض write غير مأذون دون محو queue صامت. لا وعد محو نسخة خارج جهاز متصل؛ expiry وإبطال عند العودة وسياسة retention معلنة. المحاولات الرسمية والدرجات والجوائز المالية لا تعتمد offline timestamps أو last-write-wins؛ تحتاج عقدًا مستقلًا قبل دعمها.

## قبول LEARN

LE01: حساب دون مؤسسة يكتشف درسًا مرخصًا، يبدأه، يحفظ، يستأنف من عملية/جلسة أخرى؛ لا يرى private school material.
LE02: تحديث نسخة منهج/محتوى لا يغير شهادة أو محاولة تاريخية.
LE03: حدث تقدم مكرر/متزامن لا يتضاعف؛ payload مختلف لنفس eventId يرفض.
LE04: رفض حفظ/انقطاع يظهر unsaved وتعود محاولة آمنة؛ لا fake success.
LE05: سحب ترخيص يبطل اكتشاف/منح تنزيل/RAG، مع حفظ مرجع تاريخي فقط.
LE06: self-report لا يمنح mastery أو cash أو grade تلقائيًا.
LE07: الشهادة تتكرر بنفس الطلب دون duplication، والإبطال والتحقق والخصوصية صحيحان.
LE08: لغة واجهة إنجليزية ومحتوى عربي أو العكس، وoffline عودة بعضوية مسحوبة، لا تسرب.
