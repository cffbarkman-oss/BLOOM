# Staffing capacity and cost planning

All formulas are planning tools. Numerical examples below are explicitly invented sensitivity inputs, not measured Bark demand, recommended hires, employment rules, quoted prices or approved budgets. No hiring, compensation rate or supplier contact is authorized.

## Measure workload and readiness separately

Collect later-authorized aggregate evidence by interval and service: arrivals, handling time, reopens, escalations, concurrent incidents, response/queue age, unresolved provider waits, languages, abuse severity and coverage absence. Avoid unnecessary personal data. Separate automated resolution claims from independently verified correct resolutions.

A weekly average cannot establish a 15-minute P0 response, one-hour migration review or simultaneous-incident capacity. Model peaks and unavailability, then validate actual alert/access/response performance. Growing user count alone does not determine staff count.

## Queue workload model

For each queue:

Demand hours = cases × average handling minutes / 60 + measured follow-up, escalation and review hours.

Scheduled hours = demand hours / chosen utilization / (1 − chosen unavailable-time fraction).

Equivalent staff capacity = scheduled hours / available scheduled hours per person.

Do not count the same work or unavailable time twice. Match handling-time definitions and avoid placing review overhead both in the per-case time and an added category. “Utilization” leaves capacity for variability; unavailable time covers separately defined leave/training/breaks. Inputs must be validated, not adopted because an example uses them.

Illustration: 100 cases/week × 20 minutes = 33.33 handling hours. If an example uses 70% utilization, 25% unavailable time and 40 scheduled hours per person, equivalent capacity is 33.33 / 0.70 / 0.75 / 40 = 1.59. This is only routine queue workload capacity. It does not prove any coverage window, human independence, incident readiness or response target, and rounding it to two people is not a staffing recommendation.

## Coverage model

For a genuinely continuously staffed single seat, there are 168 coverage hours in a seven-day week. With the same purely illustrative 40-hour week and 25% unavailable time, capacity required is 168 / (40 × 0.75) = 5.6 staff equivalents for that one seat before additional handoff overlap, simultaneous coverage, skill restrictions or independent roles.

This is NOT a recommendation to hire six people for Bark. The existing requirement is qualified 24/7 P0 response availability, which may be supported by contracted/on-call arrangements rather than a dedicated continuously staffed desk. On-call arrangements require actual response commitments, access, wake-up/absence coverage, concurrency capacity and incident callout funding. They cannot be treated as a free continuously productive seat or established by dividing 168 by nominal hours.

Primary and secondary availability are distinct. Do not double-book one person as their own backup, count an unavailable shared vendor resource twice or count a routine desk at full utilization while also assuming unlimited emergency availability.

## Capacity options to compare later

| Scenario | Planning purpose | Inputs that determine roster |
| --- | --- | --- |
| Internal nonfinancial preparation | Runbooks/content/evidence review within existing authorized work | No claim of production support; named availability when later rehearsals are authorized |
| First live release with modest ordinary demand | Internal accountable lead plus contracted primary/secondary incident coverage; scheduled support/moderation; independent review capacity | Qualified 24/7 response, US-active windows, languages, actual arrivals and concurrent-event scenarios |
| Burst or sustained growth | Additional staffed overlap, specialists and/or more internal capacity | Queue age, missed targets, high severity/reopens, review backlog and repeated coverage conflicts |

These are workload scenarios, not changes to release scope or a rollout schedule. Preserve all first-release obligations regardless of which staffing arrangement delivers them. Compare at least normal load, a launch-driven burst, a provider outage, a simultaneous security/abuse incident and an absent primary responder. Use measured or clearly labeled assumed inputs.

## Cost input register

Use [cost-inputs.csv](cost-inputs.csv); it contains headers only. Each eventual entry needs a source/date, currency, billing unit, quantity, tax/overhead assumptions supplied by the responsible team, minimum commitment, one-time/recurring classification, approval state and exit/coverage conditions.

Include:

- Employee fully loaded compensation or contracted service rates, without treating them as interchangeable.
- On-call availability/retainer, included incident hours, additional callouts and concurrent-incident limits.
- Night/weekend/holiday coverage where applicable, substitutes and backup provision.
- Support/moderation workload, independent appeals, finance reconciliation and security/recovery specialist access.
- Training, exercise time, handoffs, supervision, quality sampling and rework.
- Required language coverage and translation review.
- Necessary approved ticketing/paging/telemetry/access tools and data-processing obligations.
- Recruitment/onboarding and contract termination/transition costs if hiring is later approved.

No monetary rate or total is defensible from role descriptions alone. Obtain matched, scoped quotes only after outreach is authorized. Do not manufacture a “cheap” staffing total by omitting reserve coverage or assigning all independent duties to the founder.

Compensation reserves, user funds, liquidity principal and earned rewards are not staffing budgets. Keep those categories separate. No policy authorizes paying support or incident costs from protected/owed funds.

## Supplier evaluation questions for later authorized outreach

Can the supplier provide qualified primary and secondary coverage for Bark's exact targets, demonstrate actual availability and handle two relevant incidents concurrently? What is included versus paid extra? Which named roles have technical access, how is competence verified, and what happens during staff/vendor outages? Can appeals remain independent? What language, time-zone and privacy boundaries apply? How are cases, records and access handed back on exit?

No vendor has been contacted or selected. A general service-level advertisement or outsourced call center does not establish financial incident competence.

## Signals for reassessment

Use existing targets and evidence: repeated late acknowledgment/update, a migration case missing one-hour review, rising age of open cases, review conflicts, unstaffed intervals, recurrent errors, inadequate languages or unresolved severe-abuse reports. Reassess the roster/workload model and propose the concrete capacity change.

Do not create new arbitrary thresholds, permanently reduce support quality, silently extend deadlines or automatically authorize expenditure. An immediate coverage gap follows the existing escalation/containment policy; a larger staffing commitment comes back with evidence, costs and required approval.

## Current commitments still open

Named people/provider; available start date; exact calendars and time zones; validated workload/concurrency model; contractual response/absence coverage; rates and total budget; role-level permissions; independent review/payment assignments; demonstrated readiness. These are concrete appointment and qualification commitments, not a reason to revisit approved product policy.
