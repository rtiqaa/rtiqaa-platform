# 07 — الاشتراكات والرسوم والجوائز والدخل

نطاق V17/V21/V24. **لا مزود دفع أو شروط سوق معتمدة بهذه الوثيقة**. التصميم يحدد المحاسبة والتدفق وتبقى القدرات المالية OFF حتى بوابات اعتمادها.

نموذج القيمة والدخل نفسه قيد النقاش في [17](17-value-and-creator-economy.md). هذا الملف قواعد تقنية مستهدفة للتسوية عند اعتماد القدرة المعنية؛ لا يعتبر أمثلة المالك عن الهدايا والوكالات متطلبات نهائية، ولا يحصر رتقاء في الجوائز.

## فصل أربع علاقات

1. اشتراك مؤسسة يغطي workspace وأعضائها المؤهلين؛ العضو لا يُطلب منه دفع اشتراك فردي لنفس الحق.
2. اشتراك شخصي اختياري مستقل عن دور المؤسسة.
3. رسوم مؤسسة على طالب: الدائن هو المؤسسة؛ ليست إيراد SaaS للمنصة تلقائيًا.
4. جائزة/دخل مستحق لمستخدم: التزام ممول لا نقاط XP ولا إيراد معترفًا به لمجرد وعد.

PlanVersion = features/limits/currency/priceMinorUnits/billingInterval/taxPresentationPolicy. الأسعار بأصغر وحدة للعملة مع currency exponent معتمد؛ لا افتراض منزلتين لكل العملات. لا floats مالية؛ decimal credits/currency rates بإصدار ومصدر وتاريخ. cross-currency settlement يحتاج separate conversion transaction ولا تجمع أرصدة بعملات مختلفة.

## الاشتراك والدفع

Subscription: TRIAL → ACTIVE → GRACE → PAST_DUE → SUSPENDED، أو CANCEL_AT_PERIOD_END → CANCELED. السريان من server verified payment/contract؛ لا redirect نجاح من المتصفح. paid capabilities ترتبط server entitlement snapshot بإصدار، ولا تمنح read authorization لبيانات. التعثر قد يوقف عمليات مدفوعة بعد grace معلن، ولا يمحو الحسابات والدرجات والبيانات؛ export/read-rights تخضع للعقد والسياسة وليس مزاج العميل.

PaymentIntent: CREATED → PENDING → SUCCEEDED/FAILED/EXPIRED؛ refund REFUND_PENDING → REFUNDED/PARTIAL_FAILED قابل للتسوية. provider webhook signature/age/providerAccount يتحقق قبل queue. unique(provider,eventId) وpayment provider ref؛ out-of-order event لا يرجع نجاحًا نهائيًا إلى pending. reconciliation job يقارن statement وledger ويولد case للفروق؛ لا تعديل يدوي لحالة نجاح دون دليل.

Invoice immutable بعد إصدارها؛ credit note للتصحيح، لا تعديل مبلغ فاتورة مدفوعة. allocator يربط payment بالـinvoice/charge ويحفظ مبالغ applied/unapplied؛ currency mismatch يرفض. الموظف المالي scope المؤسسة فقط، four-eyes للرد/الصرف فوق policy threshold مع عدم اعتماد المنشئ نفسه. threshold إعداد مؤسسي/منصة قبل التشغيل، وغيابه يمنع العملية المحتاجة اعتمادًا.

## دفتر مالي موحد بقواعد منفصلة

LedgerAccount: owner/type/currency. JournalTransaction + LedgerEntries debit/credit: مجموع debits = credits في العملة نفسها قبل commit؛ amountMinor >0، وكل entry مرتبط بالمعاملة. posted entries append-only؛ reversal بمعاملة مرجعية. قيد external/sourceId unique يمنع posting مرتين. labels AR/AP/revenue/cash/escrow مسؤولية نموذج محاسبي يعتمدها مالك المالية؛ لا تدعي هذه الحزمة صلاحية حسابات قانونية لكل بلد.

تحديث balance projection داخل transaction مع row locking/check funds؛ الدفتر مصدر الحقيقة. funding transfer/reservation/payout/refund لها أنواع مختلفة. holds تمنع الصرف؛ available = funded - reserved - settled وفق دفتر نفس العملة، لا based-on-UI count.

## الجوائز النقدية

PrizeBudget: sponsor/organizer، currency، funded amount، reserved amount، proof/payment link، eligibilityPolicyVersion. لا نشر وعد جائزة قبل توفر funding verified وحالة الاعتماد والأهلية. عند أول إعلان عام تخصص الميزانية حصريًا للمسابقة ويحجز maximumExposure داخل transaction النشر؛ لا تسمح الميزانية نفسها بوعد مسابقة أخرى. تفاصيل التحويل للفائزين والإلغاء والتسوية في [14](14-cross-domain-lifecycles.md). cash-prize competition في التصميم الأول مجاني الدخول؛ أي paid-entry أو سحب عشوائي أو تحويل نقاط لمال يحتاج دراسة منتج/امتثال مستقلة، ولا يُفعل بهذه العقود.

FinancialObligation بمفتاح مصدر ثابت يحفظ الالتزام عبر تغيّر ranking/statement snapshots؛ التمويل وحجزه وتصحيحه في معاملة واحدة، وPayout يشير إلى obligationId لكلا PRIZE وCREATOR. تفاصيل التصحيح بعد PAID وعدم دفع التزام ثانٍ في [14](14-cross-domain-lifecycles.md).

بعد FINALIZED للمنافسة: PrizeAward يثبت rankingSnapshot وruleVersion وrecipient وamount ومصدر التمويل. eligibilityVerified ثم PENDING_APPROVAL → APPROVED → PAYOUT_PENDING → PAID؛ DISPUTED/HOLD/REVOKED حالات تمنع الصرف. اعتماد المنظم والمراجعة المالية منفصلان عن احتساب score. duplicate payout يستخدم payout idempotency key/provider reference؛ timeout لا يعاد دفعه عميانيًا، بل يستعلم/يسوي حالة العملية. SENT/UNKNOWN/PAYOUT_PENDING تحفظ الحجز والتعرض حتى دليل نهائي من المزود؛ التصحيح يسجل AdjustmentCase ولا يحرر تمويلًا قد صُرف خارجيًا.

تصحيح نتيجة بعد دفع جائزة يفتح dispute/recovery case؛ لا تعديل balance المستخدم أو تحصيل عكسي دون عقد وسياسة وإجراء مناسب. المستفيد غير المؤهل يحتجز استحقاقه pending review أو ينتقل وفق قواعد مسابقة منشورة، لا قرار عشوائي بعد النهاية.

## صناع المحتوى

CreatorAgreementVersion يحدد الترخيص والحقوق ونسبة الإيراد/مبلغًا وتوقيت احتساب الإيراد وفترة refund وcurrency. RevenueShare accrual مصدره معاملة ناجحة معترف بها بعد سياسة الاسترجاع، لا likes/views مزيفة. بيان دوري وdispute وpayout مؤهل؛ المحتوى removed/rights disputed يوقف accrual وفق اتفاقه، مع history لا تمحى.

## قبول FIN

FI01: webhook مكرر أو out-of-order لا يضاعف المال أو entitlement؛ client redirect لا يمنح ACTIVE.
FI02: journal غير متوازن أو currency mismatch أو double spend يرفض transaction.
FI03: refund/chargeback/cancel له أثر صحيح ومدقق؛ لا حذف سجل تعليمي بسبب فشل دفع.
FI04: cash competition بلا funding/policy/eligible recipient تظل مقفلة.
FI05: timeout بعد إرسال payout لا يسبب صرفًا ثانيًا؛ reconciliation يحسم pending.
FI06: منشئ صرف لا يعتمد نفسه عندما four-eyes required؛ مراجع مؤسسة لا يرى مالية أخرى.
FI07: XP وscore وmastery منفصلة؛ creator accrual له مصدر وترخيص وتسوية واسترجاع.
