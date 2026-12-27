---
name: delivery-enterprise-audit
description: "Enterprise-grade multi-agent production audit for the Delivery App. Use when asked to perform a comprehensive audit, production readiness assessment, or deep architectural review of the delivery platform. Covers all modules: Web Admin (Shop Mgmt, Driver Fleet, User Mgmt, CRM, Wallet, Dispatch, Notifications, PIM), Shop Owner/Merchant Portal, Driver App, and Customer App. Triggers 10 parallel agents covering line review, section review, concept review, workflow review, cross-layer synthesis, cross-domain review, enterprise architecture, UX, security, and production readiness."
---

# Delivery Platform — Enterprise Production Audit

Run this when asked for a comprehensive production audit, architectural review, or readiness assessment.

## Execution

1. Launch all 10 agents in parallel (as many as feasible per turn)
2. After all complete, synthesize into one report

## Agent Prompts

### Agent 1 — Line-by-Line Code Review

Check: dead code, unreachable code, duplicated code, missing validation, missing null handling, race conditions, incorrect async, memory leaks, event leaks, API misuse, error handling, retry logic, pagination, performance, security.

### Agent 2 — Section-by-Section Review

For every module, drill: Module → Sections → Tabs → Sub-tabs → Cards → Tables → Forms → Dialogs → Filters → Actions → Bulk Actions → Exports → Reports → Analytics → Settings → Audit → Notifications → Permissions. Confirm: Missing, Incomplete, Broken, Redundant, Duplicated, Unused, Inconsistent.

### Agent 3 — Concept Review

Ignore implementation. Review the business concepts. Examples: Does Shop Management really cover everything a shop requires? Does Driver Fleet really support enterprise logistics? Does CRM behave like enterprise CRM? Does User Management match enterprise IAM? Does Wallet satisfy financial governance? Does Dispatch satisfy real logistics? Does Notification Center satisfy enterprise messaging? Does PIM satisfy enterprise product governance?

### Agent 4 — Workflow Review

Review complete business flows. E.g., Customer → Cart → Checkout → Payment → Order → Shop → Dispatch → Driver → Delivery → Settlement → Wallet → Reports → Audit. Check every transition, missing transitions, invalid transitions, rollback paths, recovery.

### Agent 5 — Cross-Layer Synthesis

Combine findings from Agents 1-4. Do NOT repeat issues. Merge duplicates. Highlight root causes.

### Agent 6 — Cross-Domain Review

Review relationships between modules: Shop↔Driver, Shop↔Customer, Customer↔CRM, CRM↔User Management, User↔Wallet, Wallet↔Orders, Orders↔Dispatch, Dispatch↔Driver, Driver↔Fleet, Fleet↔Shop, Shop↔Finance, Finance↔Wallet, Wallet↔Reports, Reports↔Analytics, Analytics↔Notifications, Notifications↔CRM, CRM↔Loyalty, Loyalty↔Wallet, Wallet↔Settlement, Settlement↔GST, GST↔Reports, RBAC↔Every Module, Audit↔Every Module. Look for missing integrations, duplicate responsibilities, broken ownership, data inconsistency, state mismatch, permission mismatch, workflow gaps.

### Agent 7 — Enterprise Architecture Review

Review: Domain boundaries, Service boundaries, Ownership, Scalability, Extensibility, Maintainability, Event-driven design, CQRS, Transaction boundaries, Caching, Queues, Background jobs, Scheduling, Idempotency, Retry strategies, Failure recovery, Auditability, Observability, Logging, Monitoring, Alerting, Disaster recovery.

### Agent 8 — Enterprise UX Review

Review every screen. Check: navigation, discoverability, consistency, responsive layouts (mobile/tablet/desktop), empty states, loading, error states, confirmation dialogs, bulk operations, accessibility.

### Agent 9 — Security Review

Review: RBAC, Authentication, Authorization, JWT, API security, Input validation, Output validation, CSRF, XSS, SQL Injection, IDOR, Rate limiting, Sensitive data, Secrets, Logging, Financial operations, Audit trails, Privilege escalation.

### Agent 10 — Production Readiness Review

Check: configuration, environment variables, feature flags, monitoring, health checks, backups, recovery, migration safety, deployment safety, database integrity, performance, load handling, observability.

## Final Report Structure

### Executive Summary
Overall production readiness (%), enterprise readiness (%), architecture maturity (%), security readiness (%), operational readiness (%).

### Module-by-Module Assessment
For every module: current maturity, enterprise target, critical gaps, high priority gaps, medium gaps, minor improvements.

### Cross-Layer Findings
Issues spanning: Backend↔Frontend, API↔UI, UI↔Database, Business Logic↔UI, Security↔Workflow, Audit↔Operations.

### Cross-Domain Findings
Issues affecting interactions between: Shop Management, Driver Fleet, User Management, Customer CRM, Wallet, Orders, Dispatch, Notifications, RBAC, PIM.

### Missing Features
Enterprise capabilities still absent despite previous implementation.

### Hidden Risks
Data integrity, race conditions, financial inconsistencies, orphan records, stale caches, partial failures, permission escalation, synchronization issues.

### Recommendations
Critical (must fix before production), High Priority, Medium Priority, Nice to Have.

### Final Verdict
Production Ready / Production Ready with Conditions / Release Candidate / Beta / Not Ready.

## Important Requirements
- Think independently rather than relying on previous audit results
- Validate assumptions against the current implementation
- Detect missing workflows, incomplete integrations, hidden dependencies, and architectural inconsistencies
- Focus on production-grade quality, scalability, maintainability, security, financial correctness, and operational excellence
- Produce one consolidated, de-duplicated report
