# 01 — الهوية والمؤسسات والتفويض

نطاق V01/V02/V18، ومظلة أمن لكل المجالات. العقود المستهدفة تستخدم المستخدم الحالي ولا تستبدله.

## النموذج ودورة الحياة

الحساب عالمي؛ الدور المؤسسي خاص بعضوية واحدة. حساب نشط → تقييد أمني → تعطيل/طلب حذف؛ كل انتقال حساس يرفع authVersion ويبطل الجلسات المناسبة. تعطيل حساب عالمي قرار منصة منفصل عن تعليق عضوية مؤسسة، وتعليق الطالب لا يعطل تعلمه الشخصي تلقائيًا.

العضوية: INVITED → ACTIVE بعد قبول موثق، أو PENDING_APPROVAL إذا سياسة المؤسسة تتطلب مراجعة؛ ACTIVE ↔ SUSPENDED؛ ACTIVE/SUSPENDED → REVOKED؛ إعادة العضوية عملية صريحة مدققة. لا يعاد تفعيل دعوة مستعملة. الاحتفاظ بالأدوار الحالية كطبقة توافق، ثم ربطها بأفعال مفصلة.

العقد التالي لجلسة مستخدم بشرية؛ سلطات الخدمات الداخلية مستقلة كما في [14](14-cross-domain-lifecycles.md).

`Actor = {userId, authVersion, context: PERSONAL | ORGANIZATION, organizationId?, membershipId?, effectivePermissions, policyProfileId}` يحله الخادم من هوية موثوقة. سياق PERSONAL لا يحتاج عضوية، ويعتمد على ownership أو published visibility. سياق ORGANIZATION يحتاج مؤسسة نشطة وعضوية حالية وعلاقة مورد. header/url/body لا يمنح سلطة بذاته. المجهول يمكنه مشاهدة محتوى منشور مناسب فقط؛ لا تقدم دائم أو AI أو تواصل أو شراء.

مؤسسة ROOT لها نوع SCHOOL/UNIVERSITY/COLLEGE/TRAINING/OTHER ووحدات parent-child دون دورات. الانتساب لفرع لا يمنح تلقائيًا قراءة كل الفروع. العلاقات المؤسسية لا تتجاوز جذر tenant. مجموعة مؤسسات مستقلة تتبادل تقارير مجمعة فقط بعقد مشاركة صريح؛ ليست tenant واحدًا افتراضيًا.

## مصفوفة أفعال

| الفعل | السماح | شرط المورد/النطاق |
| --- | --- | --- |
| account.read/update | صاحب الحساب | حقول ذاتية فقط؛ لا globalRole ولا عضوية ولا verification |
| organization.create | حساب موثق مؤهل | مراجعة حدود/تكرار وإنشاء admin membership ضمن معاملة |
| membership.invite/revoke | admin مفوض | نفس المؤسسة؛ لا تصعيد لصلاحية منصة ولا حذف آخر admin نشط |
| student.read/manage | registrar/admin؛ teacher قراءة صفه؛ guardian ابنه | تكليف/تسجيل/رابط نشط لكل قراءة، وإخفاء البيانات الحساسة |
| sensitiveStudent.read | موظف مأذون صراحة | صلاحية منفصلة وسبب مسجل؛ ليست ضمن teacher العام |
| content.edit/publish | مالك أو editor مفوض؛ publish له دور مراجع | نفس المالك/المؤسسة، وحق المحتوى والعمر قبل النشر |
| progress.read/write | صاحب التقدم؛ mentor وفق موافقة محددة | السياق والغرض محددان؛ institution لا تقرأ التقدم الشخصي تلقائيًا |
| attendance.record | معلم مكلف أو admin | المقرر/المجموعة والفترة؛ التصحيح بعد القفل يحتاج سببًا وصلاحية |
| assessment.author/grade | معلم مكلف أو admin | ليس اختبار مؤسسة أخرى؛ لا كشف answer keys للمتعلم |
| grade.publish/correct | صلاحية معتمدة بالمؤسسة | فصل draft من publication؛ correction يحفظ السابق |
| guardian.read | ولي أمر برابط نشط | طالب محدد ومجالات مسموحة؛ ولي الأمر ليس مالك حساب الطفل |
| publicProfile.read | جمهور مؤهل | حقول opt-in فقط؛ لا عمر دقيق أو جهة اتصال أو جدول طفل |
| moderation.act | مشرف مفوض | نطاق الإشراف فقط؛ لا قراءة الدرجات/المحادثات الخاصة دون قضية مأذونة |
| finance.approve | موظف مالي مفوض | لا اعتماد عملية أنشأها إذا تتطلب four-eyes؛ دفتر مالي لا تعديل مباشر |
| platformSupport.access | مشغل بدخول استثنائي | قضية وسبب ونطاق ومدة، تسجيل ورفع صلاحية مؤقت، لا انتحال صامت |

التفويض: authenticated → account state → context → membership إن مؤسسي → action permission → resource relationship → age/market policy → entitlement إن ميزة تجارية → tenant-safe query → audit. السحب نافذ من أول طلب لاحق؛ cache الصلاحيات مرتبط authVersion/membership revision ولا يُستخدم بعد إبطالها.

## خصوصية العمر والأسرة

PolicyProfile يثبت قواعد الخدمة والعمر والموافقة والميزات المسموحة بإصدارها؛ لا نعلن سنًا قانونيًا موحدًا للعالم. العمر/الأهلية غير المحسوم = restricted. الحساب الطفل خاص افتراضيًا، لا رسائل بالغين عشوائية، ولا cash rewards أو بث أو ملف عام حتى بوابات السياسة. صلاحية ولي أمر التعليم تختلف عن موافقة المعالجة والشراء؛ يسجل consent نوعه وصاحبه وإصداره وإبطاله. حالة نزاع وصاية تمنع التوسيع حتى مراجعة معتمدة.

لا نجمع national ID/health بلا غرض وسياسة؛ النموذج الحالي يطلب حقولًا محلية، وتعميمه يحتاج migration توافق، لا إجبار كل متعلم عالمي على تلك الحقول. طلب التصدير/الحذف يتحقق من الهوية؛ سجلات رسمية أو مالية تحت retention/hold لا تمحى اعتباطًا ويظهر السبب والنطاق.

## حدود البنية والأمان

مستخدم DB runtime غير مالك وغير BYPASSRLS؛ تدقيق الدور الفعلي قبل فرض policy. session/transaction tenant context يضبط محليًا ويغلق مع المعاملة؛ لا SET عالمي على pool. قيود مركبة تمنع FK عبر tenant. الجداول الشخصية ownership policy، والجداول العامة publication policy؛ لا default OR organization_id IS NULL.

حماية الدخول وإعادة الضبط/OAuth القائمة تُحفظ؛ لا tokens أو password hashes في DTO/logs. تغيير نموذج session/cookies مشروع أمني منفصل. عند استخدام cookies تُصمم CSRF/Origin وSameSite، ولا يفترض أن مجرد bearer الموجود يعالج كل السيناريوهات. CORS allowlist، إدخال محدود، parameterized SQL، sanitization HTML، ومنع SSRF في جلب الروابط/AI. فشل الهوية أو السياسة يرفض الطلب، لا fallback إلى data seed أو public access.

## قبول التصميم SEC

SEC01: حساب PERSONAL موثق بدور DTO GUEST يصل لتقدمه فقط، والمجهول يُرفض من write.
SEC02: مستخدم A يغير معرفات المؤسسة/المورد إلى B → لا بيانات ولا mutation؛ تحقق SQL منفصل عن UI.
SEC03: سحب العضوية أثناء token صالح → الطلب التالي مرفوض للمؤسسة مع بقاء الشخصي وفق حالة الحساب.
SEC04: طلبا A/B على اتصال pool نفسه بالتتابع والتوازي دون تسرب.
SEC05: مستخدم يقبل دعوتين متزامنتين → قبول واحد؛ لا آخر admin بلا بديل.
SEC06: معلم/مشرف/finance لا يقرأ health/AI private أو يتجاوز scope؛ support access ينتهي ويُدقق.
SEC07: حساب سياسة عمر غير محسومة لا يستطيع فتح DM/cash/public profile بتعديل العميل.
