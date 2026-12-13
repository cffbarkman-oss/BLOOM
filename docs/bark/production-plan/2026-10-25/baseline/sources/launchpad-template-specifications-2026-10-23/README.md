# Bloom launchpad candidate template specifications

23 October 2026. Version 1. The owner approved the provider shortlist for qualification and requested exact template specifications. This package defines the required behavior and candidate field mappings. It is ready for technical feasibility review; **it is not an executable launch configuration or authorization to implement, deploy or spend**.

The approved direction is one economic token supply, eight-network coverage, fast automated standard creation, both curve-to-pool and direct-funded-pool routes, protected core liquidity with constrained same-chain migration, and broad administration within existing user rights. Provider-aware presets preserve net outcomes while final fees and numerical allocations remain provisional.

## Read the specifications

- [Common product and accounting contract](01_COMMON_SPECIFICATION.md): settings, authority boundaries, lifecycle, funds, fee ledgers and cross-chain requirements.
- [Exact candidate mappings](02_PROVIDER_TEMPLATES.md): nine candidate families, including alternatives, required provider fields and concrete compatibility blockers.
- [Qualification cases and evidence](03_QUALIFICATION_PLAN.md): pass/fail criteria, required coverage and the next bounded review.
- [Template and network registry](TEMPLATE_REGISTRY.json): 16 required lead network/path instances, three alternative instances and unverified deployment fields explicitly left null.
- [Documentation validation](VALIDATION.json): structure, coverage, links, consistency and preservation checks. These are documentation checks, not provider integration results.

## What is specified and what is still open

The requirements specify where fees may come from, which funds may be claimed, what constitutes graduation, which operations administrators may perform, what users authorize and how failures must be represented. Candidate numerical inputs use the existing one-billion supply, 25,000 net quote and 200m net pool token illustration without turning it into a live promise.

Exact provider configuration addresses, deployed code hashes, quote assets, token decimals, vesting caps/schedules, migration limits, fee ceilings and recovery timings require evidence or owner selection. Each is recorded as unresolved rather than assigned a plausible value. A launch configuration cannot be promoted while required fields remain unresolved. Native-quote launches require their own approved fixed-unit values; they do not inherit a moving dollar threshold.

## Recommended next work

Perform a bounded, read-only technical feasibility review of the specified candidates: close the Solana fixed-supply/final-fill and protected-migration questions, compare the smallest Robinhood launch/escrow design, and identify the exact HyperSwap deployment. Review all other network bindings as required coverage. Return a concrete fit/conflict report before choosing vendors, changing protections or requesting implementation authorization.

The [previous comparison](../LAUNCHPAD-PROVIDER-TEMPLATE-COMPARISON.md), [approved controls](../LAUNCHPAD-ARCHITECTURE-AND-CONTROLS-REVIEW.md) and [fee calculations](../FEE-INCLUSIVE-LAUNCH-SETTINGS-VALIDATION.md) remain the supporting record. The local copies are on the same computer; remote commits have not been verified. AstraSol and CONTROL remain separate and untouched.
