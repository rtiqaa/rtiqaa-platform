# 13 — سجل السياسات وإصدارات القواعد

أي حقل ruleVersionId/policyVersionId/rubricVersionId في العقود مرجع إلى سجل خادمي reviewed ومنشور، وليس تعليمات نصية ينفذها العميل أو كودًا يرفعه المنظم. تعديل قاعدة منشورة ينشئ إصدارًا جديدًا. كل أثر رسمي يثبت الإصدار. دورة كل policy: DRAFT → REVIEWED → PUBLISHED → RETIRED، والناشر مستقل عن المؤلف حين تتطلب السياسة four-eyes.

## صيغ القواعد المعتمدة في التصميم

| نوع القاعدة | حقول إلزامية ومجالها | خوارزمية القرار |
| --- | --- | --- |
| CompletionPolicy | requiredContentVersionIds، requiredEvidenceTypes، minAssessmentPercent من0 إلى 100، selfReportAllowed | جميع required nodes مكتملة حسب النوع؛ self-report لا يقوم مقام evidence verified |
| QuestionScoringPolicy | kind EXACT_MATCH/PARTIAL، maxScore>0، penaltiesAllowed=false افتراضيًا، rubric criteria/points | exact set equality للأسئلة متعددة الاختيار، أو partial formula معلنة ومجمدة؛ سقف maxScore وأرضية0 |
| GradePolicy | categoryWeights، missingPolicy EXCLUDE_UNGRADED/ZERO_AFTER_DEADLINE، rounding HALF_UP، displayScale=2، retakePolicy LATEST/HIGHEST/AVERAGE | نسبة category من الدرجات المؤهلة؛ weights مجموع100؛ coverage يعلن missing؛ لا ZERO إلا policy صريحة ونافذة مكتملة |
| PrerequisitePolicy | nodes {nodeId,kind COURSE/ALL/ANY,courseCode?,minGrade?,children[]}، rootNodeId | DFS يرفض الدورة/مرجع مفقود؛ COURSE يقارن نتيجة رسمية وفق grade scale المنشورة، ALL/ANY تطبق على أطفال غير فارغين |
| ProgramRequirement | kind COURSE/CREDIT_GROUP/OUTCOME، courseCodes أوoutcomeIds، minCredits، minimumGrade?، countPolicy | اختيار credit واحدة لا تحسب مرتين عبر groups إلا allowDoubleCount معلن؛ الخطة والساعات مع credit system ثابت |
| GameRule | gameType QUIZ/MATCH/SEQUENCE، contentVersionIds، pointsCorrect≥0، maxActions>0، maxDurationSeconds>0، repeatRewardPolicy ONCE_PER_VERSION/ONCE_PER_DAY/NONE | server يعيد بناء sequence ويقارن الإجابات من نسخة محمية؛ لا وقت عميل لحساب مكافأة مالية |
| CompetitionRule | activityVersionIds، maxAttempts>0، scoreAggregation BEST/LATEST/SUM، tiePolicy SHARED_RANK/SERVER_ELAPSED، disputeWindowSeconds، outagePolicy PAUSE/EXTEND/CANCEL | تجميع نتائج مؤهلة فقط؛ ترتيب تنازليscore معtie معلن؛ لا randomness بعد التسجيل؛ النهائي بعد integrity/dispute |
| PrizeRule | currency، rankBands{fromRank,toRank,amountMinor}، tieAllocation EQUAL_SPLIT/SHARED_FIXED، fundingBudgetId | يحسب أقصى التزام قبل النشر بما في ذلك تعادل؛ EQUAL_SPLIT بـminor units وفائض وفق قاعدة معلنة؛ لا تجاوزfunding |
| EntitlementPolicy | featureCode، subjectScope PERSONAL/ORGANIZATION، enabled، quotaUnit، quotaLimit، period، grace/read policy | الاستحقاق التجاري يضاف إلىauthorization ولا يحل محله؛ shared reservation يمنع تجاوزquota |
| InstitutionServicePolicy | leave accrual/balance rules، book loan limits، transport capacity، booking overlap | لا payroll قانوني عام؛ الرصيد والسعة من مصدر سجل موثوق لا client |

الحقول الاختيارية لها شرط نوع واضح: COURSE لا children ولا غياب courseCode؛ ALL/ANY لا courseCode وتحتاج children. Program requirement يحدد kind وحقولها اللازمة؛ unknown/غير ذي صلة يرفض. نص rubric إرشاد للمراجع وليس تعليمة executing AI لتغيير الدرجة تلقائيًا.

## معادلات وقواعد لا يترك تفسيرها للمنفذ

PARTIAL_CREDIT للأسئلة متعددة الاختيار: C عدد الخيارات الصحيحة ويجب C>0، وW عدد الخيارات غير الصحيحة؛ score=maxScore×max(0,hits/C−wrong/W)، ويعد wrong/W صفرًا إذا W=0. الناتج لا يتجاوز maxScore ولا يصبح سالبًا. EXACT_MATCH يتطلب تطابق مجموعة الاختيار كاملة. choice IDs من نسخة السؤال ثابتة.

GradeScale policy لها bands بإصدارات: code/minPercent/maxPercent/gradePoints/isPassing، ranges تغطي المجال المعلن بلا overlap؛ lower bound inclusive وupper exclusive إلا100 inclusive. GPA=sum(eligible gradePoints×credits)/sum(eligible credits)، مع استبعاد pass/fail غير المحتسب وعدم مضاعفة credit المعادلة وفق ProgramVersion. retakePolicy يحدد نتيجة المقرر الرسمية المحتسبة قبل التجميع؛ transcript يحفظ policy/scale versions. غياب scale أو credit mapping يمنع official publication.

سياسات الخدمات finite typed: SERVICE_LEAVE تحدد CALENDAR/WORKING وأيام الاستحقاق والترحيل والموافقة؛ SERVICE_LIBRARY تحدد عدد القروض ومدتها وصلاحية الحجز؛ SERVICE_BOOKING تحدد أفق ومدة الحجز وموافقته. working-days calendar وstaff balances يتبعان المؤسسة، ولا تعلن payroll قانونيًا عالميًا. السعة النهائية للنقل من vehicle resource لا payload أو policy تتجاوزها.

## اختيار السياسة والسريان

المؤسسة تحدد grade/calendar/admission/credit policies ضمن حقوقها، ولا تعدل safety/tenant invariants. المنظم يختار game/competition/prize من أنواع مدعومة؛ حدود العمر/السوق تحسمها platform policy. المرجع التاريخي لا يعاد حله إلى latest policy؛ يبقى snapshot أو pinned version.

قبل استخدام policy في كتابة/محاولة/جائزة: validate schema → referenced entities same authorized scope → graph/amount/weight validation → immutable published status → effective interval → current feature eligibility. مرجع مجهول أو retired للاستخدام الجديد =422 POLICY_NOT_ELIGIBLE، وتعذر قراءة policy =503 POLICY_UNAVAILABLE، وليس fallback permissive.

## أمثلة مقصودة

درجة واحدة 0/10 ومنتج missing في نفس الفئة: EXCLUDE_UNGRADED يعرض0 معcoverage 50%، ولا يحولmissing لدرجة ثانية؛ إذا policy صفر بعد deadlines انقضت، denominator يشمله بعد تطبيقالشرط. تغيرpolicy لاحقًا لا يعيد حساب transcript منشور دون correction.

منافسة لها جائزتان20 و10 ووحدةcurrency minor: قبل cash publication تحسبshared rank worst case؛ إذا SHARED_FIXED مع10 فائزين متعادلين فقد يتجاوز 30؛ إما تمول الحد الأعلى أو تختارEQUAL_SPLIT معلنة أو ترفضالنشر. لا وعد غائم بأن رتبة واحدة تعني فائزًا واحدًا.

## قبول RULE

RU01: policy مرجعه مفقود / غير منشور/غير مأذون يرفض قبل effect.
RU02: prerequisite cycle أوsum weights ≠ 100 أوcredit double counting يرفض النشر.
RU03: قواعد تعادل وصرف أقصى وتكرار reward deterministic؛ لا تجاوز تمويل.
RU04: تعديل policy لا يغير محاولة/درجة/شهادة سابقة؛ التصحيح الرسمي عملية مراجعة.
