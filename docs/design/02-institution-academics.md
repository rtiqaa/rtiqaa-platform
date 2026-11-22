# 02 — المؤسسات والمدرسة والجامعة والتدريب

نطاق V02/V03/V04/V05/V09/V21/V22. امتداد للمصدر الحالي لا LMS ثانٍ.

## تقويم وهيكل مشترك

AcademicYear يملك تاريخي بداية/نهاية، وAcademicPeriod له نوع TERM/SEMESTER/QUARTER/CUSTOM ووحدة المؤسسة وtimezone. لا اشتراط سبتمبر أو فصلين أو منهج وطني واحد. أسماء العرض مترجمة؛ الترتيب لا يستنتج من الاسم. Section/Cohort مجموعة دراسية؛ Room مكان مادي مستقل. Subject تعريف مادة؛ CourseOffering تقديمها في فترة؛ ContentVersion محتوى قابل لإعادة الاستخدام؛ TeachingAssignment علاقة التدريس الرسمية.

العمليات: فتح سنة وفترة، إنشاء section وsubject، إنشاء offering، تعيين المعلم، قبول طالب وتسجيله، ربط guardian، إنشاء schedule، نشر النتائج/تقارير، إغلاق فترة. offering ينشأ بلا معلم ثم assignment منفصل؛ لا دورة اعتماد إنشاء. بعد الإغلاق تمنع الكتابة العادية؛ reopen صلاحية وسبب ومدقق.

## المدرسة ودورة الطالب

Application: DRAFT → SUBMITTED → UNDER_REVIEW → ACCEPTED/REJECTED/WITHDRAWN. القبول ينشئ student record إذا لم يوجد، ولا ينشئ حساب دخول قسريًا. account-link invitation منفصلة موثقة. كل student record له institutionalNumber فريد في tenant؛ account قد يرتبط بسجلات عدة في جهات مختلفة. لا dedupe تلقائي على الاسم.

Enrollment: ACTIVE → TRANSFERRED/SUSPENDED/GRADUATED/WITHDRAWN. النقل يغلق placement القديمة ويفتح الجديدة بتاريخ سريان ومعاملة واحدة ويحفظ before/after؛ لا يستبدل الصف داخل user بوصفه التاريخ الوحيد. إعادة الطالب لا تحذف درجاته أو حضوره. الترفيع batch job بdry-run ومراجعة أسباب رفض كل طالب ومفتاح تكرار؛ لا نجاح كلي وهمي عند partial failure.

التدريس والواجبات والحضور تعتمد على تكليف وتسجيل نافذين وقت العملية. تقرير ولي الأمر يعرض منشورًا ومسموحًا فقط لكل ابن مع قفل تبديل الطفل/المؤسسة لمنع استجابات متأخرة من context قديم.

## الجامعة والكلية

Program → ProgramVersion → ProgramRequirements؛ المتعلم يلتحق بإصدار خطة ثابت. CatalogueCourse تعريف مقرر وساعات/نوع credit system؛ Offering في academic period مع sections/capacity. UniversityRegistration تربط student record وoffering، ولا تعيد استخدام school classroom field كخطة جامعية.

التسجيل: يقرأ نافذة التسجيل وحالة الطالب وholds والمقاعد والمتطلبات والحد الائتماني والتعارض؛ يقفل صف capacity وينفذ insert بعد إعادة التحقق. OPEN → ENROLLED/WAITLISTED، ثم DROPPED ضمن النافذة أو WITHDRAWN خارجها حسب سياسة مرخصة. seat وregistration يتغيران بنفس transaction. عند انسحاب مقعد يُعرض على أول مؤهل في waitlist بمهلة وسياسة معلنة، ولا يتجاوز متطلبات الأهلية.

Prerequisite لغة قواعد versioned: ALL/ANY على courseCode + minGrade وco-requisite. تمنع دورات prerequisites قبل نشر الخطة. substitution/waiver يحتاج approver وسبب ومرجع؛ لا تعديل درجات لاستيفاء متطلب. الحد الأقصى للساعات وسياسة إعادة مقرر والتحويل/GPA من GradingPolicyVersion، لا قواعد بلد ثابتة.

GraduationCheck يسجل إصدار الخطة، والمقررات/التحويلات المحتسبة، والساعات، وGPA وفق السياسة، والأسباب التي تمنع التخرج. يحتسب من نتائج رسمية؛ لا quiz score شخصي. transcript snapshot موقع المنصة مع مصدر issuer، وتصحيح رسمي بإصدار جديد. لا ندعي معادلة أو اعتماد خارجي.

## التدريب والمهارات

TrainingProgram بإصدار ومخرجات ومدد، دفعة fixed-date أو self-paced، وشروط حضور/إنجاز/اختبار. تقييم عملي له rubric ومقيّم وإثبات؛ mastery ليس نسبة المشاهدة. mentor access محدود لمتعلم أو مجموعة موافق عليها. محو الأمية ومسارات النساء والمهن محتوى/برامج مهيأة، لا نسخ جداول أو صلاحيات جنس عامة.

## الجداول والموارد

ScheduleEntry = offering + instructor assignment + room? + cohort + local interval + timezone + recurrence rule + effective date range. خزّن occurrences في أفق محدود وإصداره، وافحص overlap في instructor/cohort/room بسريان الفترة. تعارض الموارد يرفض transaction بـSCHEDULE_CONFLICT مع تفاصيل مسموحة. الاستثناءات والعطل والإلغاء بإصدار، وإعادة الجدولة ترسل إشعارًا مرة واحدة. الغرفة الافتراضية لا تتعارض إلا بقيد provider/host معلن.

## الخدمات المؤسسية الموسعة

لكل خدمة permission وowner مستقلان؛ لا توسيع student record بكل الحقول:

| الخدمة | الكيانات والقواعد | نتيجة العملية |
| --- | --- | --- |
| الرسوم | StudentCharge/Invoice/Payment/Allocation؛ فصل رسوم الطالب عن اشتراك المؤسسة | رصيد وتحصيل وتسوية دون محو السجل عند التعثر |
| الموظفون | StaffRecord/Contract/LeaveRequest/LeaveBalance؛ بيانات HR حساسة | اعتماد إجازة وخصم رصيد تحت lock؛ لا payroll قانوني عام بلا country pack |
| المكتبة المؤسسية | CatalogItem/Copy/Loan/Reservation | checkout يفحص نسخة متاحة، return لا يتكرر، fines فقط حسب سياسة مؤسسة |
| النقل | Route/Stop/Vehicle/Trip/PassengerAssignment | سعة وربط ركوب، لا موقع طفل علني أو مشاركة رحلة خارج صلاحية |
| المرافق | Asset/Room/Booking/MaintenanceTicket | منع حجز متداخل/مورد تحت صيانة |
| الدعم | Case/Message/SLA/Assignment | تحقق صاحب القضية/المسؤول وإخفاء بيانات حساسة من الإشعارات |

Payroll والتراخيص المحلية والتكامل مع الجهات الحكومية لها extension packs مع اختبارات سوق منفصلة، ولا يُصطنع لها قانون موحد.

## التحليلات

قراءة مشتقة بإصدار تعريف المؤشر وزمن تحديث ونطاق. عرّف denominator للحضور والتقدم ولا تخلط missing وzero. export job يتحقق authorization عند الطلب وعند التنزيل، ويتضمن watermark نطاق/تاريخ وصلاحية رابط قصيرة. cross-institution aggregate يحتاج اتفاقًا وthreshold منع استنتاج أفراد؛ لا خام بيانات مؤسسات أخرى.

## قبول ACADEMIC

AC01: قبول طالب دون حساب، وربطه لاحقًا دون نسخ درجات/سجلات.
AC02: نقل/سحب/إعادة طالب مع بقاء التاريخ ورفض وصول المعلم القديم.
AC03: آخر مقعد يطلبه متعلمان → واحد ENROLLED والآخر وفق waitlist؛ لا تجاوز capacity.
AC04: prerequisite/waiver/credit limit وGPA policy مختلفة تنتج قرارًا صحيحًا موثقًا.
AC05: لا publish لخطة دورية، ولا graduation من نتائج غير رسمية.
AC06: schedule يتعارض عبر timezone/DST وتغيير مدرس → رفض/إعادة جدولة معلنة.
AC07: إجازة/نسخة كتاب/حافلة/حجز مورد لا يتجاوز الرصيد أو السعة بالتزامن.
AC08: التقارير لا تستنتج طفل مؤسسة أخرى ولا تعتبر missing grade صفرًا تلقائيًا.
