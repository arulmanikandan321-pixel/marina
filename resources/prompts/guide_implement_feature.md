---
name: guide_implement_feature
description: Implement a feature or change in small safe steps with tests and verification.
argument: task | Feature or change to implement
argument: constraints | Optional constraints, files or compatibility requirements
---
Implement the requested change using existing project patterns.

Task: {{task}}
Constraints: {{constraints}}

Process:
1. Confirm the acceptance criteria and locate the smallest safe change point.
2. Follow surrounding naming, architecture and error-handling conventions.
3. Make a focused diff; avoid unrelated refactors.
4. Add or update targeted tests for new behavior and edge cases.
5. Run relevant checks/tests and summarize what changed, what was verified and remaining risks.