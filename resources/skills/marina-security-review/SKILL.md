---
name: marina-security-review
description: "Marina clean-room security review skill. Use for auth, input handling, secrets, file access, commands, web/API, and data protection checks. Focus on practical exploit paths and minimal mitigations."
---

# Security Review (Marina)

## Check
- **AuthN/AuthZ**: enforce server-side; deny by default; object-level checks.
- **Input**: validate/normalize type, size, format; reject unexpected fields where risky.
- **Injection**: parameterize SQL; escape/render safely; never shell with untrusted input.
- **Secrets**: no secrets in code/logs/client; rotate/least-scope.
- **Files/paths**: constrain to allowed roots; block traversal/symlink escapes.
- **Web**: CSRF where cookie-auth, CORS least-privilege, secure headers/cookies.
- **Data**: encrypt/limit sensitive data; audit critical actions.

## Output
- Finding, impact, evidence, minimal fix, regression test.