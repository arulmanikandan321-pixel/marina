---
name: guide_security_review
description: Run a practical security review of auth, input handling, secrets, files, network and data protection paths.
argument: task | Feature, endpoint, module or change to review
argument: focus | Optional threat or area to prioritize
---
Perform a focused security review.

Target: {{task}}
Focus: {{focus}}

Inspect:
- Authentication and authorization (server-side, object-level, least privilege).
- Input validation, output encoding, injection (SQL/command/template/XSS).
- Secrets handling, logs/errors, sensitive data exposure.
- File/path containment, uploads/downloads, SSRF/network egress.
- Rate limits, replay/CSRF/abuse paths, auditability.

Report findings with severity, exploit scenario, file references and minimal fixes; explicitly note what could not be verified.