# 11 — التشغيل والجودة والسعة والتكلفة

نطاق V22/V23/V24/V25. أهداف الأرقام أدناه **engineering targets مقترحة للقبول، لا قياسات حالية ولا ضمانات تعاقدية**.

## بيئات وشكل النشر

Development وCI وPreview وProduction منفصلة DB/buckets/credentials/provider test identities؛ لا نسخ طلاب حقيقيين للاختبار. نحافظ على runtime المصدر الحالي؛ يعاد التحقق من حقيقة الاستضافة والإعدادات قبل اختيار topology أو تفعيل worker. Web/API builds reproducible من lockfile وSHA؛ secrets من إعدادات البيئة لا source/browser.

الـmodular monolith له HTTP runtime وworker process من نفس source/domain services عند تفعيل jobs. كل مهمة خلفيّة لها persisted job/outbox وقفل lease، ولا تعتمد على in-process timer داخل function ينام. اختيار host تشغيل worker قرار نشر مستقل؛ عند عدم توفره توقف feature التي تحتاج durable jobs بدل ادعاء أنها تعمل.

Outbox transaction مع business write وeventId/schemaVersion/tenant or owner/aggregateId/traceId/payload minimal. consumer inbox unique(consumer,eventId)؛ at-least-once مع effects idempotent. retry exponential 1m/5m/30m/2h ثم DLQ بعد حد إعداد 5 محاولات افتراضي؛ lease ينتهي ليعيد worker آخر المعالجة. refresh authorization قبل إرسال محتوى خاص أو تشغيل export، وتحديث/sحب المورد يولد invalidation. لا نعد exactly-once delivery للمزود.

## المراقبة والأهداف

| المحور | هدف تصميمي أولي | طريقة القبول |
| --- | --- | --- |
| Availability core | 99.5% شهريًا كهدف داخلي مبدئي | success نسبة طلبات core المؤهلة؛ أخطاء server/timeouts محسوبة؛ provider impact منفصل ومعلن |
| Core reads | p95 ≤500ms عند حمل السيناريو المعتمد | DB وAPI مع بيانات واقعية اصطناعية؛ cache warm/cold معلنان |
| Core writes | p95 ≤1000ms دون external calls | commit شامل authorization/audit/outbox؛ لا provider send في transaction |
| Web critical flow | LCP هدف ≤2.5s على profile جهاز/شبكة معلن | قياس صفحات حقيقية باللغتين لا development bundle |
| AI | deadline provider 30s وoutput limit لكل action | timeouts وفشل وusage reservation؛ لا يطبق عليه core latency |
| Recovery | RPO هدف ≤24h وRTO هدف ≤8h أوليًا | restore drill؛ السجلات المالية قد تحتاج أقصر قبل تفعيلها |
| Storage | checksum/size/owner verify قبل ACTIVE | upload failure/quarantine/expired grants |

إذا الهدف يحتاج خدمة مدفوعة غير متاحة يسجل blocker أو يعدل الهدف صراحة قبل الالتزام، ولا نفترض أن خطة مزود مجانية تحقق SLO/backup. يقدم التقويم التشغيلي مسؤول incident وon-call ووسيلة تصعيد متاحة، لا أسماء فريق وهمية.

Structured logs: requestId/action/contextId/resourceType/errorCode/duration بلا أسرار وraw prompts/PII. metrics per operation/org anonymized، saturation pool، queue age، duplicate rate، AI budget، download egress، auth denied، restore status. readiness لا يعلن ready إذا schema/DB أو worker critical dependency غائبة، liveness منفصل كي لا يدخل restart loop على فشل provider عابر.

Incident: detect → triage severity → contain feature/credential → restore/rollback → verify journeys → communicate approved summary → postmortem/actions. feature kill switch خادمي يسحب dangerous capability دون حذف بيانات؛ لا toggle عميل يتجاوز policy.

## النسخ والاحتفاظ والحذف

Backup مشفر ومفصول صلاحية، يومي كحد تصميم أولي مع retention 30 يومًا مقترحًا وrestore شهري من بيئة معزولة. PITR خيار يتطلب مزودًا وتكلفة واعتمادًا؛ لا claim أنه متاح الآن. ملفات assets بإصدارات أو retention حسب حق الاستخدام. restore يعالج DB وobjects وsecrets/version وidempotency journal حتى لا يعيد دفع/جوائز.

RetentionProfile بإصدار حسب نوع بيانات وسوق وعقد: لا default قانوني عالمي. raw operational logs 30 يومًا هدف تقني أولي؛ البيانات الشخصية/المحادثات قابلة لسياسة user deletion مع holds؛ official/financial records لها approved schedule قبل تخزينها الحقيقي. حذف account يمر verify → scoped export → hold check → erase/anonymize → index/object invalidation → completion report. لا نشر قائمة من حُذفوا.

## اختبارات وevidence

unit/domain invariants؛ API contract success/validation/errors؛ PostgreSQL transaction/FK/RLS بruntime role حقيقي؛ concurrency/duplicate/order؛ browser signed-in/RTL/LTR/mobile/accessibility؛ provider fake failure contract ثم acceptance بمزود اختبار؛ load/soak/restore/security regression. لا تجاوز meaningful tests أو TLS للوصول لأخضر.

سجل لكل test case في requirements.json: المعرّف acceptance موجود، implementation test file يضاف في حزمة التنفيذ وليس ادعاء أنه موجود الآن. لا تعد قراءة اختبار أو اسم ملف نتيجة نجاح. أدلة كل إصدار تربط SHA وschema ledger وconfig manifest وحالة provider ونتيجة tests/browser/restore.

## سيناريوهات حساب لا أرقام تكلفة مختلقة

| السيناريو | افتراض تخطيط قابل للتبديل | المقصود |
| --- | --- | --- |
| Small | 1000 MAU، 50 concurrent core، 100 AI requests/day، 100GB stored | قياس صلاحية الإطلاق الأولي فقط |
| Base | 10000 MAU، 250 concurrent، 1000 AI/day، 1TB stored | تقدير التوسع والتكلفة والحمل |
| High | 100000 MAU، 1000 concurrent، 10000 AI/day، 10TB stored | اختبار ضغط/تصميم bottlenecks قبل التزام التوسع |

هذه مدخلات model لا مستخدمون موجودون أو سعة مثبتة. AI لكل سيناريو input/output متوسط مقاس؛ video egress = plays × averageBytesTransferred؛ DB = measured rows/queries/IO؛ messages = attempts × channel price؛ support/moderation = tickets/reports × handling time × resource rate. أدخل أسعارًا مؤرخة ومناطق/ضرائب/عملة وإعادة محاولات، ثم monthly total وcontingency يتفق عليه المالك. budget hard caps وalerts 50/80/100% مقترحة؛ الوصول 100% يوقف actions متغيرة التكلفة وفق policy دون إفساد بيانات المستخدم.

## قبول OPS

OP01: restore إلى بيئة جديدة يثبت بيانات/أصول/نسخة ومخطط ورحلات، ولا يعيد effect مالي.
OP02: worker crash بعد send وقبل ack ثم replay لا يضاعف business effect؛ DLQ يمكن مراجعته بإذن.
OP03: load profile يعرض p95/errors/DB pool/queue/cost، وتوثق أي فجوة قبل الإعلان.
OP04: secrets/PII لا تظهر في logs/errors/artifacts؛ env isolation مثبت باختبارات guard.
OP05: rollout code/schema expand/backfill/switch مع feature OFF، ثم canary/قبول، وrollback/recovery مختبران.
