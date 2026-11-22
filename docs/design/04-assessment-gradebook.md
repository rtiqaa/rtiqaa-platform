# 04 — الاختبارات والواجبات والدرجات والحضور

نطاق V09/V10 وV03. نحافظ على quiz authoring/revision/attempt الموجود ونفصله عن النتيجة الشخصية والرسمية بعقود، لا بمحرك مكرر.

## دورة الاختبار

AssessmentDefinition سياق ومالك ونوع PRACTICE/FORMAL/COMPETITION. QuestionVersion نص وإجابات/scoring rubric وشرح وصعوبة/مهارة وrights. نسخة منشورة immutable. Draft revision له optimistic version، وpublish يجمد question selection/scoring/feedback policy/time limits/attempt limits بإصدار قابل للتتبع.

DRAFT → PUBLISHED → CLOSED → ARCHIVED. لا delete لما له attempts/results؛ archive يمنع محاولات جديدة ويبقي التاريخ. تعديل وقت إغلاق منشور يسجل revision سياسة وتنبيه ولا يقصر مهلة محاولة قائمة بصمت.

Attempt: CREATED → IN_PROGRESS → SUBMITTED → AUTO_SCORED أو NEEDS_REVIEW → FINALIZED؛ EXPIRED له terminal submission policy؛ VOID قرار مستقل بسبب ومدقق. إنشاء محاولة يقفل enrollment/policy counter ويطبق attempt limit ويثبت revision وserverStartedAt/serverDeadlineAt وquestion order. client clock ليس مرجعًا، ولا يكشف seed أو answer keys.

حفظ إجابات {attemptId, expectedVersion, answers[]} atomically مع version+1. الإجابات مؤهلة لنوع السؤال وحدود الحجم؛ correct options لا ترسل للطالب. تسليم يثبت snapshot تحت row lock؛ auto-submit عند deadline يستخدم آخر إجابات مقبولة. تكرار submit يعود نفس النتيجة؛ تعديل submitted يرفض. فشل network بعد commit لا ينشئ نتيجة ثانية.

## التصحيح والمراجعة

MCQ/TRUE_FALSE scoring rule صريح ومجمد، multi-select يحدد EXACT_MATCH أو PARTIAL بحدود غير سالبة وفق السياسة؛ لا scoring من client. النص/المشروع rubric بإصدار، reviewer وملاحظات؛ AI يقدم اقتراحًا لا اعتمادًا أكاديميًا تلقائيًا. blind/reviewer double-check إذا قررت المؤسسة. feedback policy ON_SUBMIT/AFTER_CLOSE/AFTER_REVIEW، ولا يكشف answer keys باكرًا عبر API/HTML/export.

Review يتطلب expectedVersion ويمنع معلم غير مكلف. تصحيح نتيجة نهائية ينشئ adjustment بتاريخ وسبب ومراجع، ويحفظ original. regrade batch يثبت rubric revision وdry-run والأثر على gradebook والشهادات ويتطلب اعتمادًا.

## الواجبات والتسليمات

Assignment مختلف عن Assessment: نافذة نشر/استحقاق، نص/ملفات، rubric وmaxScore. SubmissionRevision يحفظ كل تسليم، وlate status من وقت استلام الخادم والسياسة؛ لا overwrite لإثبات سابق. إعادة التسليم بعد التصحيح سياسة معلنة، ولا يمسح الدرجة الرسمية آليًا. الملف pending لا يعد مستلمًا حتى finalize يتحقق من existence/size/type/ownership.

## دفتر الدرجات

GradingPolicyVersion: scale، categories/weights، rounding، missing policy، retake policy، publication authority. Decimal scores strings داخليًا NUMERIC، وليست float لتجميع رسمي. rawScore بين 0 وmaxScore، maxScore >0. category weights عند publish إما مجموعها 100% أو تعريف explicit normalization policy، وإلا POLICY_INVALID. default proposed: missing=NOT_GRADED ومستبعد من المتوسط مع بيان coverage؛ الصفر درجة صريحة. النسبة تعرض بمنزلتين half-up عند العرض، والحساب يحتفظ بالدقة.

AssessmentResult يوحد مصدر ATTEMPT أو SUBMISSION أو MANUAL مع LearnerRef؛ التقييم الورقي/تسليم طالب بلا حساب مشروع عبر معلم مأذون، ولا يُصنع له online attempt وهمي. تحويل كل مصدر وارتباط الحساب لاحقًا كما في [14](14-cross-domain-lifecycles.md).

AssessmentResult → GradeEntry رابط صريح يحدد مصدره؛ اعتماد publish دفعي snapshot بإصدار يشمل القائمة والدرجات والسياسة. الطالب/guardian لا يرى draft. Closed period يمنع ordinary edits؛ correction يحتاج reason وapproval ويصدر snapshot جديدًا، مع outbox notification وaudit في transaction. لا فقد للسجل بحذف user membership/classroom/assignment.

## الحضور

AttendanceSession تابع offering/cohort/localDate/period وينتمي tenant. OPEN → COMPLETED → LOCKED؛ unlock/correct صلاحية وسبب. EnrollmentAtDate يحدد roster، لا current classroom فقط. لكل session/student سجل فريد؛ bulk save atomic أو per-row report متفق عليه قبل قبول UI؛ التصميم الافتراضي atomic مع expectedVersion للجلسة. status PRESENT/ABSENT/LATE/EXCUSED؛ absence لا يستنتج من missing draft.

complete يتحقق من roster أو explicit unmarked policy؛ parent alert بعد commit وبشكل idempotent. تعديل بعد notification يسجل correction ويرسل تنبيه تصحيح. حذف session لها history يمنع أو archive؛ local date/timezone وليس UTC day تجميعي.

## قبول ASSESS

AS01: آخر محاولة مسموحة بطلبين متزامنين → attempt واحدة؛ quota/scoring لا يتضاعفان.
AS02: autosave قديم بعد submit/deadline يرفض؛ retry submit يرجع same result.
AS03: تغيير revision بعد بدء attempt لا يغير أسئلتها أو scoring.
AS04: الطالب/guardian/معلم آخر لا يرى key/draft/نتائج غير منشورة ولو من export أو direct API.
AS05: missing ≠ zero؛ weights غير صحيحة ترفض؛ rounding لا يغير أصل الدرجة.
AS06: نشر/تصحيح/إغلاق يحفظ history ويفرض الصلاحية والتزامن ويصدر event واحدًا.
AS07: roster عند تاريخ حضور قديم يبقى صحيحًا بعد النقل؛ انتهاء رابط guardian يوقف القراءة.
AS08: فشل upload أو SQL أو AI لا يظهر كتسليم/درجة ناجحة؛ post-commit retry آمن.
