# 08 — تصميم الرحلات والشاشات

هذه مواصفة بنية وتفاعل للشاشات، وليست visual branding نهائيًا أو واجهات منفذة. تعتمد components/tokens الحالية عند التنفيذ، ولا تعيد تصميم الهوية البصرية ضمن refactor.

## هيكل الواجهة

الويب responsive، navigation حسب context وcapabilities لا حسب اسم منتج فقط. أعلى الشاشة: اسم مساحة العمل ومبدلها، البحث المأذون، الإشعارات، الحساب/اللغة. desktop sidebar عرضه المقترح 240px قابل للطي، المحتوى بعرض أقصى 1280px؛ أقل من 768px drawer وزر سياق واضح، ومحتوى عمود واحد. لا يخفي breakpoint فعلًا أساسيًا. جداول الدرجات horizontal region بعناوين ثابتة/بديل بطاقة، لا ضغط أعمدة لا تقرأ.

كل صفحة title + primary action واحدة + status + filters عند الحاجة + محتوى + secondary actions. الحقول لها labels حقيقية، errors ملاصقة وsummary، focus ينتقل للحوار ويعود للزر، keyboard complete، target لمس 44px مقترح، RTL/LTR logical properties، لا اعتماد على اللون وحده. حالات loading/empty/forbidden/offline/conflict/error مميزة؛ skeleton لا أرقام تجريبية. destructive dialog يشرح الأثر وسبب المنع والتاريخ الذي يبقى.

لا يرى الطفل/المتعلم عناصر مالية أو اجتماعية ممنوعة لمجرد تغير UI؛ الخادم يرفضها أيضًا. cache/query keys تشمل user/context/org/resource، وabort + sequence guard عند التبديل، وتفريغ البيانات القديمة قبل عرض سياق جديد.

## خريطة التنقل الشخصية

```mermaid
flowchart TD
    A["حساب أو دخول"] --> B["اختيار سياق وأهداف"]
    B --> C["استكشاف محتوى"]
    C --> D["درس ونشاط"]
    D --> E["تقدم وإنجاز"]
    E --> C
    B --> F["مساحة المؤسسة المأذونة"]
```

## سجل الشاشات والتفاعل

المسارات أدناه **مستهدفة**؛ الحالية عبر AppPlatform/platformRouter تبقى عبر adapter/redirect مدروس. الحقول الكاملة وschema في OpenAPI؛ screen لا يرسل role أو مالكًا كدليل سلطة.

| ID / المسار المستهدف | المستخدم والهيكل | المدخلات/الأفعال الأساسية | الحالات الخاصة |
| --- | --- | --- | --- |
| S01 `/account` | كل حساب؛ بيانات ثم أمان وموافقات | الاسم/اللغة/timezone، تغيير credentials بطريقته الآمنة | تغيير email pending verify؛ لا تحرير globalRole |
| S02 `/workspaces` | حساب؛ بطاقات شخصي ومؤسسات ودعوات | اختيار/قبول/رفض/إنشاء مؤسسة وفق الأهلية | عضوية مسحوبة وswitch error دون بقايا بيانات |
| S03 `/learn` | فرد؛ هدف + continue + catalog | لغة المحتوى/المجال/المنهج/بحث | empty صادق، restricted content يشرح الفئة لا التفاصيل الخاصة |
| S04 `/learn/content/:id` | فرد/مؤسسة؛ مادة + outline + تقدم + مساعد | تشغيل/قراءة/إجابة تدريب/حفظ | saved/unsaved، حق تنزيل، نسخة قديمة/مسحوبة |
| S05 `/learn/progress` | فرد؛ أهداف ومسارات وأدلة | هدف/موعد/تعديل هدف، resume | self-reported مقابل demonstrated واضح |
| S06 `/org/:orgId/settings` | admin؛ معلومات ومناطق وفروع وسياسات | النوع/بلد/timezone/لغة/units | تغيير timezone يحذر عن occurrences ولا يعيد تفسير تاريخ قديم |
| S07 `/org/:orgId/people` | admin/registrar؛ بحث وفلاتر ودليل | دعوة/استيراد/تعليق/سحب | last admin guard، import dry-run/partial report |
| S08 `/org/:orgId/students/:id` | مخول؛ overview ثم record/enrollment/history | قبول/ربط حساب/نقل/تعليق/ولي أمر | health محجوب، كل فعل سبب وأثر، لا تغيير global account |
| S09 `/org/:orgId/academic` | admin؛ تقويم وهيكل وتكليفات | year/period/section/subject/offering/teacher | فترة مغلقة/تعارض/حالة تاريخية |
| S10 `/org/:orgId/timetable` | admin/teacher/student؛ أسبوع/قائمة | dates/timezone/room/cohort، نشر/إلغاء | conflict list مأذونة، DST ambiguity explicit |
| S11 `/org/:orgId/courses/:id` | معلم/طالب؛ outline/lessons/activities | إعداد مقرر أو استهلاك محتوى مسموح | publishing/authorization؛ لا author controls للطالب |
| S12 `/org/:orgId/assignments/:id` | معلم/طالب؛ المهمة/التسليمات أو عملي | text/file/due/rubric؛ submit/grade | upload pending، revision، late policy |
| S13 `/assessments/:id` | مؤلف مخول؛ draft/items/settings/review | أسئلة/درجات/وقت/محاولات/publish | version conflict، invalid weights، لا تعديل revision مستخدم |
| S14 `/attempts/:id` | متعلم؛ timer/سؤال/تنقل/save state | answer/submit؛ confirm pending answers | server deadline، keyboard، reconnect، no answer key |
| S15 `/org/:orgId/gradebook` | معلم/admin؛ مقرر/مصفوفة/نشر | scores/feedback/publish/correct | draft vs published، missing vs zero، stale version |
| S16 `/org/:orgId/attendance` | معلم؛ جلسة وroster | status/bulk/complete/lock | enrollmentAtDate، corrections، counts من server |
| S17 `/org/:orgId/family` | guardian؛ اختيار طفل ثم منشور | child/course/period | revoked relation، عدم تسرب جواب متأخر للطفل السابق |
| S18 `/org/:orgId/programs` | registrar؛ programs/versions/requirements | credit/prerequisite/waiver/plan publish | cycle check، version frozen |
| S19 `/org/:orgId/registration` | طالب/registrar؛ خطة وعروض وملخص | اختيار offering/register/drop/waitlist | unmet reasons، capacity/holds، موافقة override |
| S20 `/org/:orgId/transcript` | طالب/registrar؛ سجل وتخرج | period/check graduation/export | official snapshot، pending correction، issuer واضح |
| S21 `/studio` | creator/editor؛ مشاريعي/المراجعة/الحقوق | content/locale/license/evidence/submit review | rights unavailable، reject reasons، preview لا public |
| S22 `/curricula` | فرد/editor؛ دولة/جهة/إصدار/شجرة | explore/map/compare/publish وفق الصلاحية | not ministry approved label، version changes |
| S23 `/ai` | مستخدم مؤهل؛ سياق ظاهر ومحادثات ومصادر | action/prompt/refs؛ send/cancel/delete | quota/provider fail، citation access، لا مشاركة تلقائية |
| S24 `/credentials/:id` | صاحب؛ شهادة ومصدرها | download/share opt-in | revoked/superseded؛ public verification minimal |
| S25 `/community` | جمهور مؤهل؛ feed وفلاتر | follow/react/comment/report/block | moderation pending/removed/age restriction |
| S26 `/games/:id` | متعلم؛ الهدف والقواعد ثم session | start/actions/finish | server score، no cash وعد، timeout/retry |
| S27 `/competitions/:id` | مؤهل/منظم؛ قواعد/دخول/نتائج | register/team/attempt/dispute | provisional vs final، funding status، eligibility reasons |
| S28 `/rewards` | صاحب؛ XP وشارات، تبويب مال gated | history/claim/payout إذا مؤهل | XP≠cash، hold/approval/pending settlement |
| S29 `/billing` | payer شخصي أو org finance | plan/invoices/payment/cancel | market unavailable، grace، verify pending |
| S30 `/org/:orgId/finance` | finance؛ رسوم/توزيع/تسوية | charge/invoice/allocate/refund | own-maker approval guard، currency mismatch |
| S31 `/org/:orgId/services` | staff scoped؛ tabs HR/library/transport/resources | leave/loan/trip/booking حسب module | capacity/leave balance، privacy boundaries |
| S32 `/moderation` | مشرف؛ case queue/evidence/decision | assign/act/appeal | reviewer separation، masked reporter |
| S33 `/reports` | مخول؛ definitions/filters/exports | scope/period/generate | stale freshness، reauth download، no unsafe aggregate |
| S34 `/support` | مستخدم أو support scoped | case/message/attachment/status | safe notifications، access reason/expiry للمشغل |
| S35 `/notifications` | صاحب السياق؛ list/read/settings | filter/mark read/channel consent | message delivery state لا success وهمي |
| S36 `/downloads` | صاحب؛ grants/queue/status | download/remove/sync/retry | expiry/rights revoked/conflict، no official-grade offline write |

## التخطيطات الأساسية

S04: رأس الدرس والعمر/اللغة/نسخته، outline جانبي collapsible، مساحة مادة، controls للنشاط والحفظ، مساعد بسياق الدرس كلوحة اختيارية؛ الهاتف يعرض المحتوى أولًا ثم outline والمساعد في tabs بدون autoplay مشتت.
S08: رأس الطالب دون حقول حساسة، tabs للسجل الدراسي/التسجيل/الروابط/التاريخ؛ الإجراءات المأذونة في قائمة واحدة. كل dialog يعرض effectiveDate/reason/preview impact؛ إغلاقه لا ينجح الطلب أو يلغي commit حدث بالخادم.
S19: قائمة المقررات مع credits/prerequisites/capacity، panel اختيار ونتيجة أهلية، confirm يذكر الفترات/الأثر؛ النتيجة من server لا من capacity المخبأة.
S27: القواعد والوقت والأهلية ونوع الجائزة/التمويل قبل زر المشاركة، ثم session ونتائج provisional/نهائية؛ لا يختبئ شرط استحقاق مالي حتى بعد الفوز.

## قبول UX

UX01: رحلات الفرد والمدير والمعلم والطالب والguardian باللغتين والهاتف ولوحة المفاتيح.
UX02: reload/deep link يحفظ المقصود ويطلب السياق/الدخول دون bypass.
UX03: كل mutation له saving/success/failure/conflict؛ double click أو رجوع لا يضاعف عملية.
UX04: تبديل طفل/مؤسسة/لغة مع طلب بطيء لا يعرض بيانات قديمة أو labels خاطئة.
UX05: غياب محتوى/اشتراك/أهلية يشرح الحالة بالفعل الحقيقي دون fake feed.
