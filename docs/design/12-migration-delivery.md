# 12 — الانتقال من الموجود إلى التصميم وخطة التنفيذ

هذا ترتيب تنفيذ مستقبلي بعد مراجعة التصميم، وليس ادعاء بدء البرمجة أو إعادة بناء رتقاء.

## خريطة Keep / Evolve / Add

| المصدر الحالي | القرار | الحد المطلوب |
| --- | --- | --- |
| `server/platform/auth.ts` و`identity/` وauthRoutes | KEEP ثم EVOLVE scoped permissions/session separately | الهوية الحالية أساس؛ PERSONAL/GUEST الموثق لا يخلط anonymous |
| `academicPersistence.ts` وstudentPersistence/routes | EVOLVE خلف facade | student record/enrollment/canonical history؛ لا حذف حقول قبل انتقال المستهلكين |
| `teacher_assignments` وcourses.teacherId | EVOLVE تدريجيًا | assignment مصدر التدريس؛ dual competing truths تحل بقيود/adapter واختبارات |
| quiz modules/revisions/attempts | KEEP + HARDEN | reusable engine context منفصل؛ لا نسخ محرك شخصي |
| library/lessons/curriculum units | EVOLVE | ContentVersion/rights/publication mapping؛ PUBLIC_SCHOOL يبقى مؤسسيًا |
| AI gateways/RAG/usage/conversation | KEEP + EVOLVE | personal ownership + shared budget/reservation + reauthorization |
| gradebook/attendance | KEEP + HARDEN | publication/correction/history؛ existing schema rollout verified |
| frontend api/types/router وviews المستخرجة في #171 | KEEP + EVOLVE | typed adapters، context query keys، ترجمة تدريجية؛ لا تكرار refactor المنجز |
| source schemas/migrations | VERIFY ثم ADD | لا تستنتج current schema من schema.sql وحده؛ لا تعيد ترقيم migrations |
| university/community/games/finance target | ADD حسب evidence | يفحص عدم وجود تنفيذ مكافئ قبل الإضافة؛ عقود المصادر المشتركة محفوظة |

## بوابات الحزم

| ID | المخرج القابل للمراجعة | ملفات/نطاقات متأثرة عند التنفيذ | شرط السابق/الدليل |
| --- | --- | --- | --- |
| D0 | التصميم التفصيلي والتتبع وAPI/data/policy | `docs/design/` وفهارس وخطة/سجل | هذه الحزمة؛ مراجعة مستقلة؛ لا runtime changes |
| I0 | schema/provider/role ledger وقياس مصدر وأهداف | migrations، postgres، CI/evidence؛ لا SQL إنتاج | baseline tests، owner environment scopes |
| I1 | security context وpolicy/action contracts + outbox/audit invariants | auth/identity/security وscoped persistence | SEC01–07/OP02؛ توافق v1؛ no auth rewrite batch |
| I2 | canonical content/rights/version وcurriculum mapping | library/lesson/curriculum + types/services | LE02/05 وcross-tenant/reload؛ content legal gate |
| I3 | personal enrollment/progress/path/screens | personal route/pages وdomain persistence | LE01/03/04/06/08 وUX؛ لا تغيير حراسة المؤسسة |
| I4 | AI personal + quotas/provider-safe execution | AI routes/context/usage/persistence/UI | AI01–06 وSEC وOPS؛ budget gate |
| I5 | institutional lifecycle/timetable/grades acceptance | student/academic/attendance/gradebook | AC01/02/06/08 وAS04–08؛ schema preflight |
| I6 | higher education/training plan-registration-transcript | bounded higher-education/training domain | AC03–05؛ لا تغيير school lifecycle contract |
| I7 | credentials/search/skills/content studio | new bounded modules فوق content/evidence | LE07 وحقوق/issuer + UX S21/22/24 |
| I8 | commercial + institutional services | finance adapters/entitlements/HR/library/transport | FI01–03/06 وAC07؛ provider/market gate |
| I9 | games/challenges/XP | game/competition/reward modules | SG04–07؛ no cash implied |
| I10 | moderated community | community/moderation/policy + projection | SG01–03 وstaffing/age gate |
| I11 | مساران اختياريان مستقلان: دخل محتوى، أو جوائز ممولة | عقد وصفقة/التزام وledger/payout/reconciliation لكل مسار | FI07 للدخل وFI04/05 للجوائز؛ بوابات المزود/السوق/التمويل حسب المسار، لا اشتراط مجتمع عام لدخل محتوى |
| I12 | offline/integrations/scale | sync/download/export/workers | OP/LE08 وpolicy لكل كيان؛ measurements first |

كل I حزمة مجال تتجزأ إلى PRs صغيرة مستقلة ذات tests red/green وreview وCI وقبول. لا يُفتح فرع واحد يبني جامعة ومجتمعًا وfinance دفعة واحدة. ترتيب I6–I12 قابل للتغيير بقرار مسجل حسب قيمة وموارد، مع عدم إسقاط prerequisites.

تفصيل العلاقة بين هذه الحزم وF/E ومرشح الإصدار في [18 — خريطة المنتج والهندسة والتشغيل](18-product-system-and-delivery-map.md). أرقام I ليست سلسلة إلزامية: دخل المحتوى يعتمد على عقد ومحتوى وصفقة وتسوية، لا على مجتمع أو جائزة؛ الاشتراك قد يسبق R1 إذا اعتمد إصدار مدفوع. الجائزة ليست خطوة واجبة بعد المجتمع، والتفاعل غير النقدي لا يحتاج مزود دفع.

[20 — خريطة الحزم الموحدة](20-delivery-packages.md) يفصل هذه المجالات إلى PK بمخرجات وتبعيات وقبول، وهو المرجع الأحدث للترتيب. [21](21-large-files-refactoring.md) يحدد متى يسبق الفصل الميزة أو يصاحبها أو يؤجل؛ لا تنفذ كل refactor قبل كل I.

## استراتيجية migration

1. التقط current main وopen work وruntime schema في بيئة مأذونة؛ كل migration marker/columns/constraints/RLS role قابلة للفحص.
2. ربط كل conceptual entity بالجداول الحالية في mapping document، واختيار KEEP/ALTER/ADD. قاموس التصميم ليس SQL جاهز تنفيذ.
3. expand بجداول/حقول/فهارس توافق، feature OFF؛ backfill batches قابلة للاستئناف مع counts/checksums/errors ودون فقد المصدر.
4. خدمة مالكة تكتب canonical الجديد وتقرأ عبر adapter؛ إذا dual-write لازم يستخدم transaction أو outbox موثوق مع reconciliation، لا write مستقلة لا تضمن الاتساق.
5. shadow compare read models ببيانات غير إنتاجية ثم acceptance؛ أظهر الفروق وأسبابها، لا تقبل equivalence من طول الملف.
6. switch خلف configuration مع مراجعة؛ لا contract/drop قبل دورة تحقق وقرار منفصل. recovery يثبت أثر schema/data، وليس git revert فقط.

## شروط جاهزية التصميم للتنفيذ

كل V موجود في requirements.json بموديلات وعمليات وشاشات وحالات قبول. كل operation input/output وصلاحية وخطأ وتزامن محدد في OpenAPI/العقود. القرارات الخارجية محددة feature gate. تبقى قبل تعديل كود أي شريحة: mapping فعلي واختبار regression وخطة ملفات ودليل baseline لحالتها، لأن source قد يتغير بعد هذا التصميم.

تصميم مفصل لا يختزل إلى «رحلة المتعلم أولًا»: D0 يغطي كل المنصة، وبعد مراجعته تختار أول حزمة بناء من اعتمادياتها. لا code جديد قبل ذلك ضمن هذه المهمة.
