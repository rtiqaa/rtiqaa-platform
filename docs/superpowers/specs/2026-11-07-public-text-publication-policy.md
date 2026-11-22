# PK05-A — سياسة أهلية نشر نص تعليمي عام

التاريخ: 2026-11-07. الحالة: **مواصفة تقنية قريبة للمراجعة، لا كود منفذ أو نشر محتوى أو حق نشر معتمد**. تكمل PK05 و[PRD R1-P03](../../product/PRD_R1.md)، ولا تعيد تصميم خريطة رتقاء. أساس المصدر المدروس `5a4cb6b37f96762d8f68b90519669c41cc3ed511`.

## المخرج وحدوده

أول حد صغير مقترح داخل PK05: دالة policy نقية تحدد هل snapshot نص أصلي/مرخص يملكه حساب مستقل مؤهل **تقنيًا** للنشر العام، مع أسباب رفض ثابتة. لا تكتب قاعدة بيانات أو تعيد توزيع محتوى ولا تفعل endpoint. هدفها تثبيت قاعدة الفصل بين ملكية المحتوى وصلاحية نشره وحقوقه ومراجعته قبل ربط التخزين والكتالوج.

البدائل: فتح مكتبة المؤسسة للجميع يغير الصلاحيات؛ تعديل libraryPersistence كلها يوسع مخاطر النقل؛ حد policy منفصل قابل للاختبار ثم ربطه بخدمات موثوقة. أوصي بالثالث. لا تنفيذ قبل مراجعة نطاق هذه المواصفة، ولا يعني قبول policy اكتمال PK05 أو تحقق ترخيص قانوني.

النطاق الأول TEXT فقط، بلا assets أو organizationId أو استخدام مصدر مؤسسي. هذا حد أمان لشريحة تقنية، لا إسقاط للفيديو/الصوت/محتوى المؤسسات من الرؤية؛ تضاف عقودها لاحقًا في PK05. لا UI أو سوق مدفوع أو enrollment/progress أو RAG أو download في هذه الشريحة.

## الربط بالموجود

| الدليل الحالي | القرار |
| --- | --- |
| `/library` و`/lessons` داخل requireOrg في index.ts | تبقى كما هي؛ لا route عامًا فوقها ولا تعديل guards |
| library_resources.visibility له PUBLIC_SCHOOL/COURSE_STUDENTS/TEACHERS_ONLY/PRIVATE | لا يضاف PLATFORM_PUBLIC إلى enum القديم ولا يعاد تفسيره |
| libraryResourceSecurity يتطلب نشرًا وأهلية مؤسسية | إعادة استخدام المبدأ، لا تجاوز دالته أو تحويل المستخدم إلى STUDENT مزيف |
| ContentItem/ContentVersion/ContentRights في OpenAPI مستهدف | نستخدم أسماؤها وحدودها، لكن snapshots أدناه projections داخلية وليست جداول جديدة |
| ownerAccountId في ContentItem، وليس ContentVersion نفسه | snapshot المرشح يأتي لاحقًا من join/version+item موثوق، لا حقل مالك يرسله العميل |

يظل schema الحالي وAPI v1 دون تغيير. عقود createContentVersion/publishContentVersion/listLearningCatalog/getContentVersion في OpenAPI تبقى مستهدفة، ولا نعلنها منفذة بإضافة هذه الدالة.

## ملفات الشريحة المستقبلية

- جديد مقترح `server/platform/content/publicationPolicyTypes.ts`: أنواع snapshots وسبب القرار، بلا imports من db أو routes أو UI.
- جديد مقترح `server/platform/content/publicationPolicy.ts`: الدالة النقية فقط.
- جديد مقترح `test/content_publication_policy.test.ts`: اختبارات node:test مباشرة للدالة، لا DOM أو network أو قاعدة بيانات.

لا حاجة إلى تقسيم db.ts أو academicPersistence أو libraryPersistence لهذه الشريحة؛ RF07 يبقى مشروطًا بربط التخزين لاحقًا. لا dependency أو مزود جديد. الكود المقترح TypeScript على runtime المستودع نفسه.

## حدود الثقة والسلطة

كل input يأتي مستقبلًا من خدمة خادم تقرأ الحساب والنسخة والحق والمراجعة والسياسة الحالية، وليس من body/role/header يحدده العميل. الشريحة الحالية تختبر القرار من snapshots فقط؛ لا تثبت بنفسها أن loader موثوق أو أن تفويض HTTP صحيح.

الاقتراح التقني الأول للناشر/المراجع العام: حساب global SUPER_ADMIN فعال ببيانات حالية مأخوذة من المصدر؛ ORG_ADMIN وTEACHER ليسا publisher عالميًا تلقائيًا. هذا شرط فئة أولية وليس bypass للتفويض: يجب أيضًا أن يسمح محلل السلطة الحالي بفعل النشر/المراجعة على نسخة المحتوى المحددة وفق bindings/grants الحالية، وأي explicit deny يتقدم حتى على SUPER_ADMIN. أي أدوار تحرير مفوضة لاحقًا تحتاج عقد grant محددًا، ولا تنشأ باختلاق role جديد هنا. المراجع مختلف عن مالك المحتوى؛ يمكن أن يكون هو الناشر إذا كان غير المؤلف، ولا تفرض هذه الشريحة ثلاثة أشخاص. مصدر عضوية المؤسسة لا يستعمل كبديل عن السلطة العالمية.

تقييم policy من النوع ELIGIBLE يتضمن أهلية العمر/السوق والموافقات اللازمة بحسب PolicyProfile الحالي. UNKNOWN/RESTRICTED أو موافقة لازمة غير مستوفاة = رفض؛ لا حدود عمر أو سوق قانونية مخترعة. تحميل سياسة حقيقية وتحقق الحقوق والمراجعة والتفويض تبقى prerequisites للربط/التفعيل، لا تُحسم ببيانات اختبار.

## واجهة الدالة والحقول الدقيقة

`evaluatePublicTextPublication(input: PublicTextPublicationInput): PublicationDecision`؛ لا IO أو clock global أو mutation أو exceptions متوقعة لرفض domain. القرار `allowed: boolean`، ومعه `reason: PublicationReason` و`contentVersionId` عند صلاحية معرفه. النجاح reason=`ELIGIBLE_FOR_PUBLICATION`، ولا يرجع access token أو body أو دليل ترخيص خاص.

| جزء input | الحقول المطلوبة ومعناها |
| --- | --- |
| nowMs | integer آمن غير سالب، وقت خادم يمرر صراحة؛ لا Date.now داخل الدالة |
| expectedVersion | integer موجب؛ يساوي version الخاص بمرشح ContentVersion لمنع قرار على نسخة متقادمة |
| intendedVisibility | القيمة PLATFORM_PUBLIC فقط؛ فعل صريح، لا استنتاج من visibility قديمة |
| publisher | accountId غير فارغ، isActive=true، globalRole=SUPER_ADMIN، snapshotCurrent=true؛ actionAllowed=true وexplicitDeny=false وauthorityVersionId غير فارغ وscopeContentVersionId مطابق للمرشح؛ نتيجة محلل سلطة خادمي حالي لهذا الفعل والمورد |
| candidate | id/contentItemId/ownerAccountId/rightsId غير فارغة؛ version وrevision موجبان؛ kind=TEXT؛ organizationId غائب؛ sourceScope=PERSONAL؛ locale غير فارغ بطول2–35؛ title غير فارغ ≤255؛ body غير فارغ ≤20000؛ assetIds مصفوفة فارغة؛ state=IN_REVIEW |
| rights | id يساوي candidate.rightsId؛ ownerAccountId يساوي مالك المرشح؛ version موجب؛ reviewState=VERIFIED؛ evidenceVerified=true من فحص خادم؛ allowedMarketKeys غير فارغة؛ validUntilMs إما integer وقت صالح أو null صريح لحق مراجع بلا انتهاء |
| review | id غير فارغ؛ contentVersionId وcontentRevision وapprovedContentVersion يطابقون id/revision/version للمرشح؛ rightsId وrightsVersion يطابقان الحق الحالي؛ intendedVisibility=PLATFORM_PUBLIC؛ verdict=APPROVED؛ reviewerAccountId غير مالك المحتوى؛ reviewerActive=true؛ reviewerGlobalRole=SUPER_ADMIN؛ reviewerActionAllowed=true وreviewerExplicitDeny=false وreviewerAuthorityVersionId غير فارغ وscopeContentVersionId مطابق؛ snapshotCurrent=true؛ reviewedAtMs integer لا يتجاوز nowMs |
| eligibility | status=ELIGIBLE؛ policyVersionId غير فارغ؛ requiredConsentSatisfied=true؛ requestedMarketKeys مصفوفة غير فارغة؛ snapshotCurrent=true |

هذه حقول normalized DTO داخل policy وليست أعمدة في قاموس09؛ مصدر current/review/evidence/eligibility وactionAllowed/explicitDeny/authorityVersionId لا يستنتج من قول العميل أو اسم الدور. PK05-B مسؤول تحميل bindings/grants والمنع الحالي وربط نتيجة السلطة بالفعل والمورد وفق14، ولا يسمح له إرسال ALLOW افتراضيًا عند تعذر الحل. validUntilMs يطبع من تاريخ حق محفوظ/مراجع، وغياب snapshot أو undefined ليس null مقبولًا. لا parsing لتاريخ نصي محلي داخل الدالة.

version token يتغير مع كل تعديل للمرشح، بما فيه المحتوى في IN_REVIEW؛ المراجعة تربط approvedContentVersion إلى هذا token إضافة إلى revision. تعديل body/title/locale/rights/visibility/source أو أي حقل للمرشح بعد المراجعة يجعلها قديمة حتى إن لم يتغير revision. لا تكفي مطابقة expectedVersion الحالي وحدها لقبول مراجعة قديمة. أطوال النصوص تقاس بنقاط Unicode كما في maxLength، واختبار الفراغ بعد trim دون تعديل input نفسه.

market keys معرفات خادم ثابتة ومطبعة من policy/rights. كل requestedMarketKey يجب أن يوجد في allowedMarketKeys بمقارنة مطابقة؛ لا تفسير `*` أو قائمة فارغة على أنها العالم كله. التوسع إلى rights عالمية أو مؤسسية مشتركة يحتاج normalization موثوقة قبل الدالة، لا تغيير مطابقة تلقائيًا في العميل. لا تستخدم IP كبديل عن سياسة أهلية السوق.

body في هذا الحد نص يعرض escaped لاحقًا؛ لا تفسير HTML أو iframe أو URL خارجي. اكتمال sanitizer/renderer لعقود محتوى أوسع ليس مثبتًا بهذه الشريحة. لا تنسخ body مدرسة إلى candidate شخصية لمجرد غياب organizationId؛ sourceScope مستمد من مصدر المادة الموثوق، وأي دليل أصل مؤسسي يرفض حتى عقد نشر مستقل.

## ترتيب القرار وأسباب الرفض

التحقق حسب الترتيب التالي؛ عند تعدد أسباب الرفض يعاد أول سبب فقط، حتى تكون النتيجة مستقرة ولا تنكشف معلومات حقوق/مراجعات قبل فحص السلطة. لا تعاد أخطاء raw أو بيانات حسابات.

1. شكل snapshots/time/IDs/arrays وأنواعها وأعداد النسخ المطلوبة صحيح: وإلا INVALID_SNAPSHOT.
2. ناشر عالمي فعال وsnapshot حالية وسلطة حالية تسمح للفعل والمورد بلا explicit deny: وإلا PUBLISHER_NOT_AUTHORIZED.
3. intendedVisibility صريحة، والنوع/المصدر/الأصول ضمن حد النص الشخصي: وإلا UNSUPPORTED_PUBLICATION_SCOPE.
4. state=IN_REVIEW وexpectedVersion مطابق: وإلا STATE_NOT_REVIEWABLE أو VERSION_CONFLICT وفق هذا الترتيب.
5. ربط الحق بالمرشح والمالك صحيح: وإلا RIGHTS_BINDING_MISMATCH.
6. حق VERIFIED ودليله متحقق منه: وإلا RIGHTS_NOT_VERIFIED. إذا validUntilMs ليس null وكان nowMs >= validUntilMs: RIGHTS_EXPIRED.
7. المراجعة APPROVED وحالية ومربوطة بالنسخة وapprovedContentVersion والحق وإصدارهما وبنفس الإتاحة: وإلا REVIEW_STALE_OR_MISMATCHED.
8. المراجع الحالي فعال ومخول للفعل والمورد بلا explicit deny ومختلف عن المالك، ووقت مراجعته ليس مستقبلًا: وإلا REVIEWER_NOT_AUTHORIZED.
9. eligibility حالية ELIGIBLE وموافقتها المطلوبة مستوفاة: وإلا ELIGIBILITY_UNRESOLVED.
10. requested markets ضمن الحق، بلا unknown/empty/wildcard: وإلا MARKET_NOT_ALLOWED؛ ثم allowed=true.

الحق/المراجعة/السياسة تُفحص من جديد بكل دعوة. هذه ليست cache ولا تحققًا أبديًا. أي حقل غير مطابق للنوع المطلوب يدخل INVALID_SNAPSHOT، بينما قيم domain المعروفة غير المؤهلة تدخل أسبابها المحددة. لا يُغير أي object أو array مرر إلى الدالة.

## قبول C01–C10

| ID | اختبارات مطلوبة للشريحة |
| --- | --- |
| C01 | snapshots صالحة تعيد allowed=true وELIGIBLE_FOR_PUBLICATION، ولا payload/side effects؛ deepFreeze لكل input ينجح |
| C02 | ORG_ADMIN/TEACHER/USER أو ناشر inactive/stale يرفض؛ SUPER_ADMIN مع deny أو grant مسحوب/actionAllowed=false أو scope مورد آخر يرفض؛ id أو وقت/مصفوفة malformed يعطي INVALID_SNAPSHOT |
| C03 | نوع غير TEXT أو assets أو organizationId أو sourceScope مؤسسي/غير معلوم أو visibility غير صريحة يرفض دون تغيير مكتبة المؤسسة |
| C04 | DRAFT/PUBLISHED/RETIRED لا تقبل كـIN_REVIEW؛ expectedVersion متقادم يرفض؛ ترتيب أسباب الفشل ثابت |
| C05 | حق يخص معرفًا/مالكًا آخر أو PENDING/REVOKED/evidence غير متحقق يرفض؛ لا حق عالمي من PUBLIC_SCHOOL |
| C06 | now قبل الانتهاء يقبل إن بقية الشروط صحيحة؛ مساواة وقت الانتهاء أو بعده ترفض؛ null الصريح لا يلغي بقية فحوص الحق |
| C07 | مراجعة لإصدار محتوى أو حق أقدم أو visibility أخرى ترفض، حتى لو state محفوظ APPROVED؛ زيادة candidate.version وحدها مع نفس revision ومراجعة token قديمة ترفض رغم مطابقة expectedVersion الجديد |
| C08 | المالك لا يراجع نفسه؛ مراجع غير فعال/غير مخول/متقادم/بوقت مستقبل أو صاحب explicit deny يرفض؛ ناشر هو المراجع وغير المالك مقبول عند بقية الشروط وسلطة المراجعة الحالية |
| C09 | أهلية UNKNOWN/RESTRICTED أو policy غائبة أو موافقة غير مستوفاة أو stale ترفض؛ لا شروط عمر مختلقة للاختبار |
| C10 | سوق خارج الحق أو empty أو wildcard لا يفتح النشر؛ تغيير snapshot الحقوق إلى revoked بعد قرار سابق يغير القرار التالي إلى رفض |

الأمر المستهدف بعد كتابة الاختبار: `NODE_ENV=test npx tsx --test --test-concurrency=1 test/content_publication_policy.test.ts`. يبدأ باختبار فشل وجودي/سلوكي صحيح، ثم تنفذ الدالة، ثم تعاد الاختبارات وtypecheck والجوار المناسب. لا تكتب اختبارات لهذه المواصفة التوثيقية وكأن دالتها موجودة الآن.

## شرط الانتقال إلى PK05-B

بعد قبول هذه الشريحة، يكتب عقد loader/transaction للنشر والسحب والتدقيق/outbox والتخزين والحقوق والمراجعة، ثم routes/read DTO/الكتالوج مع current authorization. يعيد النشر الفعلي التحقق داخل المعاملة ولا يعتمد قرار policy قديمًا خارج lock/expectedVersion. لا يعرض محتوى حقيقيًا قبل OPEN-02 والسياسة والموارد اللازمة؛ لا ينسب نجاح policy إلى جاهزية خدمة عامة.

هذه المواصفة قابلة لمراجعة منفذ مستقل الآن؛ لا تضيف مصدر بيانات أو endpoint أو migration أو اختيار محتوى/مزود/ميزانية. لا يُقال PK05 مكتملة بإكمال PK05-A وحدها.
