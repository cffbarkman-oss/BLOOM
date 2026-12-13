// Generated from immutable source artifacts by tools/verify_sources.py --generate.
export const policy = {
    "mandates": {
        "status": "proposed_awaiting_owner_choice",
        "recommended_option": 2,
        "basis": "Unvalidated editable pilot hypotheses; unleveraged spot sizing only, not all-product permission package",
        "denominator": "Reliably valued current mandate net equity; projected post-action checks include costs. Loss triggers use flow-neutral unit value.",
        "templates": [
            {
                "template": "Build a Position",
                "max_entry_pct": 10,
                "max_trading_asset_pct": 80,
                "min_undeployed_reserve_pct": 20,
                "rolling_24h_loss_pause_pct": 5,
                "drawdown_pause_pct": 15
            },
            {
                "template": "Follow Trends",
                "max_entry_pct": 2,
                "max_trading_asset_pct": 10,
                "min_undeployed_reserve_pct": 20,
                "rolling_24h_loss_pause_pct": 5,
                "drawdown_pause_pct": 15
            },
            {
                "template": "Trade Pullbacks and Ranges",
                "max_entry_pct": 2,
                "max_trading_asset_pct": 10,
                "min_undeployed_reserve_pct": 25,
                "rolling_24h_loss_pause_pct": 5,
                "drawdown_pause_pct": 15
            },
            {
                "template": "Trade Events and Narratives",
                "max_entry_pct": 1,
                "max_trading_asset_pct": 5,
                "min_undeployed_reserve_pct": 30,
                "rolling_24h_loss_pause_pct": 5,
                "drawdown_pause_pct": 15
            },
            {
                "template": "Follow Selected Wallets",
                "max_entry_pct": 2,
                "max_trading_asset_pct": 10,
                "min_undeployed_reserve_pct": 20,
                "rolling_24h_loss_pause_pct": 5,
                "drawdown_pause_pct": 15
            },
            {
                "template": "Explore New Launches",
                "max_entry_pct": 0.5,
                "max_trading_asset_pct": 2,
                "min_undeployed_reserve_pct": 50,
                "rolling_24h_loss_pause_pct": 3,
                "drawdown_pause_pct": 10
            },
            {
                "template": "Manage My Portfolio",
                "max_entry_pct": 2,
                "max_trading_asset_pct": 10,
                "min_undeployed_reserve_pct": 20,
                "rolling_24h_loss_pause_pct": 5,
                "drawdown_pause_pct": 15
            }
        ],
        "shared": {
            "new_entry_authority_days": 30,
            "review_reminder_days": 7,
            "automatic_renewal": false,
            "user_selects_capital": true,
            "reinvest_within_existing_formula_proposed": true,
            "single_source_allocation_pct_for_AI_copy_template": 25,
            "additional_strategy_family_cap": null,
            "loss_response": "pause new exposure, cancel risk-increasing pending orders where feasible, notify, preserve separately authorized management",
            "resume": "explicit user confirmation, continuing triggers not silently reset",
            "duration_warning": "30 days applies to new entries; qualified maintenance/exits have separate authority and funding",
            "entry_semantics": "aggregate partial/child orders of the same new exposure decision; cumulative position caps also apply",
            "nested_semantics": "apply stricter adopted child constraints; shared reserves not multiplied across families",
            "no_forced_liquidation": true,
            "discretionary_values_user_editable": true,
            "not_default_spend_permission": [
                "slippage",
                "impact",
                "gas/priority",
                "retries",
                "borrowing",
                "leverage",
                "collateral",
                "cross-chain in-flight exposure",
                "locked allocation",
                "maintenance budget"
            ]
        },
        "approved_leverage_preserved": "Start from qualified provider-permitted range, mandatory constraints and user bounds; no invented universal category maxima.",
        "does_not_change": [
            "strategy families",
            "seven template menu",
            "broad autonomy",
            "network depth targets",
            "paper capital",
            "league metric",
            "community rank tables",
            "unlimited-order aspiration"
        ]
    },
    "execution": {
        "status": "proposed_pilot_awaiting_owner_selection",
        "recommended_option": 2,
        "classes": [
            {
                "class": "stable_funding",
                "slippage_pct": 0.2,
                "estimated_impact_pct": 0.2,
                "identifiable_charges_pct": 0.5
            },
            {
                "class": "liquid_major",
                "slippage_pct": 0.5,
                "estimated_impact_pct": 0.5,
                "identifiable_charges_pct": 1
            },
            {
                "class": "established_token",
                "slippage_pct": 1,
                "estimated_impact_pct": 1,
                "identifiable_charges_pct": 1.5
            },
            {
                "class": "new_launch",
                "slippage_pct": 2,
                "estimated_impact_pct": 2,
                "identifiable_charges_pct": 2
            }
        ],
        "routine_24h_charge_allowance_pct_of_equity_at_authorization": 0.5,
        "exit_cost_reserve_pct_of_setup_equity": 1,
        "exit_reserve_is_inside_template_reserve": true,
        "fresh_retries_after_conclusive_non_execution": 1,
        "urgent_exit": {
            "enabled_by_default": false,
            "explicit_opt_in": true,
            "multiplier_on_class_tolerances": 2,
            "absolute_budget_still_binds": true,
            "no_new_borrowing_authority": true
        },
        "advanced_pct_of_current_net_equity": {
            "single_transfer": 5,
            "aggregate_in_transit": 10,
            "underlying_protocol_or_custodian_exposure": 25,
            "delayed_exit_allocation": 20,
            "LP_allocation": 10,
            "debt_value": 10,
            "pledged_collateral": 20,
            "derivative_margin": 10,
            "derivative_absolute_notional": 25
        },
        "delayed_exit_classification_hours": 24,
        "derivative_inheritance_proposed": "Apply parent entry bound to new derivative notional and asset bound to gross underlying exposure; margin percentage is additional not a substitute",
        "leverage": "Qualified provider range with mandatory and user constraints; no universal multiple chosen",
        "unresolved_product_specific": [
            "health and liquidation thresholds",
            "chosen leverage and margin mode",
            "maximum lock duration",
            "funding and borrowing forecasts",
            "maintenance service funding and duration",
            "route-specific enforceability and asset classification"
        ],
        "arithmetic_only": "No claim of optimality, safety, venue eligibility or actual fillability"
    },
    "achievements": {
        "selected": false,
        "recommended_option": 2,
        "block_days": 30,
        "live_and_paper_separate": true,
        "rows": [
            {
                "rank": "Bronze",
                "blocks": 1,
                "days": 30,
                "net_return_percent": "1",
                "positive_blocks_min": 1,
                "max_drawdown_percent": "25",
                "total_points": 50,
                "increment": 50,
                "status": "proposed_unvalidated"
            },
            {
                "rank": "Silver",
                "blocks": 2,
                "days": 60,
                "net_return_percent": "3",
                "positive_blocks_min": 2,
                "max_drawdown_percent": "25",
                "total_points": 200,
                "increment": 150,
                "status": "proposed_unvalidated"
            },
            {
                "rank": "Gold",
                "blocks": 3,
                "days": 90,
                "net_return_percent": "6",
                "positive_blocks_min": 2,
                "max_drawdown_percent": "25",
                "total_points": 600,
                "increment": 400,
                "status": "proposed_unvalidated"
            },
            {
                "rank": "Platinum",
                "blocks": 6,
                "days": 180,
                "net_return_percent": "12",
                "positive_blocks_min": 4,
                "max_drawdown_percent": "25",
                "total_points": 1500,
                "increment": 900,
                "status": "proposed_unvalidated"
            },
            {
                "rank": "Diamond",
                "blocks": 12,
                "days": 360,
                "net_return_percent": "25",
                "positive_blocks_min": 8,
                "max_drawdown_percent": "25",
                "total_points": 3500,
                "increment": 2000,
                "status": "proposed_unvalidated"
            }
        ],
        "ordinary_paper_start_proposed_usd": 10000,
        "activity_count_tiers": [
            1,
            10,
            100,
            1000,
            10000,
            100000,
            1000000,
            10000000
        ],
        "activity_points": 0,
        "no_inactivity_decay": true
    },
    "privacy": {
        "status": "proposed_initial_targets_not_law_or_measured_SLA",
        "active_deletion_days_max": 7,
        "backup_residual_days_max": 30,
        "relay_undelivered_days_max": 30,
        "default_AI_history_days": 90,
        "default_recording_availability_days": 30,
        "ordinary_diagnostic_days": 30,
        "minimal_security_audit_days": 90,
        "routine_case_evidence_days_after_closure_max_if_necessary": 180,
        "financial_record_duration": "unselected; purpose and jurisdiction qualification required",
        "saved_content": "ongoing authorized purpose with necessity review and deletion rights",
        "exceptions": "record-specific justified restricted hold with review and expiry; no blanket whole-account archive",
        "provider_retention": "must qualify exact endpoint/tool/subprocessor path; do not equate no training with zero retention"
    },
    "community": [
        {
            "working_name": "Rookie",
            "total": 0,
            "reviewed": 0,
            "posts": 3,
            "replies": 20,
            "chat": 60,
            "groups": 0
        },
        {
            "working_name": "Bronze",
            "total": 50,
            "reviewed": 0,
            "posts": 5,
            "replies": 40,
            "chat": 120,
            "groups": 0
        },
        {
            "working_name": "Silver",
            "total": 200,
            "reviewed": 0,
            "posts": 8,
            "replies": 60,
            "chat": 200,
            "groups": 1
        },
        {
            "working_name": "Gold",
            "total": 600,
            "reviewed": 100,
            "posts": 12,
            "replies": 100,
            "chat": 300,
            "groups": 2
        },
        {
            "working_name": "Platinum",
            "total": 1500,
            "reviewed": 400,
            "posts": 16,
            "replies": 140,
            "chat": 450,
            "groups": 3
        },
        {
            "working_name": "Diamond",
            "total": 3500,
            "reviewed": 1000,
            "posts": 20,
            "replies": 180,
            "chat": 600,
            "groups": 5
        }
    ],
    "status": "Approved provisional fixture inputs; never a live mandate or production entitlement"
};
