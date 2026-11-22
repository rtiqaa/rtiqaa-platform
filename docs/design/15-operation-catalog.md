# 15 — كتالوج العمليات المستهدفة

هذه عقود تصميم وليست APIs منشورة. المصدر الآلي [OpenAPI](openapi.json)؛ القواعد العابرة [14](14-cross-domain-lifecycles.md). جميع query/path identifiers selectors وليست صلاحيات.

## V01 — الحساب ومساحات العمل

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `getMyAccount` — `GET /api/v2/me` | path/query فقط → Account | authenticated owner; never based on DTO role alone; SEC01, UX01 |
| `updateMyAccount` — `PATCH /api/v2/me` | displayName?, locale?, timezone?, expectedVersion → Account | owner; protected identity fields rejected; SEC01, UX03 |
| `listWorkspaces` — `GET /api/v2/me/workspaces` | path/query فقط → Membership[] | authenticated owner; active/suspended memberships only for self; SEC03, UX04 |
| `listLearningContexts` — `GET /api/v2/me/learning-contexts` | path/query فقط → LearningContext[] | server-provisioned personal/org/offering/competition contexts revalidated by account/member/registration; no invented body context; SEC01, SEC02, SG05 |

## V02 — المؤسسات والعضويات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createOrganization` — `POST /api/v2/organizations` | name, slug, organizationType, countryCode, locale, timezone → Organization | eligible authenticated account; creates admin in same transaction; SEC05 |
| `inviteMember` — `POST /api/v2/organizations/{organizationId}/invitations` | inviteeEmail, roleCode, unitIds, expiresAt → Membership | admin member; role allowlist; no platform privilege grant; SEC02, SEC05 |
| `revokeMember` — `POST /api/v2/organizations/{organizationId}/memberships/{membershipId}/revoke` | expectedVersion, reason → Membership | admin; same org; preserve last admin and audit; SEC03, SEC05 |
| `createPolicyDraft` — `POST /api/v2/policies/versions` | contextId, familyId, configuration → PolicyVersion | policy editor scoped to family; safety policies only platform authority; RU01, RU02 |
| `publishPolicyVersion` — `POST /api/v2/policies/versions/{policyVersionId}/publish` | expectedVersion, reviewReferenceId → PolicyVersion | policy publisher after graph/weight/funding/eligibility checks; immutable once published; RU02, RU03, RU04 |
| `grantPermission` — `POST /api/v2/organizations/{organizationId}/permission-grants` | principalType, principalId, permissionCode, unitIds, expiresAt? → PermissionGrant | grant authority can delegate subset of own delegable org permissions; platform/system roles forbidden; SEC02, SEC05, SEC06 |
| `revokePermission` — `POST /api/v2/organizations/{organizationId}/permission-grants/{grantId}/revoke` | expectedVersion, reason → PermissionGrant | grant authority; cannot bypass last-admin or remove external platform safety; SEC03, SEC06 |

## V03 — النظام المدرسي

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createStudentRecord` — `POST /api/v2/organizations/{organizationId}/students` | displayName, institutionalNumber, accountId? → StudentRecord | registrar/admin; account link must be independently verified; AC01, SEC02 |
| `transferEnrollment` — `POST /api/v2/organizations/{organizationId}/enrollments/{enrollmentId}/transfer` | targetSectionId, effectiveDate, reason, expectedVersion → Enrollment | registrar/admin; tenant/period/history invariants; AC02, AS07 |
| `assignTeacher` — `POST /api/v2/organizations/{organizationId}/teaching-assignments` | offeringId, teacherAccountId, role, effectiveFrom, effectiveTo? → TeachingAssignment | admin; teacher active; same offering/tenant; SEC02, AC02 |
| `createSchedule` — `POST /api/v2/organizations/{organizationId}/schedule` | offeringId, instructorAssignmentId, cohortId, roomId?, startsAt, endsAt, timezone → ScheduleEntry | admin scheduler; lock resource ranges; reject overlap; AC06, UX01 |
| `createAcademicPeriod` — `POST /api/v2/organizations/{organizationId}/academic-periods` | parentPeriodId?, name, kind, startDate, endDate, timezone → AcademicPeriod | academic admin; date nesting and noncycle; AC02, AC06 |
| `createOffering` — `POST /api/v2/organizations/{organizationId}/offerings` | subjectCode, academicPeriodId, sectionId?, catalogueCourseId?, title, capacity → Offering | academic admin; course without teacher supported; same tenant links; AC02, AC03 |
| `createAttendanceSession` — `POST /api/v2/organizations/{organizationId}/attendance-sessions` | offeringId, localDate, periodNumber, timezone → AttendanceSession | assigned teacher/admin; effective roster and uniqueness; AS07 |
| `saveAttendanceRecord` — `PUT /api/v2/organizations/{organizationId}/attendance-sessions/{sessionId}/students/{studentRecordId}` | status, notes?, expectedVersion → AttendanceRecord | assigned teacher/admin; session version lock and roster-at-date; draft only; AS07, AS08 |
| `completeAttendanceSession` — `POST /api/v2/organizations/{organizationId}/attendance-sessions/{sessionId}/complete` | expectedVersion → AttendanceSession | assigned teacher/admin; roster completeness, notification event once; AS06, AS07 |
| `createInitialEnrollment` — `POST /api/v2/organizations/{organizationId}/enrollments` | studentRecordId, sectionId, academicPeriodId, effectiveFrom → Enrollment | registrar; same tenant, no placement overlap; account not required; AC01, AC02 |
| `acceptStudentAccountLink` — `POST /api/v2/me/student-record-links/accept` | claimToken → StudentRecord | authenticated account plus single-use verified claim; same org record, no name-based merge; attach no data duplication; AC01, SEC05 |
| `createStudentLinkGrant` — `POST /api/v2/organizations/{organizationId}/students/{studentRecordId}/account-link-grants` | expiresAt → StudentLinkGrant | registrar/admin; sensitive purpose-bound token and reviewed claim process; hash only persisted; AC01, SEC05 |
| `getOffering` — `GET /api/v2/organizations/{organizationId}/offerings/{offeringId}` | path/query فقط → Offering | authorized enrolled/assigned/admin member; no institutional data in public context; SEC02, AC02 |

## V04 — الجامعات والكليات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `publishProgramVersion` — `POST /api/v2/organizations/{organizationId}/programs/{programVersionId}/publish` | expectedVersion, reviewReferenceId → ProgramVersion | registrar; acyclic prerequisites and valid credit policy; AC04, AC05 |
| `registerUniversityOffering` — `POST /api/v2/organizations/{organizationId}/university-registrations` | studentRecordId, offeringId, programVersionId → UniversityRegistration | self student or registrar; recheck prerequisites/holds/credits/capacity under lock; AC03, AC04 |
| `getTranscript` — `GET /api/v2/organizations/{organizationId}/students/{studentRecordId}/transcript` | path/query فقط → Transcript | self student or registrar; published official snapshot; guardian policy explicit; AC05, SEC02 |
| `createProgramDraft` — `POST /api/v2/organizations/{organizationId}/programs/versions` | programCode, revision, title, creditSystem, minCredits, requirements → ProgramVersion | registrar; structured requirement references validated to policy registry; AC04, AC05 |
| `createCatalogueCourse` — `POST /api/v2/organizations/{organizationId}/catalogue-courses` | code, title, credits, prerequisiteRuleVersionId? → CatalogueCourse | registrar; same-tenant prerequisite graph and credit policy; AC04 |
| `dropUniversityRegistration` — `POST /api/v2/organizations/{organizationId}/university-registrations/{registrationId}/drop` | expectedVersion, reason → UniversityRegistration | registered student or registrar; window/drop/withdraw policy and seat release; AC03, AC04 |
| `checkGraduation` — `POST /api/v2/organizations/{organizationId}/students/{studentRecordId}/graduation-checks` | programVersionId → Transcript | registrar or self student; official results and fixed requirement version; AC05 |

## V05 — التدريب والمهارات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createTrainingCohort` — `POST /api/v2/organizations/{organizationId}/training-cohorts` | programVersionId, title, mode, completionRuleVersionId → TrainingCohort | training admin; approved program version; AC04, LE06 |
| `recordSkillEvidence` — `POST /internal/v1/learning/evidence` | contextId, outcomeId, sourceType, sourceId, ruleVersionId, learner → SkillEvidence | server-resolved source or authorized evaluator; self cannot assert mastery; LE06, SEC02 |

## V06 — مناهج الدول

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createCurriculumVersion` — `POST /api/v2/curricula/versions` | countryCode, authority, curriculumCode, revision, locale, effectiveFrom → CurriculumVersion | curriculum editor in owned scope; does not imply ministry approval; LE02, LE05 |
| `listCurriculumVersions` — `GET /api/v2/curricula/versions` | path/query فقط → CurriculumVersion[] | published eligible scopes or authorized editor; no tenant drafts exposed; LE02, SEC02 |
| `mapContentOutcome` — `POST /api/v2/curricula/mappings` | contentVersionId, curriculumVersionId, outcomeId → ContentOutcomeMapping | content/curriculum reviewer with both resource permissions; LE02, SEC02 |
| `createLearningOutcome` — `POST /api/v2/curricula/versions/{curriculumVersionId}/outcomes` | code, title, levelCode, subjectCode → LearningOutcome | curriculum editor in draft version; published references immutable; LE02, RU04 |
| `publishCurriculumVersion` — `POST /api/v2/curricula/versions/{curriculumVersionId}/publish` | expectedVersion, reviewReferenceId → CurriculumVersion | curriculum publisher; source/rights/review and no misleading authority claim; LE02, LE05 |

## V07 — المحتوى وحقوقه

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createContentDraft` — `POST /api/v2/content` | title, kind, contextId → ContentItem | content create in resolved owner/context; no organizationId authority from payload; LE05, SEC02 |
| `publishContentVersion` — `POST /api/v2/content/versions/{contentVersionId}/publish` | expectedVersion, rightsId, visibility, reviewReferenceId → ContentVersion | publisher and reviewer policy; valid rights/age/market; PUBLIC_SCHOOL not global; LE02, LE05 |
| `retireContentVersion` — `POST /api/v2/content/versions/{contentVersionId}/retire` | expectedVersion, reason → ContentVersion | owner/publisher; invalidate grants/index/RAG; preserve history; LE05, LE02 |
| `createContentVersion` — `POST /api/v2/content/{contentItemId}/versions` | locale, title, body, assetIds, outcomeIds, rightsId, expectedVersion → ContentVersion | owner editor; new draft version, never overwrite published version; LE02, LE05 |
| `createAssetUpload` — `POST /api/v2/assets/uploads` | contextId, mimeType, sizeBytes, checksum → UploadGrant | authorized context uploader; generate separate short signed URL safely; AS08, LE05 |
| `finalizeAssetUpload` — `POST /api/v2/assets/{assetId}/finalize` | expectedVersion, checksum → AssetDescriptor | owner; verify actual object size/type/scan/checksum before ACTIVE; AS08, LE05 |
| `requestAssetAccess` — `POST /api/v2/assets/{assetId}/access-grants` | contextId → AssetAccessGrant | actor/resource/current rights authorization; short-lived private URL; LE05, AS08, SEC02 |
| `getContentVersion` — `GET /api/v2/content/versions/{contentVersionId}` | path/query فقط → ContentVersion | owner/scoped institution reader or eligible published reader; current rights; private key not returned; LE01, LE05 |

## V08 — التعلم الشخصي

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `listLearningCatalog` — `GET /api/v2/learning/catalog` | path/query فقط → ContentVersion[] | eligible published public content; no institutional-membership requirement; LE01, SEC01 |
| `enrollPersonally` — `POST /api/v2/me/learning-enrollments` | pathVersionId?, contentVersionId? → PersonalEnrollment | authenticated owner; exactly one eligible target; no body accountId; LE01, SEC01 |
| `recordProgress` — `POST /api/v2/me/progress-events` | contextId, contentVersionId, eventId, enrollmentId, action, position → ProgressEvent | authenticated owner in context; verified activity evidence for ACTIVITY_COMPLETED; LE03, LE04, LE06 |
| `getLearningProgress` — `GET /api/v2/me/learning-progress` | path/query فقط → LearningProgress[] | authenticated owner; context-bound cursor; LE01, LE08 |
| `createLearningPath` — `POST /api/v2/learning/paths` | title, requiredContentVersionIds, optionalContentVersionIds, completionRuleVersionId → LearningPathVersion | content editor owns scoped versions and acyclic path; LE02, LE06 |
| `restartPersonalEnrollment` — `POST /api/v2/me/learning-enrollments/{enrollmentId}/restart` | expectedVersion, reason → PersonalEnrollment | self; archive old active run and increment new run under lock; no overwrite of evidence/credential history; LE03, LE07, RU04 |

## V09 — التدريس والواجبات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createAssignment` — `POST /api/v2/organizations/{organizationId}/assignments` | offeringId, title, instructions, dueAt, maxScore, rubricVersionId → Assignment | assigned teacher/admin; time/score valid; safe attachments; AS08, SEC02 |
| `submitAssignment` — `POST /api/v2/organizations/{organizationId}/assignments/{assignmentId}/submissions` | text, assetIds, expectedVersion? → SubmissionRevision | enrolled student self; verified assets and late/resubmit policy; AS08, AS06 |
| `gradeAssignmentSubmission` — `POST /api/v2/organizations/{organizationId}/submissions/{submissionId}/grade` | expectedVersion, score, feedback, ruleVersionId → AssessmentResult | assigned teacher/admin; creates normalized result for STUDENT_RECORD, with history; not automatic publication; AS06, AS08, AC01 |

## V10 — التقييم والدرجات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `publishAssessment` — `POST /api/v2/assessments/{assessmentRevisionId}/publish` | expectedVersion, reviewReferenceId → AssessmentRevision | context educator/publisher; immutable revision and scoring validated; AS03, AS04 |
| `startAttempt` — `POST /api/v2/assessments/{assessmentRevisionId}/attempts` | contextId → Attempt | eligible learner; lock attempt quota/deadline; existing revision engine; AS01, AS03 |
| `saveAttemptAnswers` — `PUT /api/v2/attempts/{attemptId}/answers` | expectedVersion, answers → Attempt | attempt owner before server deadline; question keys never returned; AS02, AS04 |
| `submitAttempt` — `POST /api/v2/attempts/{attemptId}/submit` | expectedVersion → AssessmentResult | attempt owner; single terminal snapshot and result under lock; AS01, AS02 |
| `publishGrade` — `POST /api/v2/organizations/{organizationId}/grades/{gradeEntryId}/publish` | expectedVersion, policyVersionId → GradeEntry | grade publisher in offering; missing/weights/period validated; AS05, AS06 |
| `correctGrade` — `POST /api/v2/organizations/{organizationId}/grades/{gradeEntryId}/correct` | expectedVersion, score, reason, approvalReferenceId → GradeEntry | grade correction authority; preserve original/history, locked period policy; AS06, SEC02 |
| `getAttempt` — `GET /api/v2/attempts/{attemptId}` | path/query فقط → AttemptView | attempt owner; recheck current context; no answer key; AS02, AS04 |
| `reviewAttempt` — `POST /api/v2/attempts/{attemptId}/review` | expectedVersion, score, feedback, ruleVersionId → AssessmentResult | assigned reviewer; score bounds and immutable adjustment after finalization; AS04, AS06 |
| `createAssessmentDraft` — `POST /api/v2/assessments` | contextId, title, purpose, questionVersionIds, maxAttempts, durationSeconds, feedbackPolicy → AssessmentRevision | authorized context author; owned question sources; no student self creation of formal exam; AS03, AS04 |
| `createQuestionDraft` — `POST /api/v2/assessment-question-versions` | contextId, prompt, kind, choiceLabels, maxScore, rubricVersionId → QuestionVersion | question author; separate private scoring key command; learner DTO has none; AS03, AS04 |
| `recordManualAssessmentResult` — `POST /api/v2/organizations/{organizationId}/manual-assessment-results` | learner, contextId, assessmentRevisionId, sourceEvidenceId, score, maxScore, ruleVersionId, reason → AssessmentResult | assigned educator; accountless STUDENT_RECORD allowed with explicit evidence, never fake online attempt; AC01, AS06 |
| `createGradeDraft` — `POST /api/v2/organizations/{organizationId}/grade-entries` | studentRecordId, offeringId, resultId, policyVersionId → GradeEntry | grade editor; result learner maps to student record, source unique, no grade copying across tenants; AS05, AS06, AC01 |
| `setQuestionScoringKey` — `PUT /api/v2/assessment-question-versions/{questionVersionId}/scoring-key` | expectedVersion, correctChoiceIds, referenceAnswer?, rubricCriteria, scoringPolicyVersionId → QuestionVersion | question author/reviewer in draft context; validate choice IDs/rubric total; never learner role; AS03, AS04 |
| `getQuestionScoringKey` — `GET /api/v2/assessment-question-versions/{questionVersionId}/scoring-key` | path/query فقط → PrivateScoringKey | author/reviewer only; separate private DTO, not learner questions route; AS04 |

## V11 — الذكاء الاصطناعي

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `startAIExecution` — `POST /api/v2/ai/executions` | contextId, conversationId?, actionKey, clientRequestId, prompt, resourceReferences → AIExecution | actor/action/age/resource policy; shared budget reservation before provider; AI01, AI02, AI03 |
| `getAIExecution` — `GET /api/v2/ai/executions/{executionId}` | path/query فقط → AIExecution | execution owner plus current context authority; no unsafe fallback; AI04, AI05 |

## V12 — الشهادات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `issueCredential` — `POST /api/v2/credentials` | templateVersionId, evidenceSnapshotId, recipient, issuanceScopeId → Credential | issuer authority and verified eligibility evidence; server-only duplicate grant guard; LE07, LE06 |
| `verifyCredential` — `GET /api/v2/credentials/verify/{verificationToken}` | path/query فقط → CredentialVerification | public opaque token; minimal masked fields, rate limited; LE07, SEC07 |
| `revokeCredential` — `POST /api/v2/credentials/{credentialId}/revoke` | reason, expectedVersion → Credential | issuer revocation authority and immutable audit; LE07 |
| `getCredential` — `GET /api/v2/credentials/{credentialId}` | path/query فقط → Credential | recipient account or verified link to student record, issuer admin; public uses minimal token view; LE07, AC01 |

## V13 — المجتمع والتفاعل

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `publishCommunityPost` — `POST /api/v2/community/posts` | contentVersionId, audience, groupId? → CommunityPost | eligible actor; rights and moderation; creates pending review not immediate public; SG01, SG03 |
| `setSocialRelation` — `PUT /api/v2/me/social-relations/{targetAccountId}` | relation, state, expectedVersion? → SocialRelation | self eligible; block enforced across surfaces; no self follow; SG02, SEC07 |
| `reportCommunityTarget` — `POST /api/v2/community/reports` | targetType, targetId, reasonCode, evidenceAssetId? → ModerationCase | eligible reporter; own evidence/visible target; reporter identity hidden; SG02, SG03 |
| `moderateCase` — `POST /api/v2/moderation/cases/{moderationCaseId}/decisions` | expectedVersion, actionKey, reasonCode, evidenceAssetIds → ModerationCase | scoped moderator; evidence access and audit; no academic data authority; SG01, SG02, SG03 |
| `appealModeration` — `POST /api/v2/moderation/cases/{moderationCaseId}/appeals` | expectedVersion, reason, evidenceAssetIds → ModerationCase | affected actor within policy window; independent reviewer; SG02 |
| `getCommunityFeed` — `GET /api/v2/community/feed` | path/query فقط → CommunityPost[] | eligible viewer; rights/age/block/moderation filters precede ranking; SG01, SG02, SG03 |
| `updatePublicProfile` — `PATCH /api/v2/me/public-profile` | displayName, bio, interests, visibility, expectedVersion → PublicProfile | self with age/consent policy; no academic/private fields copied; SG01, SEC07 |
| `commentOnPost` — `POST /api/v2/community/posts/{postId}/comments` | text, parentCommentId? → CommunityComment | eligible actor and target visibility/block checked; moderation before publish; comment subresource schema specified in lifecycle supplement; SG01, SG02, SG03 |
| `listCommunityComments` — `GET /api/v2/community/posts/{postId}/comments` | path/query فقط → CommunityComment[] | viewer authorized for post; filter comment moderation/age/block independently; SG01, SG02 |
| `getCommunityPost` — `GET /api/v2/community/posts/{postId}` | path/query فقط → CommunityPost | viewer eligible and authorized after block/moderation/current rights; SG01, SG02 |

## V14 — الألعاب التعليمية

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `startGameSession` — `POST /api/v2/games/{gameVersionId}/sessions` | contextId → GameSession | eligible actor with access to game/content; server rules and deadline; SG04, SG07 |
| `finishGameSession` — `POST /api/v2/game-sessions/{gameSessionId}/finish` | expectedVersion, actions → GameSession | session owner; verify action sequence/score server-side; once-only evidence; SG04, SG06 |
| `createGameDefinition` — `POST /api/v2/games/versions` | title, outcomeIds, ruleVersionId, durationSeconds → GameDefinitionVersion | approved game author; reviewed server executable rule version, not client script; SG04, SG05 |

## V15 — المسابقات والتحديات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `registerCompetition` — `POST /api/v2/competitions/{competitionId}/registrations` | teamId? → CompetitionRegistration | current eligibility and registration window/capacity; no school mandatory for public; SG05, SEC07 |
| `finalizeCompetition` — `POST /api/v2/competitions/{competitionId}/finalize` | expectedVersion, integrityReviewId, disputeResolutionId → RankingSnapshot | organizer with independent integrity approval; fixed rule and dispute window; SG05, SG06 |
| `createCompetition` — `POST /api/v2/competitions` | title, contextId, ruleVersionId, startsAt, endsAt, eligibilityPolicyId, prizeBudgetId? → Competition | approved organizer; fixed rules registry and verified funding for cash promise; SG05, FI04 |
| `openCompetitionRegistration` — `POST /api/v2/competitions/{competitionId}/open-registration` | expectedVersion, reviewReferenceId → Competition | Approved organizer; atomically dedicate budget exclusively and reserve worst-case exposure before public cash promise; deny competing allocation; reviewed immutable rules and eligibility; SG05, FI04, RU03, XD07 |
| `startCompetition` — `POST /api/v2/competitions/{competitionId}/start` | expectedVersion → Competition | organizer or scheduled service; server window/ready rules; no late rule edits; SG05, SG06 |
| `disputeCompetition` — `POST /api/v2/competitions/{competitionId}/disputes` | targetResultId, reason, evidenceAssetIds → ModerationCase | affected participant or authorized representative; within dispute window; SG06 |

## V16 — النقاط والمكافآت

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `recordXPReward` — `POST /internal/v1/rewards/events` | sourceType, sourceId, ruleVersionId, recipientAccountId → RewardEvent | trusted server domain producer only; amount derived from evidence/rule not payload; SG04, SG07 |
| `listMyRewards` — `GET /api/v2/me/rewards` | path/query فقط → RewardEvent[] | owner; XP not cash balance; SG07, SEC01 |

## V17 — الجوائز والدخل

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `fundPrizeBudget` — `POST /api/v2/prize-budgets` | currency, amountMinor, fundingReference → PrizeBudget | approved finance operator; verify paid funding proof; no user declared funded state; FI04, FI02 |
| `approvePrizeAward` — `POST /api/v2/prize-awards/{awardId}/approve` | expectedVersion, eligibilitySnapshotId, approvalReferenceId → PrizeAward | independent finance approver; funding lock/ranking final/eligible recipient; FI04, FI06 |
| `requestPrizePayout` — `POST /api/v2/prize-awards/{awardId}/payouts` | expectedVersion, payoutDestinationReference → Payout | eligible recipient/authorized finance; gated market/provider; no blind retry on UNKNOWN; FI05, FI06 |
| `computePrizeAwards` — `POST /internal/v1/competitions/{competitionId}/prize-awards` | rankingSnapshotId, prizeBudgetId → PrizeAward[] | trusted awards service; deterministic fixed rule and budget reservation; no arbitrary amount; FI04, FI02 |
| `getPayoutStatus` — `GET /api/v2/payouts/{payoutId}` | path/query فقط → Payout | recipient owner or authorized finance; reconciliation state not assumed failure; FI05, FI06 |
| `finalizeCreatorStatement` — `POST /api/v2/creator-statements/{statementId}/finalize` | expectedVersion, reconciliationReferenceId → CreatorStatement | authorized finance; source revenues/license/refunds; independent approval policy; FI07, FI06 |
| `requestObligationPayout` — `POST /api/v2/financial-obligations/{obligationId}/payouts` | expectedVersion, payoutDestinationReference → Payout | approved recipient or finance; PRIZE or CREATOR source; same reservation/settlement lock and market eligibility; FI05, FI06, FI07 |

## V18 — الأسرة والعمر

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `grantConsent` — `POST /api/v2/consents` | subjectAccountId, policyVersion, purpose, expiresAt? → Consent | verified subject/guardian authority for purpose; age policy applies; SEC07, SG03 |
| `revokeConsent` — `POST /api/v2/consents/{consentId}/revoke` | expectedVersion, reason → Consent | authorized subject/grantor; revoke downstream capabilities and retain lawful history; SEC07, SEC03 |
| `linkGuardian` — `POST /api/v2/organizations/{organizationId}/guardian-links` | studentRecordId, guardianAccountId, relationship, allowedDomains, verificationReferenceId → GuardianLink | admin or verified claim process; no arbitrary self linkage; SEC07, AS07 |
| `revokeGuardianLink` — `POST /api/v2/organizations/{organizationId}/guardian-links/{guardianLinkId}/revoke` | expectedVersion, reason → GuardianLink | guardian link authority; scope checked; next read revoked; SEC03, AS07 |

## V19 — مسارات تمكين التعلم

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createLearningGoal` — `POST /api/v2/me/learning-goals` | title, outcomeIds, targetDate? → LearningGoal | self; learning paths can support literacy/skills without segregated identities; LE06, UX01 |

## V20 — البحث والتوصيات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `searchContent` — `GET /api/v2/discovery/content` | path/query فقط → ContentVersion[] | visibility/rights/age/language first; private index projections never authorize read; LE05, SG01 |
| `requestRecommendations` — `POST /api/v2/me/recommendations` | goalId?, locale? → ContentVersion[] | self optional personalization; authorized candidates only; LE08, AI05 |

## V21 — الخدمات المؤسسية الموسعة

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `requestLeave` — `POST /api/v2/organizations/{organizationId}/staff/leave` | fromDate, toDate, leaveType → StaffLeave | self staff; balance review before approval; sensitive HR scope; AC07, SEC06 |
| `checkoutLibraryCopy` — `POST /api/v2/organizations/{organizationId}/library-loans` | copyId, borrowerRecordId, dueDate → LibraryLoan | librarian or eligible self policy; lock available copy; AC07, SEC02 |
| `createTransportTrip` — `POST /api/v2/organizations/{organizationId}/transport-trips` | routeId, vehicleId, startsAt, passengerRecordIds → TransportTrip | transport manager; capacity derived from vehicle; scoped child records; AC07, SEC06 |
| `reserveResource` — `POST /api/v2/organizations/{organizationId}/bookings` | resourceId, startsAt, endsAt, purpose → ResourceBooking | authorized staff; overlap/maintenance rejection; AC07, AC06 |
| `createStudentCharge` — `POST /api/v2/organizations/{organizationId}/student-charges` | studentRecordId, description, currency, amountMinor, dueDate → StudentCharge | institution finance; distinct from platform revenue; FI02, FI06 |
| `approveStaffLeave` — `POST /api/v2/organizations/{organizationId}/staff/leave/{leaveId}/approve` | expectedVersion, approvalReferenceId → StaffLeave | HR approver; balance lock and maker/checker policy; AC07, SEC06 |
| `returnLibraryCopy` — `POST /api/v2/organizations/{organizationId}/library-loans/{loanId}/return` | expectedVersion → LibraryLoan | librarian; return once, reserve queue policy; no second fine; AC07 |

## V22 — التحليلات

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `requestAnalyticsExport` — `POST /api/v2/analytics/exports` | contextId, metricDefinitionVersionId, fromDate, toDate → AnalyticsExport | scoped analytics/export permission; reauthorize in worker and download; AC08, OP02 |
| `getExportStatus` — `GET /api/v2/analytics/exports/{exportId}` | path/query فقط → AnalyticsExport | original requester with current scoped permission; signed download separate grant; AC08, OP02 |

## V23 — التكامل والاستيراد والتصدير

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createIntegrationJob` — `POST /api/v2/organizations/{organizationId}/integration-jobs` | direction, formatVersion, assetId, dryRun → IntegrationJob | import/export scoped permission; field allowlist; safe CSV export; SEC02, OP02 |
| `confirmIntegrationJob` — `POST /api/v2/organizations/{organizationId}/integration-jobs/{jobId}/confirm` | expectedVersion, dryRunReportHash → IntegrationJob | authorized importer; same file/mapping version and no stale dry-run; SEC02, OP02 |

## V24 — التشغيل والتجارة والدعم

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createSubscription` — `POST /api/v2/subscriptions` | planVersionId, contextId → Subscription | authorized payer in scope; market/provider and entitlement policy; FI01, FI03 |
| `createPaymentIntent` — `POST /api/v2/payments/intents` | invoiceId → PaymentIntent | invoice payer authority; amount/currency derived server-side; FI01, FI02 |
| `receivePaymentEvent` — `POST /api/v2/payment-providers/{providerKey}/events` | raw provider payload → PaymentIntent | Provider-specific verified raw wire contract; normalize internally only after signature/account/time verification; FI01, FI05 |
| `postJournal` — `POST /internal/v1/finance/journals` | sourceType, sourceId, currency, entries → JournalTransaction | trusted finance service; balanced entries and source proof; never general user; FI02, FI06 |
| `createSupportCase` — `POST /api/v2/support/cases` | organizationId?, title, description → SupportCase | authenticated owner; organizationId association requires authorized scope; SEC06, UX05 |
| `getNotifications` — `GET /api/v2/me/notifications` | path/query فقط → Notification[] | recipient owner/current context; no delivery claim from enqueue; SEC03, OP02 |
| `allocatePayment` — `POST /api/v2/finance/payment-allocations` | paymentIntentId, invoiceId, amountMinor → PaymentAllocation | finance authority in issuer scope; same currency and no over-allocation; FI02, FI06 |
| `cancelSubscription` — `POST /api/v2/subscriptions/{subscriptionId}/cancel` | expectedVersion, reason → Subscription | authorized payer; end-period and preserved academic data policy; FI03 |
| `getSupportCase` — `GET /api/v2/support/cases/{caseId}` | path/query فقط → SupportCase | requester or assigned scoped operator; exceptional access expires; SEC06, UX05 |
| `markNotificationRead` — `POST /api/v2/me/notifications/{notificationId}/read` | expectedVersion → Notification | recipient owner in current context; read not delivered state; SEC03, UX03 |
| `createSupportElevation` — `POST /api/v2/support/elevations` | caseId, organizationId, resourceScopeIds, reason, expiresAt → SupportElevation | dedicated platform support approver not target operator; scoped <=30min; audited; SEC06 |

## V25 — الوصول والاتصال وOffline

| العملية والمسار | المدخلات والمخرج | التفويض والقبول |
| --- | --- | --- | --- |
| `createDownloadGrant` — `POST /api/v2/me/download-grants` | deviceId, contentVersionId → DownloadGrant | owner with valid downloadable right/age/market; short grant policy; LE05, LE08 |
| `syncProgressEvent` — `POST /api/v2/me/sync/progress-events` | deviceId, contextId, contentVersionId, eventId, enrollmentId, action, position → ProgressEvent | owner with current access; offline time does not authorize official grades/prizes; LE03, LE08 |
