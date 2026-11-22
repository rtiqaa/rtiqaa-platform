# 06 — المجتمع والألعاب والتحديات والمنافسات

نطاق V13/V14/V15/V16. هذه منظومة تعليم وتفاعل وليست نسخًا لسجلات المدرسة إلى feed.

## المجتمع والمحتوى القصير

PublicProfile له displayName/avatar/bio/interests قابلة للنشر بموافقة؛ لا ينسخ email/phone/DOB/institution/classroom. Follow/Block علاقات منفصلة؛ block يوقف المتابعة/التفاعل/المراسلة ويمنع ظهور المحتوى بين الطرفين وفق سياسة، دون وعد بإخفاء مادة عامة منشورة خارج المنصة.

Post يملك author وContentVersion? وlanguage وaudience وmoderationState. DRAFT → PENDING_REVIEW → PUBLISHED، أو REJECTED؛ PUBLISHED → LIMITED/REMOVED/APPEALED. التعليقات تمر السياسة نفسها؛ attachments تخضع للتحقق والحقوق. تعديل منشور يعيد المراجعة إذا تغير المحتوى المعرض للمخاطر. count/likes projections، لا دليل تعلم أو استحقاق مال.

feed يرشح authorized/age-eligible/rights-valid أولًا، ثم الجودة التعليمية والهدف والتنوع؛ لا يجعل الهدايا/الإثارة مقياسًا للتعلم. recommendation تعرض سببًا وتسمح reset/opt-out. صفحات الأطفال والتفاعل الخارجي gated وفق policy، ولا ترتيب علني بأسماء أطفال افتراضيًا؛ aliases اختيارية.

Report {targetType,targetId,reason,evidenceRef} ينشئ case، لا يكشف هوية المبلغ للمبلغ عنه. queue بأولوية خطر، moderator scoped، قرار reasonCode + evidence + appeal windowPolicy. actions hide/warn/restrict/suspend تتطلب audit وnotification آمن. الاستئناف يراجعه reviewer آخر عند القرارات الكبيرة؛ عدم وجود فريق إشراف/سياسة معتمدة يمنع إطلاق المجتمع المفتوح. live وDM امتداد محدود OFF افتراضيًا؛ لا يدخل التفعيل لمجرد وجود social feed.

## الألعاب التعليمية

GameDefinitionVersion يحدد learningOutcome وrules وscoring وtimeLimit وeligibility وcontentRefs. GameSession owner وversion وseed داخلي وstarted/deadline/status. client يسجل responses/action sequence فقط؛ الخادم يشتق score من rules. تصادم eventId idempotent، وتسلسل غير ممكن أو payload خارج الحدود يرفض. درجة لعبة تعتمد تفاعلًا سهل التزوير لا تمنح cash بلا stronger evidence.

جلسة ACTIVE → FINISHED/EXPIRED/VOID. finishing مرة واحدة يصدر LearningEvidence وRewardEvent وفق السياسة. إعادة اللعب new session بسياسة عدد مرات، ولا يعاد grant لنفس eligible scope. الفرق/co-op لها موافقة ودور captain/member؛ join/leave بعد بدء مباراة مقفل أو سياسة واضحة. لا تلاعب من تغيير ساعة الجهاز/رصيد محلي.

## المنافسات

CompetitionVersion: organizer، eligibility/policy، schedule UTC + timezone عرض، question/game version، attempts، scoring/tiebreak، team policy، prizeBudgetId?، disputeUntil، visibility. DRAFT → REVIEWED → REGISTRATION_OPEN → RUNNING → PROVISIONAL → FINALIZED → ARCHIVED؛ CANCELED مع سبب وتبعات مالية محددة. لا تغيير rules بعد التسجيل إلا إلغاء/إعادة قبول بإصدار جديد.

Registration تفحص الأهلية والعمر/السوق والموافقة وسعة المنافسة؛ يلزم حساب موثق وليس عضوية مدرسة إن مسابقة عامة. فرق المؤسسات تتحقق من تمثيل المؤسسة دون كشف roster. score من server evidence بإصدار scoring؛ تساوي = ترتيب shared rank إذا لا tiebreak معلن. للمنافسات الموقوتة يمكن time-to-complete كمعيار ثانوي فقط إذا معلن ومقاس من server؛ لا randomness أو client timestamps لكسر التعادل النقدي.

نتائج PROVISIONAL تشمل integrity review، grace لمعالجة الأعطال، وطعن مدعم. FINALIZED يجمد ranking snapshot وروابط الأدلة وقرار الجوائز. المنظم لا يعدل نقاط فرد مباشرة؛ adjustment مدقق ينتج revision وتبعات prize reversal إن لزم. downtime policy قبل البداية: suspend/extend/cancel rules، وتطبق بالتساوي.

## النقاط والمكافآت غير النقدية

XP أحداث append-only: sourceId/sourceVersion/recipient/reason/amount. unique(recipient, sourceType, sourceId, ruleVersion) يمنع duplication. عكس خطأ/غش بأحداث reversal لا DELETE. score المنافسة، XP الشخصي، mastery، balance مالي أربعة أشياء مستقلة. leaderboards projections من evidence، وتأخير تحديثها ظاهر لا يؤدي إلى grant ثانية.

## قبول SOCIAL/GAME

SG01: private profile/institution data لا تظهر في feed/search/notifications/export.
SG02: block/report/appeal يطبق في API وكل surfaces، والمشرف لا يصل للسجل الأكاديمي.
SG03: policy غير محسومة لطفل تمنع public/DM/monetization؛ فشل moderation لا ينشر تلقائيًا.
SG04: session finish مكرر ومتزامن → evidence/reward واحد؛ server يحسب score.
SG05: تغيير rules بعد التسجيل يرفض؛ result snapshot مثبت وtie معلن.
SG06: اعتراض/إلغاء/عطل له أثر متساوٍ ومدقق قبل finalization.
SG07: XP أو like لا يتحول تلقائيًا إلى مال أو grade؛ private alias يحترم في leaderboard.
