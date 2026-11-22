# Rtiqa — Intellectual Property, Source Ownership & Build Strategy

**Project:** Rtiqa — رتقاء  
**Repository:** `rtiqa/rtiqa-website`  
**Document Status:** Ownership and architecture policy  
**Document Version:** 2.0.0  
**Classification:** Internal Engineering and Intellectual Property Record

---

## 1. Purpose

This document defines the intellectual property, source-code ownership, dependency, licensing, and engineering strategy for Rtiqa.

Rtiqa is intended to be a proprietary commercial product owned and controlled by its legal owner.

The project must not be treated as a fork, rebrand, white-label product, or direct derivative of an open-source education platform unless a specific source, license, and dependency relationship are documented and approved.

This document replaces previous exploratory Build-vs-Adopt recommendations.

---

## 2. Ownership Policy

The Rtiqa product is divided into the following categories:

### 2.1 Rtiqa-Owned Original Code

This includes code specifically created for Rtiqa, including:

- Product-specific business logic
- Rtiqa user experience and workflows
- Rtiqa dashboards
- Rtiqa education domain logic
- Rtiqa organization and tenant model
- Rtiqa authorization rules
- Rtiqa AI orchestration logic
- Rtiqa prompt policies
- Rtiqa data models
- Rtiqa API contracts
- Rtiqa synchronization logic
- Rtiqa reporting logic
- Rtiqa product configuration
- Rtiqa documentation
- Rtiqa tests
- Rtiqa deployment configuration
- Rtiqa brand assets
- Rtiqa product specifications

These components must be written specifically for Rtiqa or legally assigned to Rtiqa through valid agreements.

---

## 3. Third-Party Dependencies

Rtiqa may use third-party libraries and infrastructure components.

Using a third-party dependency does not transfer ownership of the complete Rtiqa product to that dependency's authors.

However, every dependency must be recorded with:

- Package name
- Version
- License
- Repository or official source
- Direct or transitive status
- Production or development status
- License obligations
- Whether the dependency is bundled into the product
- Whether the dependency imposes copyleft obligations
- Whether commercial distribution is permitted
- Whether attribution or notices are required

No dependency may be copied into the Rtiqa source tree without a documented license review.

---

## 4. Approved Dependency Principle

The following principle applies:

> Build Rtiqa's proprietary product logic. Adopt external libraries only where they provide general-purpose technical functionality and their licenses are compatible with proprietary commercial software.

Examples of generally acceptable categories include:

- React
- TypeScript
- Express
- PostgreSQL client libraries
- Vite
- Build tools
- UI icon libraries
- General-purpose validation libraries
- General-purpose cryptography libraries
- Cloud SDKs
- Database drivers

The presence of a library in the dependency manifest does not, by itself, indicate that Rtiqa copied its source code.

---

## 5. Open-Source Project Adoption Policy

Rtiqa must not directly adopt or copy the following as its product foundation without written approval:

- Frappe Framework
- ERPNext
- Frappe LMS
- Moodle
- Canvas LMS
- Other complete education platforms
- Other complete ERP systems
- Other complete SaaS products
- Other branded commercial templates
- Unverified GitHub repositories
- Code generated from unknown templates
- Code copied from tutorials without source verification

Previous research into these projects was exploratory only.

Exploratory research does not establish that any of these projects are part of the Rtiqa product.

---

## 6. Reference Architecture Versus Copied Code

Rtiqa engineers may study external projects for:

- Domain terminology
- Database modeling concepts
- Security patterns
- API design
- User experience patterns
- Deployment practices
- Testing strategies
- Performance techniques
- Educational workflows

Studying an external project does not authorize copying its implementation.

The following distinction must be maintained:

| Activity | Classification |
|---|---|
| Studying an external architecture | Reference only |
| Reimplementing a general concept independently | Usually acceptable |
| Copying source code | Third-party code |
| Copying database schema substantially | Requires review |
| Copying UI structure and implementation | Requires review |
| Copying proprietary assets | Not permitted without rights |
| Reusing GPL/AGPL code | Requires license review |
| Using an external package through its package manager | Dependency |
| Forking an external repository | Derivative project |
| Rebranding an external product | Not considered original Rtiqa code |

---

## 7. Source-Code Provenance

Every major Rtiqa component must have a source classification.

Allowed classifications:

- `ORIGINAL`
- `AI_ASSISTED_ORIGINAL`
- `THIRD_PARTY_DEPENDENCY`
- `THIRD_PARTY_DERIVATIVE`
- `GENERATED_ASSET`
- `EXTERNAL_REFERENCE`
- `UNKNOWN`
- `REQUIRES_REVIEW`

Each source file or module should be traceable to:

- Author
- Date created
- Related task
- Related commit
- Source classification
- Review status
- License status, if applicable

Unknown source code must not be considered cleared for commercial ownership.

---

## 8. AI-Assisted Development Policy

AI tools may be used as engineering assistants.

AI-assisted code must be:

- Reviewed by a human engineer
- Tested
- Checked for accidental copying
- Checked for security defects
- Checked for dependency and license issues
- Assigned a source classification
- Committed with a meaningful message
- Associated with the relevant task or specification

AI-generated code must not be accepted solely because it compiles.

The engineering team must not request or accept code that intentionally reproduces a named proprietary project or copyrighted implementation.

AI assistance does not automatically transfer all legal rights to Rtiqa. Ownership must also be supported by the applicable employment or contractor agreement.

---

## 9. Contractor and Developer Agreements

Before an external developer contributes production code, Rtiqa must obtain a written agreement covering:

- Assignment of intellectual property rights
- Confidentiality
- Non-disclosure obligations
- Ownership of source code
- Ownership of documentation
- Ownership of tests
- Ownership of deployment configuration
- Disclosure of third-party code
- Disclosure of AI-assisted work
- Prohibition on unauthorized reuse
- Security responsibilities
- Delivery of complete source code
- Delivery of credentials and deployment instructions
- Warranty that the contribution does not knowingly infringe third-party rights

No developer should be allowed to contribute to the production repository without a documented agreement.

---

## 10. Repository Separation

The following repositories must be treated separately:

### Production Product Repository

`rtiqa/rtiqa-website`

This repository is the current primary web product repository under audit.

### Other Repositories

- `rtiqa/rtiqa`
- `rtiqa/rtiqa-ai`

These repositories must not be assumed to be part of the production product until their contents, ownership, history, and licensing are separately reviewed.

### Experimental Code

Experimental code must be placed in:

- A separate branch
- A separate repository
- Or a clearly marked experimental directory

Experimental code must not be silently treated as production-ready code.

---

## 11. Prohibited Practices

The following practices are prohibited without explicit review:

- Copying code from an external project
- Removing copyright notices
- Removing license files
- Reusing proprietary templates without permission
- Copying branded assets
- Copying external documentation verbatim
- Combining incompatible licenses
- Adding unknown source code to production
- Committing secrets
- Using a developer's previous employer code
- Using code belonging to a client or third party
- Reusing code whose ownership cannot be established
- Describing a derivative product as completely original
- Claiming that all code was manually written if AI tools were used

---

## 12. Required Registers

The project must maintain the following records.

### 12.1 Intellectual Property Source Register

Required fields:

- Component
- File or directory
- Source classification
- Author
- Creation date
- Related commit
- External source, if any
- License, if any
- Review status
- Required action

### 12.2 Dependency License Register

Required fields:

- Package
- Version
- License
- Direct or transitive
- Production or development
- Copyright notice required
- Attribution required
- Copyleft risk
- Commercial use status
- Review result

### 12.3 Rewrite Required List

Required fields:

- File or component
- Reason
- Source concern
- Risk level
- Replacement plan
- Owner
- Target milestone

### 12.4 AI-Assisted Code Register

Required fields:

- Component
- AI tool used
- Date
- Prompt or task reference
- Human reviewer
- Tests completed
- Similarity review completed
- Final classification

---

## 13. Current Engineering Direction

The preferred product direction is:

- Custom React frontend
- Custom TypeScript application logic
- Custom Node.js/Express API
- PostgreSQL as the authoritative data store
- Explicit multi-tenant authorization
- PostgreSQL Row-Level Security where applicable
- Custom Rtiqa domain model
- Custom AI orchestration layer
- External providers used through documented APIs
- Independent deployment and observability
- Automated testing and security checks

The product must not depend on a complete third-party education platform as its core runtime unless the legal and architectural consequences are explicitly approved.

---

## 14. Production Readiness Requirements

Before production release, Rtiqa must verify:

- All production data is persisted authoritatively
- No critical domain relies only on in-memory storage
- Tenant isolation is tested
- Authorization is tested per role and organization
- Database migrations are reproducible
- Backups and restoration are tested
- Secrets are managed outside the repository
- Dependencies are license-reviewed
- Source provenance is documented
- Developer agreements are completed
- CI runs successfully
- Tests pass
- Security audit is completed
- Observability is configured
- Disaster recovery is documented
- Global deployment limits are understood

---

## 15. Decision

Rtiqa is to be developed as a proprietary product.

The project may use open-source libraries as technical dependencies, provided that:

1. Their licenses are compatible with the intended use.
2. Required notices are preserved.
3. Their source code is not misrepresented as Rtiqa-owned code.
4. Their use is documented.
5. Their license obligations are satisfied.
6. They do not force an unwanted license on Rtiqa's proprietary application.

No final ownership claim may be issued until the repository history, source provenance, dependency licenses, and contributor agreements have been reviewed.

---

## 16. Audit Status

Current status:

`IN_PROGRESS`

This document is a policy and classification baseline. It is not a legal opinion and does not by itself prove complete ownership of every file in the repository.

The final ownership decision requires:

- Full repository inventory
- Git history review
- Dependency license review
- External-source comparison where necessary
- Contributor and contractor documentation
- Review of generated assets
- Review of copied or adapted code
- Confirmation of production repository boundaries

---

## 17. Final Ownership Statement

The intended ownership model is:

> Rtiqa owns its original product code, product-specific business logic, documentation, configurations, designs, and brand assets to the extent that those rights are created by or legally assigned to Rtiqa. Third-party dependencies remain subject to their respective licenses and notices.

This statement must not be expanded to claim ownership of third-party libraries, copied code, external assets, or unverified contributions.
