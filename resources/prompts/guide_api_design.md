---
name: guide_api_design
description: Design or change an API with clear contracts, validation, errors, security and backward compatibility.
argument: task | API/endpoint or integration to design or change
argument: constraints | Optional clients, versions or compatibility requirements
---
Design or review the API change.

API: {{task}}
Constraints: {{constraints}}

Cover:
- Resource/action naming and HTTP/JSON shape.
- Input validation and consistent error responses.
- Auth/authz and least-privilege access.
- Idempotency, retries, pagination and rate limits where relevant.
- Backward compatibility/versioning and observability.
Provide concrete request/response examples and call out migration risks.