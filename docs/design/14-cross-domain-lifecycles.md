# 14 — حسم العلاقات العابرة للمجالات واكتمال الرحلات

تغلق هذه الوثيقة أسئلة مراجعة البناء؛ أحكامها الأحدث مقدمة على الصيغ المختصرة في الجداول. لا تغير مصدر التطبيق بهذه الحزمة.

## L1 — هوية المتعلم الذي لا يملك حسابًا

LearnerRef = ACCOUNT + accountId في التعلم الشخصي، أو STUDENT_RECORD + studentRecordId + organizationId في التعلم المؤسسي. الطالب المؤسسي هو السجل المستمر حتى دون حساب؛ actor منفذ العملية قد يكون المعلم/المسجل. حساب ولي الأمر ليس learner نفسه.

الاختبارات online تحتاج حسابًا موثقًا مرتبطًا بالسجل أو عقد supervised session مستقل غير مفعّل بهذا الإصدار؛ الطالب بلا حساب يمكن أن يُسجل له تقييم ورقي/عملي ودرجات وشهادة مؤسسية عبر مخول، دون تصنيع attempt إلكترونية باسمه.

المسارات:

- AttemptFinalized → AssessmentResult(sourceType=ATTEMPT, sourceId=attemptId, learner resolved from enrollment).
- gradeAssignmentSubmission → AssessmentResult(sourceType=SUBMISSION, sourceId=submissionRevisionId, learner=STUDENT_RECORD)؛ يحفظ feedback/evidence، ثم GradeEntry draft مشتق من النتيجة.
- recordManualAssessmentResult → AssessmentResult(sourceType=MANUAL, sourceId=verified evidence ID, learner=STUDENT_RECORD)؛ maxScore يطابق assessment revision وpolicy؛ إنشاء GradeEntry تابع لسلطة المؤسسة.
- GradeEntry → publish/correct snapshot → eligibility evidence → Credential(recipient=LearnerRef). كل المصدر والنشر والسبب موثقة، ولا تتحول نتيجة شخصية إلى grade بلا إجراء مؤسسي صريح.

ربط حساب لاحقًا: createStudentLinkGrant للـregistrar، hash-only purpose/scope/expiry/useCounter في التخزين، ثم acceptStudentAccountLink لحساب موثق. قفل grant والسجل/الرابط في transaction؛ إعادة الاستخدام لا تنشئ duplicate. لا نسخ للدرجات/الشهادات أو تغيير learnerRef التاريخي؛ العرض يحل الربط الموثوق عند الطلب. نقل شخص بين مؤسستين ينشئ record/relationship لكل جهة، ولا يدمج تلقائيًا عبر national ID أو الاسم.

## L2 — من هو صاحب السلطة البشرية أو الداخلية؟

Principal = HUMAN(user identity) أو SERVICE(servicePrincipalId). المستخدم الحالي HMAC session عبر middleware الحالي. service tokens issuer/key منفصلان عن AUTH_SECRET، audience محدد `rtiqa-internal`، عمر أقصى مقترح5دقائق، algorithm allowlist ومفاتيح موثوقة مع rotation؛ لا يقبل user token كـservice ولو كان admin. تفاصيل تجهيز المفاتيح/worker تتم في بوابة النشر دون أسرار في المستودع.

RoleTemplate = permission codes مقفلة versioned؛ RoleBinding/PermissionGrant principal + tenant/unit/resource constraints + expiry + grantor + state. الأدوار القديمة mapped لtemplates؛ ORG_ADMIN يفوض subset delegable من سلطته في مؤسسته فقط، ولا platform/system permissions أو service identity جديدة. استحداث template منصة أو ServicePrincipal من workflow platform-admin مستقل، لا self signup؛ سجل اعتماد وإبطال. العضوية/role binding/explicit deny إذا موجود يعاد التحقق منها في كل طلب.

API security يفرق sessionBearer/serviceBearer/providerSignature. العمليات `/internal/v1` لإنشاء أثر محاسبي أو evidence/reward آلي تقبل serviceBearer scoped فقط. admin بشري يطلب business action من API المسموح، ولا يستدعي journal/reward service مباشرة. عند حاجة تقييم عملي بشري يرسل review/assessment مخولًا، ثم ينتج domain evidence من خدمة موثوقة.

SupportElevation: قضية، operator مشتق من assigned operator، approver مستقل، resource allowlist، سبب وexpiry≤30دقيقة؛ لا موافقة operator لنفسه ولا scope واسع بلا ضرورة. كل قراءة/تصدير استثنائي يسجل elevationId؛ انتهاءها أو سحب grant يوقف الطلب التالي. تهيئة roles/services أفعال منصة مدققة ومقيدة ببيئة التشغيل، ليست endpoints عامة يُسمح بها بمجرد معرفة مسارها.

## L3 — التزام مالي مستقر لا يتغير مع snapshots

### حجز الوعد قبل الإعلان — قاعدة إلزامية

PrizeBudget مخصص لمسابقة واحدة حصريًا: assignedCompetitionId يثبت مرة واحدة عند أول إعلان نقدي ولا يعاد ربطه بمسابقة أخرى، حتى بعد الإلغاء. لا ينشر amount/rankBands علنًا في DRAFT/REVIEWED؛ أول وعد عام بالجائزة جزء من عملية openCompetitionRegistration نفسها.

داخل معاملة واحدة تقفل صف الميزانية وصف المسابقة: تحقق FUNDED والأهلية ونسخة prize rules، احسب maximumExposure شامل worst-case التعادل وعدد المشاركين الأقصى، تحقق أن الميزانية غير مخصصة أو مخصصة لهذه المسابقة فقط، وثبت assignedCompetitionId وunallocatedCommitmentMinor=maximumExposure، ثم افتح التسجيل وأصدر publication outbox بعد commit. المنافسة الأخرى التي تحاول استعمال الميزانية نفسها ترفض FUNDING_ALREADY_ASSIGNED، ولا يظهر وعدها العام. لا تكفي قراءة الرصيد قبل المعاملة أو منع صرف لاحق.

reservedMinor projection = unallocatedCommitmentMinor + مجموع حجوزات الفائزين القائمة؛ fundedMinor >= reservedMinor + settledMinor دائمًا. عند النهائية تحول حصة كل فائز من unallocated commitment إلى FundingReservation الخاصة بالتزامه في transaction واحدة؛ التحويل لا يزيد reservedMinor ولا يحتسب المبلغ مرتين. يطلق الفائض غير المستحق بعد انتهاء الطعون والتحقق النهائي، مع سجل reserve/release. التصحيح يحتاج تمويل delta إضافيًا إن لم يبق التزام غير موزع كافٍ، ولا يتجاوز الحد الممول.

إلغاء المسابقة قبل إنشاء استحقاقات نهائية يحرر الالتزام غير المخصص فقط بقرار مدقق، مع إبقاء assignedCompetitionId والتاريخ. وجود winner reservation أو PAYOUT_PENDING/SENT/UNKNOWN يمنع تحرير تعرضها؛ تلغى/تعدل الالتزامات وفق قواعدها المعتمدة، والتسوية الفعلية وحدها تحسم الصرف. refund إلى الممول مسموح من available غير المرتبط فقط. استخدام مال متبقٍ لمسابقة جديدة يحتاج budget جديدًا وتحويلًا دفتريًا موثقًا، لا إعادة تسمية هذا budget أو إعادة استخدام funding proof.

FinancialObligation مستقل عن شكل إثباته. PRIZE stableSourceKey = competitionId + prizeRuleStableId + recipientId + currency؛ CREATOR = agreementFamilyId + creatorId + statementPeriod + currency. revision/statement/ranking snapshots مراجع إثبات ولا تدخل وحدها مفتاح الالتزام. يمكن عدة revisions ولا عدة liabilities لنفس المصدر.

PrizeAward يربط الالتزام الثابت وranking snapshot وإصدار قواعده. في transaction واحدة: اقفل obligation والbudget → تحقق حالتهما → احسب delta → ألغ reservation السابق غير المستهلك أو حدثه بإصدار → احتجز الجديد → سجل journal/audit/outbox → commit. لا تحرر مبلغًا مستهلكًا كأنه متاح.

إذا كان الصرف PAYOUT_PENDING أو SENT أو UNKNOWN، يجمّد مقدار التعرض الخارجي مع approvedRevision ولا يحرر حجزه أو يخفض الالتزام بسبب تصحيح أو انتهاء lease/TTL. قد يكون المزود دفع فعلًا. يسجل فرق التصحيح في AdjustmentCase مؤجل، وتستمر reconciliation حتى دليل نهائي مستقل: SETTLED يستهلك الحجز، وFAILED/CANCELED مؤكدة من المزود تسمح بمعاملة تحرير موثقة. لا تكفي مهلة الشبكة أو فشل worker لإثبات عدم الدفع. أي محاولة جديدة ممنوعة ما دام أثر سابق مجهولًا؛ القفل المالي يمتد منطقيًا عبر مراحل العملية الخارجية، لا مدة transaction قاعدة البيانات فقط.

إذا الالتزام SETTLED/PAID، تصحيح ranking أو statement لا ينشئ دفعًا جديدًا. يولد AdjustmentCase مع مقدار الفرق وسياسة recovery/top-up واعتماد مستقل؛ أي top-up يتصل بنفس obligation revision ويدفع delta فقط بعد approval/funding. إعادة provider event أو recompute لا تخلق obligation ثانية.

CreatorStatement finalized يتحقق من معاملات الإيراد المرخصة/refunds ثم ينشئ/يحدث CREATOR obligation ويثبت reserve قابلًا للصرف. Payout يشير obligationId وليس awardId، ويدعم النوعين. requestPrizePayout route adapter يستخرج obligation من award ثم يستدعي نفس خدمة requestObligationPayout؛ لا path محاسبي ثانٍ. unique(obligationId, approvedRevision, payoutAttempt) وprovider ref، مع إجمالي settlements≤approved liability بعد adjustments المصرح بها. UNKNOWN له reconciliation قبل محاولة صرف جديدة.

## L4 — إنشاء سياق التعلم والوصول إليه

ActorContext هو جلسة PERSONAL/ORGANIZATION الحالية. LearningContext هو مجال نشاط مثبت، ولا يمنح سلطة مستقلة. الخادم ينشئ PERSONAL context واحدًا للحساب عند أول استخدام، ORGANIZATION context للمؤسسة، OFFERING context لكل عرض، وCOMPETITION context لكل منافسة منشورة. GET /me/learning-contexts يعرض المتاح فقط، ولا يسمح create context بbody يختار tenant.

Anchor rules: PERSONAL يحتاج ownerAccountId فقط؛ INSTITUTIONAL granularity=ORGANIZATION يحتاج organizationId دون offering، أو OFFERING يحتاج كليهما؛ COMPETITION يحتاج competitionId وتحقق registration/eligibility عند النشاط. actor قد يبقى PERSONAL أثناء منافسة عامة؛ لا اختراع عضوية مدرسية. GameSession/Attempt/Progress/AI تثبت contextId وإصدار policy عند إنشاء السجل، وتعيد التحقق من authority عند كل فعل.

AI summary على مستوى المؤسسة يسمح فقط الموارد التي يحق للمستخدم قراءتها فعلًا: parent أبناء بروابط نشطة، teacher عروضه، admin نطاقه المفوض. context ORGANIZATION ليس إذن SELECT كل الجداول. لا يرسل الخادم IDs أو counts محجوبة في سياق الخطأ أو selector.

## L5 — دورات تعلم وشهادة لا تتكرر بتبدل الدليل

PersonalEnrollment له runNumber. unique partial active(account,targetVersion)؛ restart يقفل enrollment active ويؤرشفه وينشئ runNumber+1، والأحداث والتقدم مرتبطة enrollmentId. الحدث القديم لا يغير الدورة الجديدة؛ لا يُمحى دليل أو شهادة سابقة. resume يستخدم نفسrun، وrestart قرار صريح لا retry.

CredentialTemplateVersion يحدد repeatPolicy: NEVER_PER_TARGET يجعل issuanceScopeId targetVersionId، وPER_ENROLLMENT يجعله enrollmentId؛ المؤسسة تحدد scope مثل studentProgramCompletionId أو courseEnrollmentId وفق template family. الخادم يشتق issuanceKey من issuer+templateFamily+LearnerRef+issuanceScope، ولا يقبل client key أو تغيير evidenceSnapshot للتكرار.

unique(issuanceKey,revision) وpartial unique ISSUED لكل issuanceKey. issue مكرر يرجع existing؛ correction بإذن يقفل existing وينشئ superseding revision ويحدث حالة السابق atomically، مع بقاء verify status لكل token قديم صحيحًا. snapshot evidence متغير لا يولد حق إصدار جديدًا. إبطال ثم محاولة إصدار بلا عملية reissue مأذونة يرفض.

## L6 — حصر العمليات التي تجعل الرحلات قابلة للتنفيذ

العقود المستهدفة في OpenAPI هي المرجع للـinput/output. عند الاعتماد على تنفيذ v1 موجود يلزم mapping وفحص adapter في I0 قبل تغيير الكود؛ لا يفترض أن payload v2 مطابق v1. هذه أهم سلاسل العمليات:

| الرحلة | سلسلة العمليات المستهدفة | أساس v1 الذي نعيد استخدامه حيث يطابق |
| --- | --- | --- |
| مدرسة | createStudentRecord → createInitialEnrollment → assignTeacher → createStudentLinkGrant → acceptStudentAccountLink | authRoutes، academicRoutes، studentLifecycleRoutes؛ الهوية/التسجيل الحاليان |
| طالب بلا حساب | recordManualAssessmentResult أو gradeAssignmentSubmission → createGradeDraft → publishGrade → issueCredential | assessment/assignment/gradebook persistence؛ لا fake account |
| اختبار | createQuestionDraft → setQuestionScoringKey → createAssessmentDraft → publishAssessment → startAttempt → getAttempt → saveAttemptAnswers → submitAttempt → reviewAttempt عند الحاجة | quiz authoring/attempts/review/revisions الحالية |
| منهج ومحتوى | createCurriculumVersion → createLearningOutcome → createContentDraft/version → mapContentOutcome → publishCurriculumVersion/contentVersion → getContentVersion | library/lesson/curriculum resolver؛ لا PUBLIC_SCHOOL نشر عالمي |
| مجتمع | updatePublicProfile → publishCommunityPost → moderation decision → getCommunityFeed/post/comments → commentOnPost/report/block/appeal | مجال جديد وفق الجرد؛ no legacy bypass |
| منافسة | createGameDefinition/createCompetition → openCompetitionRegistration → registerCompetition → startCompetition → game/attempt → provisional integrity → dispute → finalizeCompetition → computePrizeAwards → approval → generic payout | محرك التقييم مشترك؛ تنظيم المنافسة ودفتر الجوائز جديدان |
| فرد | listLearningContexts → catalog/content → enrollPersonally → progress event → getLearningProgress → restart صريح | PersonalSpace والهوية موجودان؛ engine content/progress scoped يضاف |

getAttempt يعيد AttemptView: metadata وأسئلة بchoice IDs ونصوصها وsavedAnswers وanswerVersion، دون scoring keys. author-only scoring-key route منفصل وDTO منفصل. التعليقات كيان CommunityComment لا CommunityPost، وتشترك في moderation/rights/block policy. signed upload/download grant له response DTO مستقل عن storageKey الداخلي.

## قبول إضافي عابر للمجالات

XD01: طالب بلا حساب يحصل نتيجة رسمية/شهادة بالسجل، ثم ربطه بحساب لا ينسخها ولا يمنحه سجل غيره.
XD02: user bearer ولو admin لا يستدعي internal journal/reward؛ service grant مسحوب/expired/wrong audience مرفوض.
XD03: timeout بعد إرسال payout ثم تصحيح ranking لا يحرر التعرض الجاري ولا يكرر الدفع حتى settlement مؤكدة؛ تصحيح ranking مرتين أو creator statement جديد لنفسperiod لا يضاعف liability/reservation/payout؛ PAID يسلك adjustment معتمد.
XD04: سياق عام لمنافسة لا يمنح مؤسسة؛ org-level AI يلتزم exact resource relationships.
XD05: evidenceSnapshot جديد/replay/restart لا يكسر uniqueness الشهادة؛ reissue/supersede مضبوط.
XD06: كل رحلة في الجدول لها operationId/schema/policy، وDTO المتعلم خالٍ من answer keys/financial private data.

XD07: محاولتا نشر مسابقتين بالتزامن بميزانية واحدة تنجح إحداهما فقط؛ تحويل التزام الوعد إلى حجوزات الفائزين لا يضاعف reservedMinor؛ الإلغاء لا يحرر تعرض صرف مجهول.
