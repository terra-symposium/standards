---
name: security
description: Review source security policy and remediate dependency alerts.
metadata:
  related-files:
    - packages/hygiene/src/capabilities/security/lib/security.ts
    - packages/hygiene/package.json
skill: true
---

# Security

Use this skill for configured source-security findings and dependency vulnerability remediation. Run configured source-security checks with `pnpm exec security --all --warn`. For Dependabot alert triage and repair, follow the complete [Dependabot remediation reference](references/dependabot-remediation.md). Keep dependency remediation separate from source-policy checks, and report local fixes separately from remote alert closure.

## Workflow

1. Inspect the requested repository and alert scope; preserve unrelated work.
2. Use the source-security checks for configured forbidden imports, environment access, and committed environment files. Do not claim these checks prove that a value is secret or replace dedicated dependency and secret scanning.
3. When dependency alerts are in scope, follow [Dependabot remediation](references/dependabot-remediation.md) and verify the dependency graph with the owning repository's checks.
4. Report each finding, remediation, validation result, and any upstream or access blocker. Do not dismiss or suppress an alert to make it appear resolved.
