# PK05-A Public Text Publication Policy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** بناء قرار أهلية نشر نص تعليمي مستقل، قابل للاختبار دون نشر أو اتصال خارجي.

**Architecture:** حد domain نقي داخل modular monolith؛ snapshots موثوقة مستقبلًا من loader خادمي، وليست payload مقبولة من العميل. لا routes أو DB أو UI أو assets بهذه الشريحة؛ المكتبة المؤسسية تبقى معزولة.

**Tech Stack:** TypeScript strict، Node `22.23.3`، npm `11.9.0`، node:test وnode:assert/strict وtsx الحالي؛ لا dependencies جديدة.

**Spec:** [PK05-A — سياسة النشر](../specs/2026-11-07-public-text-publication-policy.md). اقرأها كاملة مع هذه الخطة؛ الحالة خطة جاهزة للمراجعة، غير منفذة.

## Global Constraints

- أساس التطبيق المدروس `5a4cb6b37f96762d8f68b90519669c41cc3ed511`؛ قبل التنفيذ افحص main وPRs وAGENTS.md وbaseline الحالي. استكمل فرع المهمة القائم إن وجد، وإلا فرع كود معزول من main السليم بعد تسليم نطاق هذه الخطة؛ لا كود منتج في فرع التخطيط #172 ولا دمج ضمني له.
- `evaluatePublicTextPublication(input: PublicTextPublicationInput): PublicationDecision`؛ لا IO أو clock global أو mutation أو exceptions متوقعة لرفض domain.
- المقترح TEXT وPERSONAL وPLATFORM_PUBLIC فقط، title ≤255 وbody ≤20000 وlocale بطول2–35 بنقاط Unicode؛ لا organizationId أو assets.
- كل denial صريح يتقدم على سماح الدور؛ SUPER_ADMIN ليس تجاوزًا. مراجعة غير المالك مرتبطة بنسخة المرشح والحق الحاليين.
- جميع بيانات الاختبار اصطناعية؛ لا محتوى حقيقي أو أسرار أو بيانات طلاب أو سوق/عمر قانوني مخترع.
- الملفات المسموحة ثلاثة فقط أدناه؛ لا تعديل auth أو requireOrg أو المكتبة أو SQL أو generated API أو package/lock/workflows. لا حاجة RF لهذه الشريحة.
- OPEN-02 والسياسة والموارد تمنع التفعيل الحقيقي عند عدم استيفائها؛ اختبار policy لا يثبت حقوق النشر أو صحة loader أو اكتمال PK05.

## Review Focus

1. قيم JS malformed رغم أنواع TS: رفض آمن دون throw أو coercion؛ تختبرها مجموعة C02 في المهمة1.
2. Unicode والفراغ وحدود الأطوال: القياس بنقاط Unicode دون قص أو تغيير input؛ تختبرها مجموعة BOUNDARIES في المهمة1.
3. أكثر من خطأ في snapshot واحدة: أول سبب حسب ترتيب المواصفة؛ تختبرها مجموعة PRECEDENCE في المهمة1.
4. مراجعة قديمة أو سلطة مسحوبة: لا قبول اعتمادًا على قرار سابق أو role وحده؛ تختبرها C07/C08/C10 في المهمة1.
5. وقت انتهاء يساوي now أو قوائم أسواق فارغة/نجمة: رفض حسب السبب المحدد، لا إتاحة عامة ضمنية؛ تختبرها C06/C10 في المهمة1.

---

## قبل المهمة — baseline دون إعادة جرد

دليل العينة المحلية ونتيجة CI الكاملة موثقان في [HD01](../../handoff/evidence/HD01-2026-11-07.md). CI السابق يثبت checkout اختبار الدمج الخاص بـ#172؛ لا يثبت checkout جهاز المنفذ أو كود PK05-A غير الموجود.

- [ ] تحقق من checkout كامل ونظيف ونسخ الأدوات، واقرأ الملفات الإلزامية في AGENTS.md؛ افحص PRs لمسارات الملفات الثلاثة فقط.
- [ ] شغّل `npm run doctor` ثم `npm ci` ثم `npm run lint` في checkout المنفذ. عالج blocker البيئة قبل تفسيره عيب منتج؛ لا تعدل tsconfig/الاختبارات لتجاوز نقص الملفات.
- [ ] شغّل عينة baseline المحددة في HD01. عند IPC EPERM فقط، البديل الموثق `node --import tsx --test` مع المتغيرات والملفين نفسيهما؛ سجل البديل. لا جرد شامل جديد أو تكرار اختبارات قاعدة البيانات قبل كود policy نقي.

### Task 1: قرار أهلية النشر مع عقده واختبارات رفضه

هذه مهمة واحدة بثلاثة ملفات؛ فصل الأنواع وحدها في حزمة سابقة لا يقدم سلوكًا قابلًا للقبول مستقلًا.

**Files:**
- Create: `server/platform/content/publicationPolicyTypes.ts` — أنواع snapshots والقرار والأسباب فقط.
- Create: `server/platform/content/publicationPolicy.ts` — تقييم نقي، helpers خاصة عند الحاجة.
- Test: `test/content_publication_policy.test.ts` — fixture اصطناعية داخل الاختبار وفحوص node:test، بلا fixture إنتاج مشتركة.

**Interfaces:**
- Consumes: snapshot contract وجدول الحقول وترتيب الأسباب في المواصفة المرتبطة؛ لا imports من persistence/auth/routes.
- Produces: `PublicTextPublicationInput`, `PublicationReason`, `PublicationDecision` exported من publicationPolicyTypes.ts؛ والدالة `evaluatePublicTextPublication(input: PublicTextPublicationInput): PublicationDecision` exported من publicationPolicy.ts.
- `PublicationDecision`: حقول `allowed: boolean`, `reason: PublicationReason`, و`contentVersionId?: string` عند صلاحية معرف المرشح فقط. لا body/rights evidence/authority snapshot في الناتج.
- `PublicationReason`: union لكل الأسباب المكتوبة حرفيًا في المواصفة، بما فيها ELIGIBLE_FOR_PUBLICATION؛ لا رسائل raw أو ترجمات في domain.
- runtime guard يعامل القيم غير المطابقة للنوع كـINVALID_SNAPSHOT حتى إن استدعى الاختبار الدالة باستخدام `as unknown as PublicTextPublicationInput`؛ لا يغير توقيع الدالة إلى HTTP parser.

- [ ] **Step 1: اكتب fixture واختبار C01 أولًا.** استخدم `node:test` و`node:assert/strict`؛ استورد الدالة والأنواع من المسارين أعلاه بامتداد `.ts`. عرّف `validInput(): PublicTextPublicationInput` يرجع object جديدًا بكل استدعاء:

| الجزء | القيم الاصطناعية الدقيقة |
| --- | --- |
| now/target | nowMs=1000، expectedVersion=2، intendedVisibility=PLATFORM_PUBLIC |
| publisher | accountId=editor، isActive=true، globalRole=SUPER_ADMIN، snapshotCurrent=true، actionAllowed=true، explicitDeny=false، authorityVersionId=publish-grant-1، scopeContentVersionId=cv-1 |
| candidate | id=cv-1، contentItemId=ci-1، ownerAccountId=author، rightsId=right-1، version=2، revision=1، kind=TEXT، sourceScope=PERSONAL، locale=ar، title=درس، body=نص تعليمي، assetIds=[]، state=IN_REVIEW؛ organizationId غير موجود |
| rights | id=right-1، ownerAccountId=author، version=3، reviewState=VERIFIED، evidenceVerified=true، allowedMarketKeys=[market-a]، validUntilMs=2000 |
| review | id=review-1، contentVersionId=cv-1، contentRevision=1، approvedContentVersion=2، rightsId=right-1، rightsVersion=3، intendedVisibility=PLATFORM_PUBLIC، verdict=APPROVED، reviewerAccountId=editor، reviewerActive=true، reviewerGlobalRole=SUPER_ADMIN، reviewerActionAllowed=true، reviewerExplicitDeny=false، reviewerAuthorityVersionId=review-grant-1، scopeContentVersionId=cv-1، snapshotCurrent=true، reviewedAtMs=900 |
| eligibility | status=ELIGIBLE، policyVersionId=policy-1، requiredConsentSatisfied=true، requestedMarketKeys=[market-a]، snapshotCurrent=true |

الاختبار اسمه `C01 accepts a current reviewed personal text without mutating its snapshots`. جمّد input تكراريًا، واحفظ structuredClone قبل التجميد. assertions:

```ts
assert.deepEqual(evaluatePublicTextPublication(input), {
  allowed: true, reason: 'ELIGIBLE_FOR_PUBLICATION', contentVersionId: 'cv-1',
});
assert.deepEqual(input, before);
```

- [ ] **Step 2: شغّل الاختبار لإثبات الفشل.** الأمر `NODE_ENV=test RUN_MIGRATIONS=false node --import tsx --test --test-concurrency=1 test/content_publication_policy.test.ts`. المتوقع أولًا module-not-found للمسار المقترح؛ سجل هذا الفشل، ولا تنسبه لخلل بيئة إذا المسار غير موجود عمدًا.
- [ ] **Step 3: أنشئ الأنواع والدالة.** طبّق الحقول الدقيقة من المواصفة، والأسباب بترتيبها 1–10، وقارن المعرفات والأسواق حرفيًا. الأرقام safe integers، النسخ/revision موجبة، الأزمنة غير سالبة؛ validUntilMs=null فقط هو حق بلا انتهاء. حد الـTEXT لا يحلل HTML. arrays ذات النوع الخطأ INVALID_SNAPSHOT؛ مصفوفة assets غير فارغة سبب scope، ومصفوفة أسواق فارغة/تحتوي النجمة سبب MARKET_NOT_ALLOWED في مرحلتها. طول/فراغ حقل نصي غير صالح INVALID_SNAPSHOT. لا trim أو normalize أو Date.now لتغيير القرار سرًا.
- [ ] **Step 4: أعد C01.** الأمر نفسه؛ المتوقع PASS. لا تُسقط فحص reviewer أو الحقوق كي تنجح fixture.
- [ ] **Step 5: أضف بقية الحالات التالية، كل mutation على validInput جديدة.** استخدم subtests assertions على القرار الكامل أو reason مع allowed=false؛ كل مجموعة تضم الحالات المذكورة، وليست assertion واحدة تمثل المجموعة كلها:

| اسم المجموعة | التغيير والنتيجة المطلوبة |
| --- | --- |
| C02 rejects malformed input and unauthorized publisher | null input أو nested snapshot مفقود أو array بدل object أو nowMs=NaN/Infinity/-1 أو version=0/fraction/MAX_SAFE_INTEGER+1 أو boolean كسلسلة أو ID فارغ → INVALID_SNAPSHOT دون throw؛ ORG_ADMIN/TEACHER/USER وinactive/stale وactionAllowed=false وdeny=true وscope آخر → PUBLISHER_NOT_AUTHORIZED |
| C03 preserves institutional publication boundaries | kind=VIDEO أو assetIds=[asset-1] أو organizationId=org-1 أو sourceScope=ORGANIZATION/UNKNOWN أو intendedVisibility=PUBLIC_SCHOOL → UNSUPPORTED_PUBLICATION_SCOPE |
| C04 rejects wrong state and version | DRAFT/PUBLISHED/RETIRED → STATE_NOT_REVIEWABLE؛ expectedVersion=1 → VERSION_CONFLICT |
| C05 requires matching verified rights | rights.id أو ownerAccountId مختلف → RIGHTS_BINDING_MISMATCH؛ PENDING/REVOKED أو evidenceVerified=false → RIGHTS_NOT_VERIFIED |
| C06 evaluates expiry boundary | nowMs=1999 يسمح عند بقية الشروط؛ 2000 و2001 → RIGHTS_EXPIRED؛ validUntilMs=null يسمح؛ حقل validUntilMs محذوف → INVALID_SNAPSHOT |
| C07 binds approval to the exact candidate and rights versions | contentVersionId/contentRevision/approvedContentVersion/rightsId/rightsVersion/visibility مختلفة أو verdict غير APPROVED أو snapshotCurrent=false → REVIEW_STALE_OR_MISMATCHED؛ candidate.version=3 وexpectedVersion=3 مع approvedContentVersion=2 ونفس revision يرفض |
| C08 requires current independent review authority | reviewer=author أو inactive أو role=ORG_ADMIN أو actionAllowed=false أو deny=true أو scope مختلف أو reviewedAtMs=1001 → REVIEWER_NOT_AUTHORIZED؛ reviewer=publisher=editor يظل مسموحًا إذا غير author؛ snapshotCurrent=false تعالج في C07 حسب الترتيب |
| C09 requires resolved eligibility | UNKNOWN/RESTRICTED أو requiredConsentSatisfied=false أو snapshotCurrent=false → ELIGIBILITY_UNRESOLVED؛ policyVersionId فارغة → INVALID_SNAPSHOT |
| C10 restricts markets and rechecks revoked rights | requested=[market-b] أو [] أو [*]، أو allowed=[]/[market-a,*] → MARKET_NOT_ALLOWED؛ بعد نجاح دعوة، اجعل rights.reviewState=REVOKED في snapshot جديدة → RIGHTS_NOT_VERIFIED، دون cache لقرار سابق |
| BOUNDARIES counts Unicode without trimming input | title من255 emoji وbody من20000 emoji يقبلان؛256/20001 يرفضان INVALID_SNAPSHOT؛ title/body فراغ فقط يرفضان؛ locale بطول1/36 يرفض و2/35 يقبل؛ قارن input بعد كل دعوة بقبلها |
| PRECEDENCE returns the earliest reason only | publisher deny وحق expired → PUBLISHER_NOT_AUTHORIZED؛ state DRAFT مع version قديم → STATE_NOT_REVIEWABLE؛ right binding خاطئ مع review قديم → RIGHTS_BINDING_MISMATCH؛ review قديم مع eligibility UNKNOWN → REVIEW_STALE_OR_MISMATCHED |

- [ ] **Step 6: شغّل الاختبارات وأكمل الحد الأدنى عند فشل سلوكي.** المتوقع كل subtest ناجح و0 fail و0 skipped، مع deepFreeze للنجاح والرفض؛ سجل العدد الفعلي دون افتراض أنه10 أو13. تأكد أن مخرجات الرفض لا تحتوي body أو evidence أو بيانات حساب.
- [ ] **Step 7: تحقق الجوار والبوابات.** شغّل `npm run lint` ثم عينة HD01 ثم `npm test` و`npm run build` و`git diff --check`. npm run lint يشمل server/test وفق tsconfig الحالي؛ لا tsconfig جديدة. افصل إخفاق بيئة/IPС عن إخفاق التطبيق ولا تستبدل مجموعة كاملة بعينة. راجع أي تغيير يولده build في api/index.js: لا ترفعه مع الثلاثة ملفات ولا تحذف تغييرات مجهولة؛ قارن واحفظ الدليل ثم عالج وفق workflow.
- [ ] **Step 8: راجع diff ثم commit محدود.** تحقق أن policy لا تستورد غير الأنواع ولا تستخدم globals/IO أو تغير input، وأن المكتبة/guards/schema لم تتغير. أضف الملفات الثلاثة بالاسم فقط، ثم `git commit -m "feat(content): add public text publication eligibility policy"`. سجّل SHA والـred/green والبوابات وحدودها؛ لا git add عام.

## قبول التسليم والرجوع

- [ ] PASS لكل C01–C10 وBOUNDARIES وPRECEDENCE، وtypecheck والجوار والبوابات ذات الصلة؛ CI ناجح على رأس التنفيذ نفسه بعد رفعه، لا نتيجة فرع الوثائق.
- [ ] بيان مراجعة أمان محدود: منع صريح، مراجعة إصدار، عدم ملكية مؤسسية، وسياسة/حق غير محسومين يرفضان؛ لا اعتبار ذلك تحققًا من مصدر snapshots.
- [ ] التقرير يميز Implemented/Tested/CI verified من Merged/Deployed؛ لا merge/deploy/Production/migration/paid capability. الرجوع revert لcommit الملفات الثلاثة فقط؛ لا بيانات أو schema لاستعادتهما.

لا يبدأ PK05-B تلقائيًا: يحتاج مواصفة loader/transaction والتفويض الحالي والنشر والسحب والكتالوج وبوابات الحقوق والسياسة والموارد. التوصية تنفيذ هذه المهمة الواحدة مباشرةً في جلسة التنفيذ بعد مراجعة نطاقها، دون توزيعها إلى مهام متوازية أو إعادة تصميم بقية رتقاء.
