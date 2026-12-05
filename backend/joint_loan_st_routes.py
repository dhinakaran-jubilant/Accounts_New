"""
Project: LoanDesk
Author: Dhinakaran Sekar
Email: dhinakaran.s@jubilantenterprises.in
Date: 2026-11-27 13:10
Description: Flask blueprint and helper functions for Joint Loan (ST) short-term daily-interest facilities.
"""

import datetime
import json
import re
from flask import Blueprint, jsonify, request
from models import (
    db,
    JointLoanST,
    JointLoanSTSecondary,
    JointLoanSTPayment,
    JointLoanSTPayout,
    User,
    Notification,
)


def _parse_date(val):
    """Parse DD-MM-YYYY, YYYY-MM-DD, or DD/MM/YYYY into a date object."""
    if not val:
        return None
    s = str(val).strip().split(' ')[0]
    if not s or s in ('-', '—', 'None', 'null'):
        return None
    for fmt in ('%d-%m-%Y', '%Y-%m-%d', '%d/%m/%Y', '%Y/%m/%d'):
        try:
            return datetime.datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def _parse_history(raw_hist):
    if not raw_hist:
        return []
    if isinstance(raw_hist, list):
        return list(raw_hist)
    try:
        parsed = json.loads(raw_hist)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _now_str():
    return datetime.datetime.now().strftime("%d-%m-%Y %I:%M %p")


def _today_ddmmyyyy():
    return datetime.date.today().strftime("%d-%m-%Y")


def _calc_st_daily_breakdown(
    total_principal,
    pri_principal,
    pri_share,
    sec_pairs,
    rate_per_lakh,
    active_total=None,
    custom_pri_prin=None,
    custom_sec_prins=None,
):
    """Calculate per-lakh daily interest:
    total_int = (eff_total / 100000) * rate_per_lakh; each lender earns (lender_principal / 100000) * rate_per_lakh.
    """
    eff_total = float(total_principal if active_total is None else active_total)
    rate = float(rate_per_lakh or 0.0)
    if eff_total <= 0 or rate <= 0:
        return 0.0, 0.0, [0.0 for _ in sec_pairs]

    use_initial = active_total is None or abs(eff_total - float(total_principal or 0.0)) < 0.01
    p_share = float(pri_share or 0.0)
    if custom_pri_prin is not None:
        p_prin = max(0.0, float(custom_pri_prin))
    else:
        p_prin = float(pri_principal or 0.0) if use_initial else (eff_total * p_share / 100.0)
    p_int = (p_prin / 100000.0) * rate

    s_ints = []
    for idx, (s_prin_init, s_share) in enumerate(sec_pairs):
        s_sh = float(s_share or 0.0)
        if custom_sec_prins is not None and idx < len(custom_sec_prins):
            s_prin = max(0.0, float(custom_sec_prins[idx]))
        else:
            s_prin = float(s_prin_init or 0.0) if use_initial else (eff_total * s_sh / 100.0)
        s_ints.append((s_prin / 100000.0) * rate)

    total_int = (eff_total / 100000.0) * rate
    return round(total_int, 2), round(p_int, 2), [round(x, 2) for x in s_ints]


def _parse_sec_breakdown_map(raw_json):
    """Parse JSON secondary split breakdown into a lowercase accountName -> amount dict."""
    sec_map = {}
    if not raw_json:
        return sec_map
    try:
        raw = json.loads(raw_json)
        if isinstance(raw, list):
            for item in raw:
                if isinstance(item, dict):
                    k = str(item.get('accountName') or '').strip().lower()
                    if k:
                        sec_map[k] = round(float(item.get('amount') or 0), 2)
        elif isinstance(raw, dict):
            for k, v in raw.items():
                sec_map[str(k).strip().lower()] = round(float(v or 0), 2)
    except Exception:
        pass
    return sec_map


def _get_payment_component_split(
    total_amt,
    pri_override,
    sec_json,
    pri_default_weight,
    sec_default_weights,
    sec_accounts,
):
    """Resolve primary & secondary shares for a payment component (principal or interest)."""
    total_val = round(float(total_amt or 0), 2)
    sec_map = _parse_sec_breakdown_map(sec_json)
    sec_amts = [
        sec_map[s.account_name.strip().lower()]
        if s.account_name.strip().lower() in sec_map
        else round(total_val * float(sec_default_weights[idx] if idx < len(sec_default_weights) else 0), 2)
        for idx, s in enumerate(sec_accounts)
    ]
    if pri_override is not None:
        pri_amt = round(float(pri_override or 0), 2)
    elif sec_map:
        pri_amt = max(0.0, round(total_val - sum(sec_amts), 2))
    else:
        pri_amt = round(total_val * float(pri_default_weight or 0), 2)
    return pri_amt, sec_amts


def _get_payment_principal_split(payment, loan, sec_accounts):
    """Resolve primary & secondary principal paid for a payment row (supports manual override or share% split)."""
    return _get_payment_component_split(
        payment.principal_paid,
        getattr(payment, 'primary_principal_paid', None),
        getattr(payment, 'secondary_principal_breakdown', None),
        float(loan.primary_account_share or 0) / 100.0,
        [float(s.share_percentage or 0) / 100.0 for s in sec_accounts],
        sec_accounts,
    )


def _validate_payout_date_not_before_collection(
    loan, payout_date_str, payment_id=None, explicit_collection_date=None
):
    payout_dt = _parse_date(payout_date_str)
    if not payout_dt:
        return False, "Invalid Payout Date."

    min_str = ''
    min_label = 'loan date'
    if explicit_collection_date:
        min_str = str(explicit_collection_date).strip()
        min_label = 'collection date'
    elif payment_id is not None:
        linked_p = next((p for p in (loan.payments or []) if p.id == payment_id), None)
        if linked_p and (linked_p.payment_date or '').strip():
            min_str = str(linked_p.payment_date).strip()
            min_label = 'collection date'

    if not min_str:
        min_str = (loan.loan_date or '').strip()
        min_label = 'loan date'

    min_dt = _parse_date(min_str)
    if min_dt and payout_dt < min_dt:
        return False, f"Payout Date cannot be earlier than {min_label} ({min_str})."
    return True, None


def create_joint_loan_st_blueprint(
    get_acronym,
    format_pct_val,
    safe_float,
    check_loan_secondary_requires_approval,
    find_users_with_primary_access_for_loan,
    logger,
):
    """Build and return the Blueprint for /api/joint-loans-st endpoints."""
    bp = Blueprint('joint_loan_st', __name__)

    def _parse_and_resolve_split(
        loan,
        total_val,
        raw_pri,
        raw_secs,
        pri_default_w,
        sec_default_weights,
    ):
        sec_lookup = {}
        if isinstance(raw_secs, list):
            for item in raw_secs:
                if isinstance(item, dict):
                    acc_n = str(item.get('accountName') or item.get('account_name') or '').strip()
                    if acc_n:
                        sec_lookup[acc_n.lower()] = round(
                            max(0.0, safe_float(
                                item.get('amount')
                                or item.get('principalPaid')
                                or item.get('interestAmount')
                                or item.get('principal')
                                or item.get('interest'),
                                0.0,
                            )),
                            2,
                        )
        elif isinstance(raw_secs, dict):
            for k, v in raw_secs.items():
                sec_lookup[str(k).strip().lower()] = round(max(0.0, safe_float(v, 0.0)), 2)

        if raw_pri is not None or sec_lookup:
            sec_list_out = []
            for idx, sec in enumerate(loan.secondary_accounts):
                k_low = (sec.account_name or '').strip().lower()
                w = float(sec_default_weights[idx] if idx < len(sec_default_weights) else 0.0)
                s_amt = sec_lookup[k_low] if k_low in sec_lookup else round(total_val * w, 2)
                sec_list_out.append({'accountName': sec.account_name, 'amount': s_amt})
            pri_val = (
                round(max(0.0, safe_float(raw_pri, 0.0)), 2)
                if raw_pri is not None
                else max(0.0, round(total_val - sum(x['amount'] for x in sec_list_out), 2))
            )
            split_sum = round(pri_val + sum(x['amount'] for x in sec_list_out), 2)
            if split_sum > 0 and (total_val <= 0 or abs(split_sum - total_val) > 0.5):
                total_val = split_sum
            return total_val, pri_val, sec_list_out, json.dumps(sec_list_out), True

        pri_val = round(total_val * float(pri_default_w or 0.0), 2) if total_val > 0 else 0.0
        sec_list_out = [
            {
                'accountName': sec.account_name,
                'amount': round(total_val * float(sec_default_weights[idx] if idx < len(sec_default_weights) else 0.0), 2),
            }
            for idx, sec in enumerate(loan.secondary_accounts)
        ]
        return total_val, pri_val, sec_list_out, json.dumps(sec_list_out), False

    def _find_loan(loan_id, payload=None, include_deleted=False):
        if not loan_id and not payload:
            return None
        query = JointLoanST.query
        if not include_deleted:
            query = query.filter(JointLoanST.is_deleted == False)

        if payload and isinstance(payload, dict):
            db_id = payload.get('db_id')
            if db_id is not None and str(db_id).isdigit():
                found = query.filter(JointLoanST.id == int(db_id)).first()
                if found:
                    return found

        s_id = str(loan_id or '').strip()
        if not s_id:
            return None

        if s_id.isdigit():
            found = query.filter(JointLoanST.id == int(s_id)).first()
            if found:
                return found

        found = query.filter(JointLoanST.loan_ref_id == s_id).first()
        if found:
            return found

        found = query.filter(JointLoanST.loan_ref_id.ilike(s_id)).first()
        if found:
            return found

        m = re.search(r'(\d+)$', s_id)
        if m:
            try:
                found = query.filter(JointLoanST.id == int(m.group(1))).first()
                if found:
                    return found
            except Exception:
                pass
        return None

    def _check_duplicate(ref_id=None, client_name=None, loan_date=None):
        clean_ref = str(ref_id or '').strip()
        if clean_ref and clean_ref.lower() not in ('none', 'null', '-', '—', 'n/a'):
            match = JointLoanST.query.filter(
                JointLoanST.is_deleted == False,
                db.func.lower(JointLoanST.loan_ref_id) == clean_ref.lower(),
            ).first()
            if match:
                return match

        c_name = str(client_name or '').strip()
        l_date = str(loan_date or '').strip()
        if c_name and l_date:
            match = JointLoanST.query.filter(
                JointLoanST.is_deleted == False,
                db.func.lower(JointLoanST.client_account_name) == c_name.lower(),
                JointLoanST.loan_date == l_date,
            ).first()
            if match:
                return match
        return None

    def _serialize_loan(loan):
        start_dt = _parse_date(loan.loan_date)
        is_closed_flag = (loan.approval_status or '').upper() == 'CLOSED'
        end_dt = _parse_date(loan.closed_date) if (is_closed_flag and loan.closed_date) else datetime.date.today()
        days_elapsed = max(0, (end_dt - start_dt).days) if (start_dt and end_dt) else 0

        total_principal = round(float(loan.loan_amount or 0), 2)
        rate_per_lakh = round(float(loan.interest_per_day or 0), 2)
        pri_name = loan.primary_account_name or ''
        pri_tag = get_acronym(pri_name) or (pri_name[:3].upper() if pri_name else 'PRI')
        pri_share = float(loan.primary_account_share or 0)
        pri_principal = round(float(loan.primary_account_amount or 0), 2)
        sec_pairs = [(float(s.principal_amount or 0), float(s.share_percentage or 0)) for s in loan.secondary_accounts]

        initial_daily_int, init_pri_int, init_sec_ints = _calc_st_daily_breakdown(
            total_principal, pri_principal, pri_share, sec_pairs, rate_per_lakh
        )

        cash_payments = [p for p in loan.payments if not bool(getattr(p, 'is_write_off', False))]
        total_int_paid = round(sum(float(p.interest_amount or 0) for p in cash_payments), 2)
        total_prin_paid = round(sum(float(p.principal_paid or 0) for p in cash_payments), 2)
        outstanding_principal = max(0.0, round(total_principal - total_prin_paid, 2))

        payment_prin_splits = {}
        prin_split_by_date = {}
        total_pri_prin_paid = 0.0
        total_sec_prin_paid = [0.0 for _ in loan.secondary_accounts]
        for p in cash_payments:
            p_pri_amt, p_sec_amts = _get_payment_principal_split(p, loan, loan.secondary_accounts)
            payment_prin_splits[p.id] = (p_pri_amt, p_sec_amts)
            total_pri_prin_paid += p_pri_amt
            for i, s_amt in enumerate(p_sec_amts):
                total_sec_prin_paid[i] += s_amt
            p_dt = _parse_date(p.payment_date)
            if p_dt and float(p.principal_paid or 0) > 0:
                prev_tot, prev_pri, prev_secs = prin_split_by_date.get(
                    p_dt, (0.0, 0.0, [0.0 for _ in loan.secondary_accounts])
                )
                prin_split_by_date[p_dt] = (
                    prev_tot + float(p.principal_paid or 0),
                    prev_pri + p_pri_amt,
                    [prev_secs[i] + p_sec_amts[i] for i in range(len(loan.secondary_accounts))],
                )

        rem_pri_prin = max(0.0, round(pri_principal - total_pri_prin_paid, 2))
        rem_sec_prins = [
            max(0.0, round(float(s.principal_amount or 0) - total_sec_prin_paid[i], 2))
            for i, s in enumerate(loan.secondary_accounts)
        ]

        current_daily_int, cur_pri_int, cur_sec_ints = _calc_st_daily_breakdown(
            total_principal,
            pri_principal,
            pri_share,
            sec_pairs,
            rate_per_lakh,
            active_total=outstanding_principal,
            custom_pri_prin=rem_pri_prin,
            custom_sec_prins=rem_sec_prins,
        )
        int_per_day = current_daily_int if outstanding_principal > 0 else initial_daily_int
        pri_int_per_day = cur_pri_int if outstanding_principal > 0 else init_pri_int

        accrued_raw = 0.0
        accrued_pri_raw = 0.0
        accrued_sec_raw = [0.0 for _ in loan.secondary_accounts]
        if start_dt and days_elapsed > 0:
            running_prin = total_principal
            running_pri_prin = pri_principal
            running_sec_prins = [float(s.principal_amount or 0) for s in loan.secondary_accounts]
            for day_idx in range(days_elapsed):
                cur_dt = start_dt + datetime.timedelta(days=day_idx)
                d_tot, d_pri, d_secs = _calc_st_daily_breakdown(
                    total_principal,
                    pri_principal,
                    pri_share,
                    sec_pairs,
                    rate_per_lakh,
                    active_total=max(0.0, running_prin),
                    custom_pri_prin=max(0.0, running_pri_prin),
                    custom_sec_prins=[max(0.0, x) for x in running_sec_prins],
                )
                accrued_raw += d_tot
                accrued_pri_raw += d_pri
                for i, v in enumerate(d_secs):
                    accrued_sec_raw[i] += v
                if cur_dt in prin_split_by_date:
                    d_tot_p, d_pri_p, d_sec_p = prin_split_by_date[cur_dt]
                    running_prin = max(0.0, running_prin - d_tot_p)
                    running_pri_prin = max(0.0, running_pri_prin - d_pri_p)
                    running_sec_prins = [
                        max(0.0, running_sec_prins[i] - d_sec_p[i])
                        for i in range(len(running_sec_prins))
                    ]
        accrued_interest = round(accrued_raw, 2)
        outstanding_interest = max(0.0, round(accrued_interest - total_int_paid, 2))

        pri_int_weight = (init_pri_int / initial_daily_int) if initial_daily_int > 0 else (pri_share / 100.0)

        approval = (loan.approval_status or 'PENDING_SECONDARY').upper()

        sec_list = []
        account_details = [
            {
                'id': f"st-pri-{loan.id}",
                'isPrimary': True,
                'accountCategory': 'Primary Lender',
                'accountName': pri_name,
                'accountTag': pri_tag,
                'principal': pri_principal,
                'share': format_pct_val(pri_share),
                'ratePerLakh': rate_per_lakh,
                'interestPerDay': init_pri_int,
                'accruedInterest': round(accrued_pri_raw, 2),
            }
        ]

        for idx, sec in enumerate(loan.secondary_accounts):
            sec_tag = get_acronym(sec.account_name) or (sec.account_name[:3].upper() if sec.account_name else 'SEC')
            sec_share = float(sec.share_percentage or 0)
            sec_principal = round(float(sec.principal_amount or 0), 2)
            sec_int_day = init_sec_ints[idx] if idx < len(init_sec_ints) else 0.0
            sec_int_weight = (sec_int_day / initial_daily_int) if initial_daily_int > 0 else (sec_share / 100.0)

            sec_entry = {
                'id': sec.id,
                'accountName': sec.account_name,
                'accountTag': sec_tag,
                'principal': sec_principal,
                'amount': sec_principal,
                'share': format_pct_val(sec_share),
                'percentage': sec_share,
                'interestWeight': sec_int_weight,
                'ratePerLakh': rate_per_lakh,
                'interestPerDay': sec_int_day,
                'accruedInterest': round(accrued_sec_raw[idx] if idx < len(accrued_sec_raw) else 0.0, 2),
            }
            sec_list.append(sec_entry)
            account_details.append({
                'id': f"st-sec-{sec.id}",
                'isPrimary': False,
                'accountCategory': 'Secondary Lender',
                'accountName': sec.account_name,
                'accountTag': sec_tag,
                'principal': sec_principal,
                'share': format_pct_val(sec_share),
                'ratePerLakh': rate_per_lakh,
                'interestPerDay': sec_int_day,
                'accruedInterest': round(accrued_sec_raw[idx] if idx < len(accrued_sec_raw) else 0.0, 2),
            })

        payments_list = []
        run_pmt_tot_prin = total_principal
        run_pmt_sec_prins = [float(s.principal_amount or 0) for s in loan.secondary_accounts]
        due_int_by_sec = [0.0 for _ in loan.secondary_accounts]
        for p in loan.payments:
            is_wo = bool(getattr(p, 'is_write_off', False))
            p_int = round(float(p.interest_amount or 0), 2)
            p_prin = round(float(p.principal_paid or 0), 2)
            p_total = round(float(p.total_amount or (p_int + p_prin)), 2)
            p_pri_prin, p_sec_prins = payment_prin_splits.get(
                p.id, _get_payment_principal_split(p, loan, loan.secondary_accounts)
            )
            sec_int_weights = [
                (max(0.0, run_pmt_sec_prins[s_idx]) / run_pmt_tot_prin)
                if run_pmt_tot_prin > 0
                else (float(s['percentage'] or 0) / 100.0)
                for s_idx, s in enumerate(sec_list)
            ]
            has_custom_int_split = (
                getattr(p, 'primary_interest_paid', None) is not None
                or bool(getattr(p, 'secondary_interest_breakdown', None))
            )
            if has_custom_int_split:
                pri_int_w = max(0.0, 1.0 - sum(sec_int_weights))
                p_pri_int_share, p_sec_int_shares = _get_payment_component_split(
                    p_int,
                    getattr(p, 'primary_interest_paid', None),
                    getattr(p, 'secondary_interest_breakdown', None),
                    pri_int_w,
                    sec_int_weights,
                    loan.secondary_accounts,
                )
            else:
                p_sec_int_shares = [round(p_int * w, 2) for w in sec_int_weights]
                p_pri_int_share = max(0.0, round(p_int - sum(p_sec_int_shares), 2))
            p_tds = float(getattr(p, 'tds_amount', 0.0) or 0.0)
            sec_count = len(loan.secondary_accounts)
            equal_tds = round(p_tds / sec_count, 2) if (p_tds > 0 and sec_count > 0) else 0.0
            if not is_wo:
                for s_idx, s_i_share in enumerate(p_sec_int_shares):
                    due_int_by_sec[s_idx] += max(0.0, round(s_i_share - equal_tds, 2))
            payments_list.append({
                'id': p.id,
                'paymentDate': p.payment_date,
                'fromDate': p.from_date or '',
                'toDate': p.to_date or '',
                'daysCount': int(p.days_count or 0),
                'interestAmount': p_int,
                'tdsAmount': float(getattr(p, 'tds_amount', 0.0) or 0.0),
                'isWriteOff': is_wo,
                'primaryInterestPaid': p_pri_int_share if has_custom_int_split else None,
                'hasCustomInterestSplit': has_custom_int_split,
                'principalPaid': p_prin,
                'primaryPrincipalPaid': p_pri_prin,
                'totalAmount': p_total,
                'primaryShareAmount': round(p_pri_prin + p_pri_int_share, 2),
                'secondaryBreakdown': [
                    {
                        'accountName': s['accountName'],
                        'accountTag': s['accountTag'],
                        'share': s['share'],
                        'percentage': float(s['percentage'] or 0),
                        'principalShare': round(
                            p_sec_prins[s_idx] if s_idx < len(p_sec_prins) else (p_prin * float(s['percentage'] or 0) / 100.0),
                            2,
                        ),
                        'interestShare': p_sec_int_shares[s_idx],
                        'amount': round(
                            (p_sec_prins[s_idx] if s_idx < len(p_sec_prins) else (p_prin * float(s['percentage'] or 0) / 100.0))
                            + p_sec_int_shares[s_idx],
                            2,
                        ),
                    }
                    for s_idx, s in enumerate(sec_list)
                ],
                'payoutDate': p.payout_date or '',
                'remarks': p.remarks or '',
                'createdBy': p.created_by or '',
                'createdAt': p.created_at or '',
            })
            if not is_wo:
                run_pmt_tot_prin = max(0.0, run_pmt_tot_prin - p_prin)
                for s_idx in range(len(run_pmt_sec_prins)):
                    s_p_paid = p_sec_prins[s_idx] if s_idx < len(p_sec_prins) else 0.0
                    run_pmt_sec_prins[s_idx] = max(0.0, run_pmt_sec_prins[s_idx] - s_p_paid)

        payouts_list = []
        for po in (loan.payouts or []):
            po_tag = get_acronym(po.secondary_account_name) or (
                po.secondary_account_name[:3].upper() if po.secondary_account_name else 'SEC'
            )
            po_prin = round(float(po.principal_amount or 0), 2)
            po_int = round(float(po.interest_amount or 0), 2)
            po_amt = round(float(po.payout_amount or (po_prin + po_int)), 2)
            payouts_list.append({
                'id': po.id,
                'paymentId': po.payment_id,
                'secondaryAccountName': po.secondary_account_name,
                'secondaryAccountTag': po_tag,
                'payoutDate': po.payout_date,
                'principalAmount': po_prin,
                'interestAmount': po_int,
                'payoutAmount': po_amt,
                'approvalStatus': (po.approval_status or 'APPROVED').upper(),
                'approvalTarget': po.approval_target,
                'approvedBy': po.approved_by or '',
                'approvedAt': po.approved_at or '',
                'remarks': po.remarks or '',
                'createdBy': po.created_by or '',
                'createdAt': po.created_at or '',
            })

        sec_payout_summary = []
        for s_idx, s in enumerate(sec_list):
            pct = float(s['percentage'] or 0)
            int_wt = float(s.get('interestWeight') or 0)
            due_prin = round(
                total_sec_prin_paid[s_idx] if s_idx < len(total_sec_prin_paid) else (total_prin_paid * pct / 100.0),
                2,
            )
            due_int = round(
                due_int_by_sec[s_idx] if s_idx < len(due_int_by_sec) else (total_int_paid * int_wt),
                2,
            )
            due_total = round(due_prin + due_int, 2)
            matching_pos = [
                po for po in payouts_list
                if (po['secondaryAccountName'] or '').strip().lower() == (s['accountName'] or '').strip().lower()
                and po['approvalStatus'] != 'REJECTED'
            ]
            sent_prin = round(sum(po['principalAmount'] for po in matching_pos), 2)
            sent_int = round(sum(po['interestAmount'] for po in matching_pos), 2)
            sent_total = round(sum(po['payoutAmount'] for po in matching_pos), 2)
            pending_total = max(0.0, round(due_total - sent_total, 2))
            pending_confirm = sum(1 for po in matching_pos if po['approvalStatus'] == 'PENDING')
            sec_payout_summary.append({
                'accountName': s['accountName'],
                'accountTag': s['accountTag'],
                'share': s['share'],
                'percentage': pct,
                'duePrincipal': due_prin,
                'dueInterest': due_int,
                'dueTotal': due_total,
                'sentPrincipal': sent_prin,
                'sentInterest': sent_int,
                'sentTotal': sent_total,
                'pendingTotal': pending_total,
                'pendingConfirmationCount': pending_confirm,
            })

        total_payout_due = round(sum(x['dueTotal'] for x in sec_payout_summary), 2)
        total_payout_sent = round(sum(x['sentTotal'] for x in sec_payout_summary), 2)
        total_payout_pending = max(0.0, round(total_payout_due - total_payout_sent, 2))
        any_payout_pending_confirm = any(x['pendingConfirmationCount'] > 0 for x in sec_payout_summary)
        has_pending_settlement = bool(sec_list) and (total_payout_pending > 0.5 or any_payout_pending_confirm)

        overdue_days_val = getattr(loan, 'overdue_days', None)
        is_overdue = False
        if (
            overdue_days_val is not None
            and int(overdue_days_val) > 0
            and approval not in ('REJECTED', 'PENDING', 'PENDING_SECONDARY', 'PENDING_ADMIN', 'VERIFIED', 'CLOSED')
            and outstanding_principal > 0.01
            and start_dt is not None
        ):
            last_int_dt = None
            for p in cash_payments:
                if float(p.interest_amount or 0) > 0 or (p.to_date or '').strip():
                    p_ref_dt = _parse_date((p.to_date or '').strip()) or _parse_date((p.payment_date or '').strip())
                    if p_ref_dt and (last_int_dt is None or p_ref_dt > last_int_dt):
                        last_int_dt = p_ref_dt
            ref_dt = last_int_dt or start_dt
            uncollected_days = max(0, (datetime.date.today() - ref_dt).days)
            if uncollected_days > int(overdue_days_val):
                is_overdue = True

        if approval == 'REJECTED':
            status = 'Rejected'
        elif approval in ('PENDING', 'PENDING_SECONDARY', 'PENDING_ADMIN', 'VERIFIED'):
            status = 'Pending'
        elif approval == 'CLOSED' or (total_principal > 0 and outstanding_principal <= 0 and total_prin_paid > 0):
            status = 'Pending' if has_pending_settlement else 'Closed'
        elif is_overdue:
            status = 'Overdue'
        elif has_pending_settlement:
            status = 'Pending'
        else:
            status = 'Active'

        display_id = loan.loan_ref_id or f"JLST-{loan.id:04d}"
        borrower_name = loan.client_account_name or 'Client'
        initials = ''.join(w[0] for w in borrower_name.split()[:2]).upper() or 'CL'

        return {
            'id': display_id,
            'db_id': loan.id,
            'is_st': True,
            'loan_ref_id': loan.loan_ref_id,
            'client_account_name': borrower_name,
            'follower': loan.follower or '',
            'follower_name': loan.follower or '',
            'primaryBorrower': {
                'name': borrower_name,
                'initials': initials,
                'address': loan.address or '',
                'contact': loan.contact or '',
            },
            'address': loan.address or '',
            'contact': loan.contact or '',
            'notes': loan.notes or '',
            'loan_date': loan.loan_date,
            'appliedDate': loan.loan_date,
            'closed_date': loan.closed_date or '',
            'amount': total_principal,
            'loan_amount': total_principal,
            'interest_per_day': int_per_day,
            'initial_interest_per_day': initial_daily_int,
            'interest_per_lakh_per_day': rate_per_lakh,
            'tenure_days': int(loan.tenure_days) if loan.tenure_days is not None else None,
            'tenureDays': int(loan.tenure_days) if loan.tenure_days is not None else None,
            'overdue_days': int(overdue_days_val) if overdue_days_val is not None else None,
            'overdueDays': int(overdue_days_val) if overdue_days_val is not None else None,
            'primary': pri_tag,
            'primaryAccountName': pri_name,
            'primary_account_name': pri_name,
            'primary_account_amount': pri_principal,
            'primaryShare': format_pct_val(pri_share),
            'primary_account_share': pri_share,
            'primary_interest_per_day': pri_int_per_day,
            'secondaryAccounts': sec_list,
            'remaining_accounts': [
                {
                    'account_name': s['accountName'],
                    'percentage': s['percentage'],
                    'share': s['principal'],
                    'interest_per_day': s['interestPerDay'],
                }
                for s in sec_list
            ],
            'accountDetails': account_details,
            'payments': payments_list,
            'payouts': payouts_list,
            'secondaryPayoutSummary': sec_payout_summary,
            'total_payout_due': total_payout_due,
            'total_payout_sent': total_payout_sent,
            'total_payout_pending': total_payout_pending,
            'days_elapsed': days_elapsed,
            'accrued_interest': accrued_interest,
            'total_interest_paid': total_int_paid,
            'total_principal_paid': total_prin_paid,
            'total_collected': round(total_int_paid + total_prin_paid, 2),
            'outstanding_principal': outstanding_principal,
            'outstanding_interest': outstanding_interest,
            'approval_status': approval,
            'status': status,
            'verified_by': loan.verified_by,
            'requester_name': loan.requester_name,
            'requested_at': loan.requested_at,
            'actioned_by': loan.actioned_by,
            'actioned_at': loan.actioned_at,
            'rejection_reason': loan.rejection_reason,
            'history': _parse_history(loan.history),
        }

    def _send_creation_notifications(loan, requester_name='Staff'):
        if not loan or (loan.approval_status or '').upper() in ('APPROVED', 'CLOSED'):
            return
        try:
            sec_names = [s.account_name for s in loan.secondary_accounts]
            sec_str = ', '.join(sec_names) if sec_names else 'Secondary Lender'
            client = loan.client_account_name or 'Client'
            ref_label = loan.loan_ref_id or f"JLST-{loan.id:04d}"
            now_str = _now_str()
            sec_pairs = [(float(s.principal_amount or 0), float(s.share_percentage or 0)) for s in loan.secondary_accounts]
            calc_daily_int, _, _ = _calc_st_daily_breakdown(
                float(loan.loan_amount or 0),
                float(loan.primary_account_amount or 0),
                float(loan.primary_account_share or 0),
                sec_pairs,
                float(loan.interest_per_day or 0),
            )

            sec_needs_approval = check_loan_secondary_requires_approval(sec_names)
            if (loan.approval_status or '').upper() == 'PENDING_ADMIN' or not sec_needs_approval:
                admins = User.query.filter(
                    (db.func.lower(User.role).in_(['admin', 'super admin']))
                    | (db.func.lower(User.employee_code).in_(['admin', 'jc0033']))
                ).all()
                for admin_u in admins:
                    targets = {t for t in (admin_u.employee_code, admin_u.name) if t}
                    for target in targets:
                        db.session.add(Notification(
                            user_name=target,
                            title=f"Joint Loan (ST) Approval Required: {ref_label}",
                            message=(
                                f"New ST facility for {client} (₹{loan.loan_amount:,.0f}, ₹{calc_daily_int:,.0f}/day) "
                                f"created by {requester_name} awaits final Admin authorization."
                            ),
                            link="/joint-loan-st",
                            created_at=now_str,
                            is_read=False,
                        ))
            else:
                loan_proxy = {'remaining_accounts': [{'accountName': n} for n in sec_names]}
                matched_users = find_users_with_primary_access_for_loan(loan_proxy)
                for u in matched_users:
                    targets = {t for t in (u.employee_code, u.name) if t}
                    for target in targets:
                        db.session.add(Notification(
                            user_name=target,
                            title=f"Joint Loan (ST) Review Needed: {ref_label}",
                            message=(
                                f"New ST facility for {client} (₹{loan.loan_amount:,.0f}, ₹{calc_daily_int:,.0f}/day) "
                                f"with secondary lender {sec_str} awaits your verification."
                            ),
                            link="/joint-loan-st",
                            created_at=now_str,
                            is_read=False,
                        ))
            db.session.commit()
        except Exception as e:
            logger.warning(f"Error sending JointLoanST creation notifications: {e}")

    @bp.route('/api/joint-loans-st', methods=['GET'])
    def list_joint_loans_st():
        try:
            rows = JointLoanST.query.filter_by(is_deleted=False).order_by(JointLoanST.id.desc()).all()
            return jsonify([_serialize_loan(r) for r in rows])
        except Exception as e:
            logger.warning(f"Failed to query JointLoanST records: {e}")
            return jsonify([]), 500

    @bp.route('/api/joint-loans-st/check-id', methods=['GET'])
    def check_joint_loan_st_id():
        loan_id = request.args.get('loan_id', '').strip()
        client_name = request.args.get('client_name', '').strip()
        loan_date = request.args.get('loan_date', '').strip()
        if not loan_id and not (client_name and loan_date):
            return jsonify({"exists": False}), 200

        existing = _check_duplicate(ref_id=loan_id, client_name=client_name, loan_date=loan_date)
        if existing:
            disp_id = existing.loan_ref_id or f"JLST-{existing.id:04d}"
            has_id = bool(loan_id and loan_id.lower() not in ('none', 'null', '-', '—', 'n/a'))
            msg = (
                f"Loan ID '{disp_id}' already exists in Joint Loan (ST)."
                if has_id
                else f"Joint Loan (ST) for '{existing.client_account_name}' on '{existing.loan_date}' already exists (ID: {disp_id})."
            )
            return jsonify({
                "exists": True,
                "loan_id": disp_id,
                "existing_loan": {
                    "id": disp_id,
                    "client_account_name": existing.client_account_name,
                    "loan_amount": existing.loan_amount,
                    "loan_date": existing.loan_date,
                    "primary_account_name": existing.primary_account_name,
                    "status": existing.approval_status,
                },
                "message": msg,
            }), 200
        return jsonify({"exists": False}), 200

    @bp.route('/api/joint-loans-st/<loan_id>', methods=['GET'])
    def get_joint_loan_st(loan_id):
        loan = _find_loan(loan_id)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404
        return jsonify(_serialize_loan(loan))

    @bp.route('/api/joint-loans-st', methods=['POST'])
    def create_joint_loan_st():
        payload = request.get_json(force=True, silent=True) or {}
        if not payload:
            return jsonify({"error": "Invalid request body"}), 400

        try:
            client_name = str(
                payload.get('client_account_name')
                or payload.get('clientName')
                or payload.get('borrowerName')
                or ''
            ).strip()
            if not client_name:
                return jsonify({"error": "Client Name is required."}), 400

            total_principal = round(safe_float(payload.get('loan_amount') or payload.get('amount'), 0.0), 2)
            if total_principal <= 0:
                return jsonify({"error": "Total Principal must be greater than 0."}), 400

            pri_name = str(payload.get('primary_account_name') or payload.get('primaryAccountName') or '').strip()
            if not pri_name:
                return jsonify({"error": "Primary Lender is required."}), 400

            pri_amount = round(safe_float(payload.get('primary_account_amount') or payload.get('primaryPrincipal'), 0.0), 2)
            pri_share = round(safe_float(payload.get('primary_account_share') or payload.get('primaryShare'), 0.0), 4)
            if pri_amount <= 0 and pri_share > 0:
                pri_amount = round(total_principal * pri_share / 100.0, 2)
            if pri_share <= 0 and pri_amount > 0:
                pri_share = round((pri_amount / total_principal) * 100.0, 4)

            raw_int_day = payload.get('interest_per_day') if payload.get('interest_per_day') is not None else payload.get('interestPerDay')
            int_per_day = round(safe_float(raw_int_day, 0.0), 2) if (raw_int_day is not None and str(raw_int_day).strip() != '') else 0.0
            if int_per_day < 0:
                return jsonify({"error": "Interest/Day must be 0 or greater."}), 400

            raw_tenure = payload.get('tenure_days') if payload.get('tenure_days') is not None else payload.get('tenureDays')
            tenure_days = None
            if raw_tenure is not None and str(raw_tenure).strip() != '':
                try:
                    tenure_days = int(float(str(raw_tenure).strip()))
                except (ValueError, TypeError):
                    return jsonify({"error": "Tenure Days must be a valid whole number."}), 400
                if tenure_days <= 0:
                    return jsonify({"error": "Tenure Days must be greater than 0."}), 400

            raw_overdue = payload.get('overdue_days') if payload.get('overdue_days') is not None else payload.get('overdueDays')
            overdue_days = None
            if raw_overdue is not None and str(raw_overdue).strip() != '':
                try:
                    overdue_days = int(float(str(raw_overdue).strip()))
                except (ValueError, TypeError):
                    return jsonify({"error": "Overdue Days must be a valid whole number."}), 400
                if overdue_days <= 0:
                    return jsonify({"error": "Overdue Days must be greater than 0."}), 400

            raw_secs = payload.get('secondaryAccounts') or []
            if not raw_secs:
                return jsonify({"error": "At least one Secondary Lender is required."}), 400

            sec_rows = []
            sec_total_amount = 0.0
            for s in raw_secs:
                s_name = str(s.get('accountName') or s.get('account_name') or '').strip()
                s_amt = round(safe_float(s.get('principal') or s.get('amount'), 0.0), 2)
                s_pct = round(safe_float(s.get('sharePercent') or s.get('share') or s.get('percentage'), 0.0), 4)
                if not s_name:
                    return jsonify({"error": "Secondary Lender name is required for each row."}), 400
                if s_amt <= 0 and s_pct > 0:
                    s_amt = round(total_principal * s_pct / 100.0, 2)
                if s_pct <= 0 and s_amt > 0:
                    s_pct = round((s_amt / total_principal) * 100.0, 4)
                if s_amt <= 0:
                    return jsonify({"error": f"Secondary Principal for '{s_name}' must be greater than 0."}), 400
                sec_total_amount += s_amt
                sec_rows.append((s_name, s_amt, s_pct))

            if abs((pri_amount + sec_total_amount) - total_principal) > 1.0:
                return jsonify({
                    "error": (
                        f"Primary Principal (₹{pri_amount:,.2f}) + Secondary Principal (₹{sec_total_amount:,.2f}) "
                        f"must equal Total Principal (₹{total_principal:,.2f})."
                    )
                }), 400

            raw_ref = str(payload.get('loan_ref_id') or payload.get('loanId') or '').strip()
            ref_id = None if (not raw_ref or raw_ref.lower() in ('none', 'null', '-', '—', 'n/a')) else raw_ref
            loan_date = str(payload.get('loan_date') or payload.get('appliedDate') or _today_ddmmyyyy()).strip()

            existing = _check_duplicate(ref_id=ref_id, client_name=client_name, loan_date=loan_date)
            if existing:
                disp_id = existing.loan_ref_id or f"JLST-{existing.id:04d}"
                msg = (
                    f"Loan ID '{disp_id}' already exists in Joint Loan (ST)."
                    if ref_id
                    else f"Joint Loan (ST) for '{existing.client_account_name}' on '{existing.loan_date}' already exists (ID: {disp_id})."
                )
                return jsonify({"error": msg, "loan_exists": True}), 400

            emp_code = payload.get('employee_code') or payload.get('userCode')
            req_role = payload.get('role') or payload.get('userRole')
            req_super = payload.get('is_super_admin') or payload.get('isSuperAdmin')
            user_name = payload.get('requester_name') or payload.get('requesterName') or payload.get('userName')
            user = User.query.filter_by(employee_code=emp_code).first() if emp_code else None

            is_super = (
                str(req_super).lower() in ('true', '1', 'yes')
                or req_super is True
                or (user and ((user.role or '').strip().lower() in ('admin', 'super admin') or (user.employee_code or '').lower() in ('admin', 'jc0033')))
                or (req_role and str(req_role).strip().lower() in ('admin', 'super admin'))
                or (emp_code and str(emp_code).strip().lower() in ('admin', 'jc0033'))
            )

            now_str = _now_str()
            req_user = user_name or (user.name if user else 'Staff Officer')
            sec_names = [r[0] for r in sec_rows]
            calc_daily_int, _, _ = _calc_st_daily_breakdown(
                total_principal,
                pri_amount,
                pri_share,
                [(r[1], r[2]) for r in sec_rows],
                int_per_day,
            )

            if is_super:
                init_approval = 'APPROVED'
                actioned_by = user.name if (user and user.name) else req_user
                actioned_at = now_str
                verified_by = None
                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_auto_approved",
                    'type': 'super_admin_created_auto_approved',
                    'title': 'ST Loan Created & Auto-Approved by Super Admin',
                    'description': (
                        f"Joint Loan (ST) created for {client_name} (Principal ₹{total_principal:,.0f}, "
                        f"Interest ₹{calc_daily_int:,.0f}/day @ ₹{int_per_day:,.0f}/1L) and immediately activated by {actioned_by}."
                    ),
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': actioned_by,
                    'userRole': 'super admin',
                    'userEmployeeCode': emp_code or '',
                }]
            else:
                sec_needs_approval = check_loan_secondary_requires_approval(sec_names)
                if not sec_needs_approval:
                    init_approval = 'PENDING_ADMIN'
                    verified_by = 'Secondary Approval Not Required'
                else:
                    init_approval = 'PENDING_SECONDARY'
                    verified_by = None
                actioned_by = None
                actioned_at = None
                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_created",
                    'type': 'loan_created',
                    'title': 'Joint Loan (ST) Created',
                    'description': (
                        f"Created by {req_user} for {client_name}: Principal ₹{total_principal:,.0f}, "
                        f"Interest ₹{calc_daily_int:,.0f}/day @ ₹{int_per_day:,.0f}/1L. "
                        f"{'Forwarded directly to Admin.' if init_approval == 'PENDING_ADMIN' else 'Awaiting Secondary Lender approval.'}"
                    ),
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': req_user,
                    'userRole': req_role or 'user',
                    'userEmployeeCode': emp_code or '',
                }]

            follower_name = str(
                payload.get('follower')
                or payload.get('follower_name')
                or payload.get('followerName')
                or ''
            ).strip() or None

            loan = JointLoanST(
                loan_ref_id=ref_id,
                client_account_name=client_name,
                follower=follower_name,
                loan_amount=total_principal,
                loan_date=loan_date,
                interest_per_day=int_per_day,
                tenure_days=tenure_days,
                overdue_days=overdue_days,
                primary_account_name=pri_name,
                primary_account_amount=pri_amount,
                primary_account_share=pri_share,
                approval_status=init_approval,
                address=payload.get('address') or '',
                contact=payload.get('contact') or '',
                notes=payload.get('notes') or '',
                verified_by=verified_by,
                requester_name=req_user,
                requested_at=now_str,
                actioned_by=actioned_by,
                actioned_at=actioned_at,
                history=json.dumps(hist),
                is_deleted=False,
            )
            db.session.add(loan)
            db.session.flush()

            for s_name, s_amt, s_pct in sec_rows:
                db.session.add(JointLoanSTSecondary(
                    loan_id=loan.id,
                    account_name=s_name,
                    principal_amount=s_amt,
                    share_percentage=s_pct,
                    interest_per_day=round((s_amt / 100000.0) * int_per_day, 2),
                ))

            db.session.commit()
            _send_creation_notifications(loan, requester_name=req_user)

            matched_users = find_users_with_primary_access_for_loan({'remaining_accounts': [{'accountName': n} for n in sec_names]})
            target_names = [u.name or u.employee_code for u in matched_users if (u.name or u.employee_code)]
            sec_manager_display = ', '.join(target_names) if target_names else f"{', '.join(sec_names)} Manager"

            return jsonify({
                "success": True,
                "is_auto_approved": is_super,
                "loan": _serialize_loan(loan),
                "sec_manager_name": sec_manager_display,
            }), 201
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error creating JointLoanST: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>', methods=['PUT'])
    def update_joint_loan_st(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        try:
            now_str = _now_str()
            hist = _parse_history(loan.history)
            actor = payload.get('userName') or payload.get('user_name') or 'User'

            if 'loan_ref_id' in payload or 'loanId' in payload:
                new_ref = str(payload.get('loan_ref_id') or payload.get('loanId') or '').strip()
                clean_ref = None if (not new_ref or new_ref.lower() in ('none', 'null', '-', '—', 'n/a')) else new_ref
                if clean_ref and clean_ref.lower() != str(loan.loan_ref_id or '').strip().lower():
                    dup = _check_duplicate(ref_id=clean_ref)
                    if dup and dup.id != loan.id:
                        return jsonify({"error": f"Loan ID '{clean_ref}' already exists."}), 400
                loan.loan_ref_id = clean_ref

            edited_details = False
            if 'client_account_name' in payload or 'clientName' in payload:
                c_name = str(payload.get('client_account_name') or payload.get('clientName') or '').strip()
                if not c_name:
                    return jsonify({"error": "Client Name is required."}), 400
                if c_name != loan.client_account_name:
                    edited_details = True
                loan.client_account_name = c_name

            if 'loan_date' in payload or 'appliedDate' in payload:
                l_date = str(payload.get('loan_date') or payload.get('appliedDate') or '').strip()
                if not l_date:
                    return jsonify({"error": "Loan Date is required."}), 400
                if l_date != loan.loan_date:
                    edited_details = True
                loan.loan_date = l_date

            if 'interest_per_day' in payload or 'interestPerDay' in payload:
                raw_int_day = payload.get('interest_per_day') if 'interest_per_day' in payload else payload.get('interestPerDay')
                new_int_day = round(safe_float(raw_int_day, 0.0), 2) if (raw_int_day is not None and str(raw_int_day).strip() != '') else 0.0
                if new_int_day < 0:
                    return jsonify({"error": "Interest/Day must be 0 or greater."}), 400
                if abs(new_int_day - float(loan.interest_per_day or 0)) > 1e-6:
                    edited_details = True
                loan.interest_per_day = new_int_day

            if any(k in payload for k in ('loan_amount', 'amount', 'primary_account_name', 'primary_account_amount', 'secondaryAccounts')):
                new_total = round(
                    safe_float(payload.get('loan_amount') if 'loan_amount' in payload else payload.get('amount'), loan.loan_amount or 0.0),
                    2,
                )
                if new_total <= 0:
                    return jsonify({"error": "Total Principal must be greater than 0."}), 400

                already_collected_prin = round(sum(float(p.principal_paid or 0) for p in (loan.payments or [])), 2)
                if new_total < already_collected_prin - 0.01:
                    return jsonify({
                        "error": f"Total Principal (₹{new_total:,.2f}) cannot be less than already collected principal (₹{already_collected_prin:,.2f})."
                    }), 400

                new_pri_name = str(
                    payload.get('primary_account_name') or payload.get('primaryAccountName') or loan.primary_account_name or ''
                ).strip()
                if not new_pri_name:
                    return jsonify({"error": "Primary Lender is required."}), 400

                new_pri_amt = round(
                    safe_float(
                        payload.get('primary_account_amount') if 'primary_account_amount' in payload else payload.get('primaryPrincipal'),
                        loan.primary_account_amount or 0.0,
                    ),
                    2,
                )
                new_pri_share = round(
                    safe_float(
                        payload.get('primary_account_share') if 'primary_account_share' in payload else payload.get('primaryShare'),
                        loan.primary_account_share or 0.0,
                    ),
                    4,
                )
                if new_pri_amt <= 0 and new_pri_share > 0:
                    new_pri_amt = round(new_total * new_pri_share / 100.0, 2)
                if new_pri_amt <= 0:
                    return jsonify({"error": "Primary Principal must be greater than 0."}), 400
                new_pri_share = round((new_pri_amt / new_total) * 100.0, 4)

                raw_secs = payload.get('secondaryAccounts')
                if raw_secs is None:
                    sec_rows = [
                        (s.account_name, float(s.principal_amount or 0), float(s.share_percentage or 0))
                        for s in (loan.secondary_accounts or [])
                    ]
                else:
                    if not raw_secs:
                        return jsonify({"error": "At least one Secondary Lender is required."}), 400
                    sec_rows = []
                    for s in raw_secs:
                        s_name = str(s.get('accountName') or s.get('account_name') or '').strip()
                        s_amt = round(safe_float(s.get('principal') or s.get('amount'), 0.0), 2)
                        s_pct = round(safe_float(s.get('sharePercent') or s.get('share') or s.get('percentage'), 0.0), 4)
                        if not s_name:
                            return jsonify({"error": "Secondary Lender name is required for each row."}), 400
                        if s_amt <= 0 and s_pct > 0:
                            s_amt = round(new_total * s_pct / 100.0, 2)
                        if s_amt <= 0:
                            return jsonify({"error": f"Secondary Principal for '{s_name}' must be greater than 0."}), 400
                        s_pct = round((s_amt / new_total) * 100.0, 4)
                        sec_rows.append((s_name, s_amt, s_pct))

                sec_total_amt = round(sum(r[1] for r in sec_rows), 2)
                if abs((new_pri_amt + sec_total_amt) - new_total) > 1.0:
                    return jsonify({
                        "error": (
                            f"Primary Principal (₹{new_pri_amt:,.2f}) + Secondary Principal (₹{sec_total_amt:,.2f}) "
                            f"must equal Total Principal (₹{new_total:,.2f})."
                        )
                    }), 400

                loan.loan_amount = new_total
                loan.primary_account_name = new_pri_name
                loan.primary_account_amount = new_pri_amt
                loan.primary_account_share = new_pri_share

                JointLoanSTSecondary.query.filter_by(loan_id=loan.id).delete(synchronize_session=False)
                cur_rate = float(loan.interest_per_day or 0.0)
                for s_name, s_amt, s_pct in sec_rows:
                    db.session.add(JointLoanSTSecondary(
                        loan_id=loan.id,
                        account_name=s_name,
                        principal_amount=s_amt,
                        share_percentage=s_pct,
                        interest_per_day=round((s_amt / 100000.0) * cur_rate, 2),
                    ))
                edited_details = True
            elif 'interest_per_day' in payload or 'interestPerDay' in payload:
                cur_rate = float(loan.interest_per_day or 0.0)
                for sec in (loan.secondary_accounts or []):
                    sec.interest_per_day = round((float(sec.principal_amount or 0.0) / 100000.0) * cur_rate, 2)

            if 'address' in payload:
                loan.address = str(payload.get('address') or '')
            if 'contact' in payload:
                loan.contact = str(payload.get('contact') or '')
            if 'notes' in payload:
                loan.notes = str(payload.get('notes') or '')
            if 'follower' in payload or 'follower_name' in payload or 'followerName' in payload:
                f_val = str(
                    payload.get('follower')
                    or payload.get('follower_name')
                    or payload.get('followerName')
                    or ''
                ).strip()
                if f_val != str(loan.follower or ''):
                    edited_details = True
                loan.follower = f_val or None
            if 'tenure_days' in payload or 'tenureDays' in payload:
                raw_t = payload.get('tenure_days') if 'tenure_days' in payload else payload.get('tenureDays')
                if raw_t is None or str(raw_t).strip() == '':
                    if loan.tenure_days is not None:
                        edited_details = True
                    loan.tenure_days = None
                else:
                    t_val = int(float(str(raw_t).strip()))
                    if t_val <= 0:
                        return jsonify({"error": "Tenure Days must be greater than 0."}), 400
                    if t_val != loan.tenure_days:
                        edited_details = True
                    loan.tenure_days = t_val

            if 'overdue_days' in payload or 'overdueDays' in payload:
                raw_od = payload.get('overdue_days') if 'overdue_days' in payload else payload.get('overdueDays')
                if raw_od is None or str(raw_od).strip() == '':
                    if getattr(loan, 'overdue_days', None) is not None:
                        edited_details = True
                    loan.overdue_days = None
                else:
                    od_val = int(float(str(raw_od).strip()))
                    if od_val <= 0:
                        return jsonify({"error": "Overdue Days must be greater than 0."}), 400
                    if od_val != getattr(loan, 'overdue_days', None):
                        edited_details = True
                    loan.overdue_days = od_val

            if edited_details and str(payload.get('status') or '').strip() not in ('Closed', 'Active'):
                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_edited",
                    'type': 'loan_edited',
                    'title': 'Facility Details Updated',
                    'description': (
                        f"Updated by {actor}: Principal ₹{float(loan.loan_amount or 0):,.0f}, "
                        f"Rate ₹{float(loan.interest_per_day or 0):,.0f}/1L/day"
                        + (f", Tenure {loan.tenure_days}d" if loan.tenure_days else "")
                        + "."
                    ),
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': actor,
                }] + hist

            req_status = str(payload.get('status') or '').strip()
            if req_status == 'Closed':
                loan.approval_status = 'CLOSED'
                loan.closed_date = str(payload.get('closed_date') or payload.get('closedDate') or _today_ddmmyyyy()).strip()
                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_closed",
                    'type': 'loan_closed',
                    'title': 'Facility Marked Closed',
                    'description': f"Joint Loan (ST) closed on {loan.closed_date} by {actor}.",
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': actor,
                }] + hist
            elif req_status == 'Active' and (loan.approval_status or '').upper() == 'CLOSED':
                loan.approval_status = 'APPROVED'
                loan.closed_date = None
                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_reopened",
                    'type': 'loan_reopened',
                    'title': 'Facility Reopened',
                    'description': f"Joint Loan (ST) reopened for active servicing by {actor}.",
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': actor,
                }] + hist

            loan.history = json.dumps(hist)
            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error updating JointLoanST {loan_id}: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>', methods=['DELETE'])
    def delete_joint_loan_st(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload=payload, include_deleted=True)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        target_id = loan.id
        try:
            JointLoanSTSecondary.query.filter_by(loan_id=target_id).delete(synchronize_session=False)
            JointLoanSTPayment.query.filter_by(loan_id=target_id).delete(synchronize_session=False)

            ref_patterns = {p for p in (
                str(loan.loan_ref_id or '').strip(),
                str(loan_id or '').strip(),
                f"JLST-{target_id:04d}",
            ) if p}
            if ref_patterns:
                filters = []
                for pat in ref_patterns:
                    filters.append(Notification.title.ilike(f"%{pat}%"))
                    filters.append(Notification.message.ilike(f"%{pat}%"))
                Notification.query.filter(
                    Notification.link == '/joint-loan-st',
                    db.or_(*filters),
                ).delete(synchronize_session=False)

            db.session.delete(loan)
            db.session.commit()
            return jsonify({"success": True, "deleted": loan_id, "db_id": target_id})
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error deleting JointLoanST {loan_id}: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/approve-secondary', methods=['POST'])
    def approve_joint_loan_st_secondary(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        try:
            user_name = payload.get('userName') or payload.get('user_name') or 'Secondary Manager'
            user_code = payload.get('userCode') or payload.get('employee_code') or ''
            now_str = _now_str()
            verified_label = f"{user_name}{f' ({user_code})' if user_code else ''}"

            loan.approval_status = 'PENDING_ADMIN'
            loan.verified_by = verified_label

            hist = _parse_history(loan.history)
            hist = [{
                'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_sec",
                'type': 'sec_manager_approval',
                'title': 'Secondary Manager Approved',
                'description': f"Secondary lender share verified by {verified_label}. Moved to Admin for final activation.",
                'timestamp': now_str,
                'isoDate': datetime.datetime.now().isoformat(),
                'userName': user_name,
                'userRole': 'manager',
                'userEmployeeCode': user_code,
            }] + hist
            loan.history = json.dumps(hist)

            admins = User.query.filter(
                db.func.lower(User.role).in_(['admin', 'super admin']),
                db.func.lower(User.status) == 'active',
            ).all()
            ref_label = loan.loan_ref_id or f"JLST-{loan.id:04d}"
            client = loan.client_account_name or 'Client'
            for a in admins:
                for target in {t for t in (a.employee_code, a.name) if t}:
                    db.session.add(Notification(
                        user_name=target,
                        title=f"Final Approval Required (ST): {ref_label}",
                        message=(
                            f"Joint Loan (ST) for {client} (₹{loan.loan_amount:,.2f}) approved by secondary manager "
                            f"{verified_label}. Awaiting final authorization."
                        ),
                        link="/joint-loan-st",
                        created_at=now_str,
                        is_read=False,
                    ))

            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error in approve_joint_loan_st_secondary: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/approve-admin', methods=['POST'])
    def approve_joint_loan_st_admin(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        try:
            admin_name = payload.get('userName') or payload.get('user_name') or 'Administrator'
            admin_code = payload.get('userCode') or payload.get('employee_code') or ''
            now_str = _now_str()

            loan.approval_status = 'APPROVED'
            loan.actioned_by = admin_name
            loan.actioned_at = now_str

            hist = _parse_history(loan.history)
            hist = [{
                'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_admin",
                'type': 'admin_approval',
                'title': 'Admin Final Approval Granted',
                'description': (
                    f"Joint Loan (ST) officially authorized and activated by Administrator {admin_name}"
                    f"{f' ({admin_code})' if admin_code else ''}."
                ),
                'timestamp': now_str,
                'isoDate': datetime.datetime.now().isoformat(),
                'userName': admin_name,
                'userRole': 'admin',
                'userEmployeeCode': admin_code,
            }] + hist
            loan.history = json.dumps(hist)

            ref_label = loan.loan_ref_id or f"JLST-{loan.id:04d}"
            client = loan.client_account_name or 'Client'
            for u_target in {t for t in (loan.requester_name, loan.verified_by) if t}:
                db.session.add(Notification(
                    user_name=u_target,
                    title=f"Joint Loan (ST) Activated: {ref_label}",
                    message=f"Joint Loan (ST) for {client} (₹{loan.loan_amount:,.2f}) is now Active.",
                    link="/joint-loan-st",
                    created_at=now_str,
                    is_read=False,
                ))

            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error in approve_joint_loan_st_admin: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/reject', methods=['POST'])
    def reject_joint_loan_st(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        try:
            user_name = payload.get('userName') or payload.get('user_name') or 'Officer'
            user_role = payload.get('userRole') or 'manager'
            reason = str(payload.get('reason') or 'Terms not accepted during verification.').strip()
            now_str = _now_str()

            loan.approval_status = 'REJECTED'
            loan.rejection_reason = reason

            hist = _parse_history(loan.history)
            hist = [{
                'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_reject",
                'type': 'loan_rejected',
                'title': 'Loan Rejected',
                'description': f"Rejected by {user_name} ({user_role}). Reason: {reason}",
                'timestamp': now_str,
                'isoDate': datetime.datetime.now().isoformat(),
                'userName': user_name,
                'userRole': user_role,
            }] + hist
            loan.history = json.dumps(hist)

            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/payments', methods=['POST'])
    def add_joint_loan_st_payment(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        try:
            payment_date = str(payload.get('paymentDate') or payload.get('payment_date') or _today_ddmmyyyy()).strip()
            pay_dt = _parse_date(payment_date)
            if not pay_dt:
                return jsonify({"error": "Invalid Collection Date."}), 400

            min_str = (loan.loan_date or '').strip()
            min_dt = _parse_date(min_str)
            min_label = "loan date"
            if min_dt and pay_dt < min_dt:
                return jsonify({
                    "error": f"Collection Date cannot be earlier than {min_label} ({min_str})."
                }), 400

            from_date = str(payload.get('fromDate') or payload.get('from_date') or '').strip()
            to_date = str(payload.get('toDate') or payload.get('to_date') or '').strip()
            days_count = int(safe_float(payload.get('daysCount') or payload.get('days_count'), 0))
            if days_count <= 0 and from_date and to_date:
                d_from = _parse_date(from_date)
                d_to = _parse_date(to_date)
                if d_from and d_to:
                    has_prev_period = any(
                        float(p.interest_amount or 0) > 0 or bool((p.to_date or '').strip())
                        for p in (loan.payments or [])
                    )
                    days_count = (
                        max(0, (d_to - d_from).days + (1 if has_prev_period else 0))
                        if d_to >= d_from
                        else 0
                    )

            is_write_off = bool(payload.get('isWriteOff') or payload.get('is_write_off'))
            interest_amount = round(safe_float(payload.get('interestAmount') or payload.get('interest_amount'), 0.0), 2)
            principal_paid = round(safe_float(payload.get('principalPaid') or payload.get('principal_paid'), 0.0), 2)
            tds_amount = 0.0 if is_write_off else round(max(0.0, safe_float(payload.get('tdsAmount') or payload.get('tds_amount'), 0.0)), 2)

            remaining_principal = max(
                0.0,
                round(
                    float(loan.loan_amount or 0)
                    - sum(
                        float(p.principal_paid or 0)
                        for p in (loan.payments or [])
                        if not bool(getattr(p, 'is_write_off', False))
                    ),
                    2,
                ),
            )
            if not is_write_off and principal_paid > remaining_principal + 0.01:
                return jsonify({
                    "error": f"Principal Paid (₹{principal_paid:,.2f}) cannot exceed Balance Principal (₹{remaining_principal:,.2f})."
                }), 400

            pri_share = float(loan.primary_account_share or 0)
            sec_pct_weights = [float(sec.share_percentage or 0) / 100.0 for sec in loan.secondary_accounts]

            raw_pri_prin = payload.get('primaryPrincipalPaid')
            if raw_pri_prin is None:
                raw_pri_prin = payload.get('primary_principal_paid')
            raw_sec_prin_splits = (
                payload.get('secondaryPrincipalBreakdown')
                or payload.get('secondary_principal_breakdown')
            )
            principal_paid, pri_prin_val, stored_sec_list, stored_sec_json, _ = _parse_and_resolve_split(
                loan,
                principal_paid,
                raw_pri_prin,
                raw_sec_prin_splits,
                pri_share / 100.0,
                sec_pct_weights,
            )

            # Compute current remaining principal weights for default interest split fallback
            rem_tot_prin = float(loan.loan_amount or 0)
            rem_sec_prins = [float(s.principal_amount or 0) for s in loan.secondary_accounts]
            for prev_p in (loan.payments or []):
                _, prev_sec_amts = _get_payment_principal_split(prev_p, loan, loan.secondary_accounts)
                rem_tot_prin = max(0.0, rem_tot_prin - float(prev_p.principal_paid or 0))
                for i in range(len(rem_sec_prins)):
                    rem_sec_prins[i] = max(0.0, rem_sec_prins[i] - (prev_sec_amts[i] if i < len(prev_sec_amts) else 0.0))
            sec_int_weights = [
                (max(0.0, rem_sec_prins[i]) / rem_tot_prin) if rem_tot_prin > 0 else sec_pct_weights[i]
                for i in range(len(loan.secondary_accounts))
            ]
            pri_int_weight = max(0.0, 1.0 - sum(sec_int_weights))

            raw_pri_int = payload.get('primaryInterestPaid')
            if raw_pri_int is None:
                raw_pri_int = payload.get('primary_interest_paid')
            raw_sec_int_splits = (
                payload.get('secondaryInterestBreakdown')
                or payload.get('secondary_interest_breakdown')
            )
            interest_amount, pri_int_val, stored_sec_int_list, stored_sec_int_json, has_custom_int = _parse_and_resolve_split(
                loan,
                interest_amount,
                raw_pri_int,
                raw_sec_int_splits,
                pri_int_weight,
                sec_int_weights,
            )

            total_amount = round(interest_amount + principal_paid, 2)
            if total_amount <= 0:
                return jsonify({"error": "Interest or Principal payment amount must be greater than 0."}), 400

            payout_date = str(payload.get('payoutDate') or payload.get('payout_date') or '').strip() or None
            if payout_date:
                ok_pdt, err_pdt = _validate_payout_date_not_before_collection(
                    loan, payout_date, explicit_collection_date=payment_date
                )
                if not ok_pdt:
                    return jsonify({"error": err_pdt}), 400
            remarks = str(payload.get('remarks') or '').strip() or None
            actor = payload.get('createdBy') or payload.get('userName') or 'User'
            now_str = _now_str()

            payment = JointLoanSTPayment(
                loan_id=loan.id,
                payment_date=payment_date,
                from_date=from_date or None,
                to_date=to_date or None,
                days_count=days_count,
                interest_amount=interest_amount,
                principal_paid=principal_paid,
                primary_principal_paid=pri_prin_val,
                secondary_principal_breakdown=stored_sec_json,
                primary_interest_paid=pri_int_val if has_custom_int else None,
                secondary_interest_breakdown=stored_sec_int_json if has_custom_int else None,
                tds_amount=tds_amount,
                total_amount=total_amount,
                payout_date=None if is_write_off else payout_date,
                is_write_off=is_write_off,
                remarks=remarks,
                created_by=actor,
                created_at=now_str,
            )
            db.session.add(payment)
            db.session.flush()

            if payout_date and not is_write_off:
                is_admin_actor = bool(payload.get('is_super_admin')) or (
                    str(payload.get('userRole') or '').strip().lower() in ('admin', 'super admin')
                )
                sec_amt_by_name = {x['accountName'].strip().lower(): x['amount'] for x in stored_sec_list}
                sec_int_by_name = {x['accountName'].strip().lower(): x['amount'] for x in stored_sec_int_list}
                sec_count = len(loan.secondary_accounts)
                equal_tds = round(tds_amount / sec_count, 2) if (tds_amount > 0 and sec_count > 0) else 0.0
                for idx, sec in enumerate(loan.secondary_accounts):
                    k_low = (sec.account_name or '').strip().lower()
                    s_pct = float(sec.share_percentage or 0)
                    s_prin = sec_amt_by_name.get(
                        k_low,
                        round(principal_paid * s_pct / 100.0, 2),
                    )
                    s_gross_int = sec_int_by_name.get(
                        k_low,
                        round(interest_amount * sec_int_weights[idx], 2),
                    )
                    s_int = max(0.0, round(s_gross_int - equal_tds, 2))
                    s_tot = max(0.0, round(s_prin + s_gross_int - equal_tds, 2))
                    if s_tot > 0:
                        sec_needs_app = check_loan_secondary_requires_approval([sec.account_name])
                        po_status = 'APPROVED' if (is_admin_actor or not sec_needs_app) else 'PENDING'
                        po_target = None if po_status == 'APPROVED' else 'SECONDARY'
                        db.session.add(JointLoanSTPayout(
                            loan_id=loan.id,
                            payment_id=payment.id,
                            secondary_account_name=sec.account_name,
                            payout_date=payout_date,
                            principal_amount=s_prin,
                            interest_amount=s_int,
                            payout_amount=s_tot,
                            approval_status=po_status,
                            approval_target=po_target,
                            approved_by=actor if po_status == 'APPROVED' else None,
                            approved_at=now_str if po_status == 'APPROVED' else None,
                            remarks=remarks,
                            created_by=actor,
                            created_at=now_str,
                        ))

            close_on_settle = bool(payload.get('closeLoan')) and not is_write_off
            hist = _parse_history(loan.history)
            hist = [{
                'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_{'writeoff' if is_write_off else 'payment'}",
                'type': 'write_off_recorded' if is_write_off else 'payment_recorded',
                'title': 'Write-Off Recorded' if is_write_off else 'Collection Recorded',
                'description': (
                    f"{'Write-off' if is_write_off else 'Recorded'} ₹{total_amount:,.2f} on {payment_date} "
                    f"(Interest: ₹{interest_amount:,.2f}"
                    f"{'' if is_write_off else f' / {days_count}d'}"
                    f", Principal: ₹{principal_paid:,.2f}"
                    f"{f', TDS: ₹{tds_amount:,.2f}' if tds_amount > 0 else ''})"
                    f"{f' • Payout: {payout_date}' if (payout_date and not is_write_off) else ''} by {actor}."
                ),
                'timestamp': now_str,
                'isoDate': datetime.datetime.now().isoformat(),
                'userName': actor,
            }] + hist

            if close_on_settle:
                loan.approval_status = 'CLOSED'
                loan.closed_date = payment_date

            loan.history = json.dumps(hist)
            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)}), 201
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error adding JointLoanST payment: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/payments/<int:payment_id>', methods=['PUT'])
    def update_joint_loan_st_payment(loan_id, payment_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        payment = JointLoanSTPayment.query.filter_by(id=payment_id, loan_id=loan.id).first()
        if not payment:
            return jsonify({"error": "Payment record not found"}), 404

        try:
            actor = payload.get('createdBy') or payload.get('userName') or 'User'
            now_str = _now_str()
            entry_edited = False

            if 'paymentDate' in payload or 'payment_date' in payload:
                new_pdt_str = str(payload.get('paymentDate') or payload.get('payment_date') or '').strip()
                new_pdt = _parse_date(new_pdt_str)
                if not new_pdt:
                    return jsonify({"error": "Invalid Collection Date."}), 400
                loan_min_str = (loan.loan_date or '').strip()
                loan_min_dt = _parse_date(loan_min_str)
                if loan_min_dt and new_pdt < loan_min_dt:
                    return jsonify({
                        "error": f"Collection Date cannot be earlier than loan date ({loan_min_str})."
                    }), 400
                if new_pdt_str != (payment.payment_date or ''):
                    entry_edited = True
                payment.payment_date = new_pdt_str

            if 'fromDate' in payload or 'from_date' in payload:
                f_str = str(payload.get('fromDate') or payload.get('from_date') or '').strip()
                payment.from_date = f_str or None
                entry_edited = True
            if 'toDate' in payload or 'to_date' in payload:
                t_str = str(payload.get('toDate') or payload.get('to_date') or '').strip()
                payment.to_date = t_str or None
                entry_edited = True
            if 'daysCount' in payload or 'days_count' in payload:
                d_cnt = int(safe_float(payload.get('daysCount') if 'daysCount' in payload else payload.get('days_count'), 0))
                payment.days_count = max(0, d_cnt)
                entry_edited = True

            if any(k in payload for k in ('principalPaid', 'principal_paid', 'interestAmount', 'interest_amount', 'tdsAmount', 'tds_amount')):
                new_prin = round(
                    safe_float(
                        payload.get('principalPaid') if 'principalPaid' in payload else payload.get('principal_paid'),
                        payment.principal_paid or 0.0,
                    ),
                    2,
                )
                new_int = round(
                    safe_float(
                        payload.get('interestAmount') if 'interestAmount' in payload else payload.get('interest_amount'),
                        payment.interest_amount or 0.0,
                    ),
                    2,
                )
                new_tds = round(
                    safe_float(
                        payload.get('tdsAmount') if 'tdsAmount' in payload else payload.get('tds_amount'),
                        getattr(payment, 'tds_amount', 0.0) or 0.0,
                    ),
                    2,
                )
                if new_prin < 0 or new_int < 0 or new_tds < 0:
                    return jsonify({"error": "Amounts cannot be negative."}), 400
                if new_prin + new_int <= 0:
                    return jsonify({"error": "Enter Interest Paid or Principal Paid amount."}), 400

                other_prin_paid = sum(
                    float(p.principal_paid or 0)
                    for p in (loan.payments or [])
                    if p.id != payment.id and not bool(getattr(p, 'is_write_off', False))
                )
                max_allowed_prin = max(0.0, round(float(loan.loan_amount or 0) - other_prin_paid, 2))
                if not bool(getattr(payment, 'is_write_off', False)) and new_prin > max_allowed_prin + 0.01:
                    return jsonify({
                        "error": f"Principal Paid (₹{new_prin:,.2f}) cannot exceed Balance Principal (₹{max_allowed_prin:,.2f})."
                    }), 400

                rem_tot_prin = max(0.0, float(loan.loan_amount or 0))
                rem_pri_prin = max(0.0, float(loan.primary_account_amount or 0))
                rem_sec_prins = [max(0.0, float(s.principal_amount or 0)) for s in loan.secondary_accounts]
                for prev_p in (loan.payments or []):
                    if prev_p.id == payment.id:
                        continue
                    prev_pri_p, prev_sec_ps = _get_payment_principal_split(prev_p, loan, loan.secondary_accounts)
                    rem_tot_prin = max(0.0, rem_tot_prin - float(prev_p.principal_paid or 0))
                    rem_pri_prin = max(0.0, rem_pri_prin - prev_pri_p)
                    rem_sec_prins = [
                        max(0.0, rem_sec_prins[i] - (prev_sec_ps[i] if i < len(prev_sec_ps) else 0.0))
                        for i in range(len(rem_sec_prins))
                    ]

                pri_share_w = float(loan.primary_account_share or 0) / 100.0
                sec_pct_weights = [float(sec.share_percentage or 0) / 100.0 for sec in loan.secondary_accounts]
                new_prin, pri_prin_val, _, stored_sec_json, _ = _parse_and_resolve_split(
                    loan,
                    new_prin,
                    payload.get('primaryPrincipalPaid') if 'primaryPrincipalPaid' in payload else payload.get('primary_principal_paid'),
                    payload.get('secondaryPrincipalBreakdown') if 'secondaryPrincipalBreakdown' in payload else payload.get('secondary_principal_breakdown'),
                    pri_share_w,
                    sec_pct_weights,
                )

                pri_int_val = None
                sec_int_json = None
                if new_int > 0:
                    raw_pri_int = payload.get('primaryInterestPaid') if 'primaryInterestPaid' in payload else payload.get('primary_interest_paid')
                    raw_sec_int = payload.get('secondaryInterestBreakdown') if 'secondaryInterestBreakdown' in payload else payload.get('secondary_interest_breakdown')
                    if raw_pri_int is not None or (isinstance(raw_sec_int, list) and len(raw_sec_int) > 0):
                        pri_int_val = round(safe_float(raw_pri_int, 0.0), 2)
                        sec_int_list = []
                        for s_item in (raw_sec_int or []):
                            s_name = str(s_item.get('accountName') or s_item.get('account_name') or '').strip()
                            s_amt = round(safe_float(s_item.get('amount') or s_item.get('interestShare'), 0.0), 2)
                            if s_name:
                                sec_int_list.append({'accountName': s_name, 'amount': s_amt})
                        sec_int_json = json.dumps(sec_int_list) if sec_int_list else None

                payment.principal_paid = new_prin
                payment.primary_principal_paid = pri_prin_val
                payment.secondary_principal_breakdown = stored_sec_json
                payment.interest_amount = new_int
                payment.primary_interest_paid = pri_int_val
                payment.secondary_interest_breakdown = sec_int_json
                payment.tds_amount = new_tds
                payment.total_amount = round(new_prin + new_int, 2)
                entry_edited = True

                # Keep non-approved payouts linked to this payment in sync with updated shares
                existing_pos = JointLoanSTPayout.query.filter_by(loan_id=loan.id, payment_id=payment.id).all()
                if existing_pos:
                    _, sec_prins = _get_payment_principal_split(payment, loan, loan.secondary_accounts)
                    sec_int_map = _parse_sec_breakdown_map(getattr(payment, 'secondary_interest_breakdown', None))
                    sec_count = len(loan.secondary_accounts)
                    equal_tds = round(new_tds / sec_count, 2) if (new_tds > 0 and sec_count > 0) else 0.0
                    for idx, sec in enumerate(loan.secondary_accounts):
                        k_low = (sec.account_name or '').strip().lower()
                        s_pct = float(sec.share_percentage or 0)
                        s_prin = sec_prins[idx] if idx < len(sec_prins) else round(new_prin * s_pct / 100.0, 2)
                        s_gross_int = sec_int_map.get(k_low, round(new_int * (s_pct / 100.0), 2))
                        s_int = max(0.0, round(s_gross_int - equal_tds, 2))
                        s_tot = max(0.0, round(s_prin + s_gross_int - equal_tds, 2))
                        for po in existing_pos:
                            if (po.secondary_account_name or '').strip().lower() == k_low and (po.approval_status or '').upper() != 'APPROVED':
                                po.principal_amount = s_prin
                                po.interest_amount = s_int
                                po.payout_amount = s_tot

            if 'payoutDate' in payload or 'payout_date' in payload:
                val = str(payload.get('payoutDate') or payload.get('payout_date') or '').strip()
                if val:
                    ok_pdt, err_pdt = _validate_payout_date_not_before_collection(
                        loan, val, explicit_collection_date=payment.payment_date
                    )
                    if not ok_pdt:
                        return jsonify({"error": err_pdt}), 400
                payment.payout_date = val or None

                existing_pos = JointLoanSTPayout.query.filter_by(loan_id=loan.id, payment_id=payment.id).all()
                if not val:
                    for po in existing_pos:
                        if (po.approval_status or '').upper() != 'APPROVED':
                            db.session.delete(po)
                elif existing_pos:
                    for po in existing_pos:
                        if (po.approval_status or '').upper() != 'APPROVED':
                            po.payout_date = val
                else:
                    actor = payload.get('createdBy') or payload.get('userName') or 'User'
                    now_str = _now_str()
                    is_admin_actor = bool(payload.get('is_super_admin') or payload.get('isSuperAdmin')) or (
                        str(payload.get('userRole') or '').strip().lower() in ('admin', 'super admin')
                    )
                    _, sec_prins = _get_payment_principal_split(payment, loan, loan.secondary_accounts)
                    sec_int_map = _parse_sec_breakdown_map(getattr(payment, 'secondary_interest_breakdown', None))
                    p_tds_val = float(getattr(payment, 'tds_amount', 0.0) or 0.0)
                    sec_count = len(loan.secondary_accounts)
                    equal_tds = round(p_tds_val / sec_count, 2) if (p_tds_val > 0 and sec_count > 0) else 0.0
                    for idx, sec in enumerate(loan.secondary_accounts):
                        k_low = (sec.account_name or '').strip().lower()
                        s_pct = float(sec.share_percentage or 0)
                        s_prin = sec_prins[idx] if idx < len(sec_prins) else round(float(payment.principal_paid or 0) * s_pct / 100.0, 2)
                        s_gross_int = sec_int_map.get(
                            k_low,
                            round(float(payment.interest_amount or 0) * (s_pct / 100.0), 2),
                        )
                        s_int = max(0.0, round(s_gross_int - equal_tds, 2))
                        s_tot = max(0.0, round(s_prin + s_gross_int - equal_tds, 2))
                        if s_tot > 0:
                            sec_needs_app = check_loan_secondary_requires_approval([sec.account_name])
                            po_status = 'APPROVED' if (is_admin_actor or not sec_needs_app) else 'PENDING'
                            po_target = None if po_status == 'APPROVED' else 'SECONDARY'
                            db.session.add(JointLoanSTPayout(
                                loan_id=loan.id,
                                payment_id=payment.id,
                                secondary_account_name=sec.account_name,
                                payout_date=val,
                                principal_amount=s_prin,
                                interest_amount=s_int,
                                payout_amount=s_tot,
                                approval_status=po_status,
                                approval_target=po_target,
                                approved_by=actor if po_status == 'APPROVED' else None,
                                approved_at=now_str if po_status == 'APPROVED' else None,
                                remarks=payment.remarks,
                                created_by=actor,
                                created_at=now_str,
                            ))
            if 'remarks' in payload:
                payment.remarks = str(payload.get('remarks') or '').strip() or None

            if entry_edited:
                hist = _parse_history(loan.history)
                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_payment_edit",
                    'type': 'payment_updated',
                    'title': 'Collection Entry Updated',
                    'description': (
                        f"Updated entry #{payment.id} on {payment.payment_date} "
                        f"(Interest: ₹{float(payment.interest_amount or 0):,.2f} / {int(payment.days_count or 0)}d, "
                        f"Principal: ₹{float(payment.principal_paid or 0):,.2f}"
                        f"{f', TDS: ₹{float(payment.tds_amount or 0):,.2f}' if float(payment.tds_amount or 0) > 0 else ''}) "
                        f"by {actor}."
                    ),
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': actor,
                }] + hist
                loan.history = json.dumps(hist)

            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/payments/<int:payment_id>', methods=['DELETE'])
    def delete_joint_loan_st_payment(loan_id, payment_id):
        loan = _find_loan(loan_id)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        payment = JointLoanSTPayment.query.filter_by(id=payment_id, loan_id=loan.id).first()
        if not payment:
            return jsonify({"error": "Payment record not found"}), 404

        try:
            JointLoanSTPayout.query.filter_by(loan_id=loan.id, payment_id=payment_id).delete()
            db.session.delete(payment)
            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/payouts', methods=['POST'])
    def add_joint_loan_st_payout(loan_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        try:
            sec_name = str(
                payload.get('secondaryAccountName')
                or payload.get('secondary_account_name')
                or ''
            ).strip()
            if not sec_name and loan.secondary_accounts:
                sec_name = loan.secondary_accounts[0].account_name
            if not sec_name:
                return jsonify({"error": "Secondary Lender is required."}), 400

            payout_date = str(payload.get('payoutDate') or payload.get('payout_date') or '').strip()
            if not payout_date:
                return jsonify({"error": "Payout Date is required."}), 400

            prin_amt = round(safe_float(payload.get('principalAmount') or payload.get('principal_amount'), 0.0), 2)
            int_amt = round(safe_float(payload.get('interestAmount') or payload.get('interest_amount'), 0.0), 2)
            payout_amt = round(safe_float(payload.get('payoutAmount') or payload.get('payout_amount'), prin_amt + int_amt), 2)
            if payout_amt <= 0:
                return jsonify({"error": "Payout Amount must be greater than 0."}), 400
            if prin_amt == 0 and int_amt == 0:
                int_amt = payout_amt

            raw_pid = payload.get('paymentId') or payload.get('payment_id')
            payment_id = int(raw_pid) if (raw_pid is not None and str(raw_pid).isdigit()) else None

            ok_pdt, err_pdt = _validate_payout_date_not_before_collection(
                loan, payout_date, payment_id=payment_id
            )
            if not ok_pdt:
                return jsonify({"error": err_pdt}), 400

            remarks = str(payload.get('remarks') or '').strip() or None
            actor = payload.get('createdBy') or payload.get('userName') or 'User'
            user_role = str(payload.get('userRole') or '').strip().lower()
            is_admin_actor = bool(payload.get('isSuperAdmin') or payload.get('is_super_admin')) or user_role in ('admin', 'super admin')
            now_str = _now_str()

            sec_needs_approval = check_loan_secondary_requires_approval([sec_name])
            if is_admin_actor or not sec_needs_approval:
                app_status = 'APPROVED'
                app_target = None
                app_by = actor
                app_at = now_str
            else:
                app_status = 'PENDING'
                app_target = 'PRIMARY' if user_role == 'secondary' else 'SECONDARY'
                app_by = None
                app_at = None

            po = JointLoanSTPayout(
                loan_id=loan.id,
                payment_id=payment_id,
                secondary_account_name=sec_name,
                payout_date=payout_date,
                principal_amount=prin_amt,
                interest_amount=int_amt,
                payout_amount=payout_amt,
                approval_status=app_status,
                approval_target=app_target,
                approved_by=app_by,
                approved_at=app_at,
                remarks=remarks,
                created_by=actor,
                created_at=now_str,
            )
            db.session.add(po)

            hist = _parse_history(loan.history)
            hist = [{
                'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_payout",
                'type': 'payout_recorded',
                'title': f'Secondary Payout Sent ({get_acronym(sec_name) or sec_name})',
                'description': (
                    f"{loan.primary_account_name} sent ₹{payout_amt:,.0f} to {sec_name} on {payout_date} "
                    f"(Principal: ₹{prin_amt:,.0f}, Interest: ₹{int_amt:,.0f}) by {actor}."
                ),
                'timestamp': now_str,
                'isoDate': datetime.datetime.now().isoformat(),
                'userName': actor,
            }] + hist
            loan.history = json.dumps(hist)

            if app_status == 'PENDING' and app_target == 'SECONDARY':
                matched_users = find_users_with_primary_access_for_loan({'remaining_accounts': [{'accountName': sec_name}]})
                ref_label = loan.loan_ref_id or f"JLST-{loan.id:04d}"
                for u in matched_users:
                    for target in {t for t in (u.employee_code, u.name) if t}:
                        db.session.add(Notification(
                            user_name=target,
                            title=f"ST Payout Confirmation Needed: {ref_label}",
                            message=f"{loan.primary_account_name} recorded ₹{payout_amt:,.0f} payout to {sec_name} on {payout_date}.",
                            link="/joint-loan-st",
                            created_at=now_str,
                            is_read=False,
                        ))

            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)}), 201
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error adding JointLoanST payout: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/payouts/<int:payout_id>', methods=['PUT'])
    def update_joint_loan_st_payout(loan_id, payout_id):
        payload = request.get_json(force=True, silent=True) or {}
        loan = _find_loan(loan_id, payload)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        po = JointLoanSTPayout.query.filter_by(id=payout_id, loan_id=loan.id).first()
        if not po:
            return jsonify({"error": "Payout record not found"}), 404

        try:
            now_str = _now_str()
            actor = payload.get('approverName') or payload.get('userName') or 'User'
            action = str(payload.get('action') or '').strip().upper()
            hist = _parse_history(loan.history)

            if action in ('APPROVE', 'REJECT'):
                po.approval_status = 'APPROVED' if action == 'APPROVE' else 'REJECTED'
                po.approval_target = None
                po.approved_by = actor
                po.approved_at = now_str
                if payload.get('notes'):
                    po.remarks = str(payload.get('notes')).strip()

                hist = [{
                    'id': f"hist_{int(datetime.datetime.now().timestamp() * 1000)}_payout_{action.lower()}",
                    'type': 'payout_approval' if action == 'APPROVE' else 'payout_rejection',
                    'title': f"Secondary Payout {'Confirmed' if action == 'APPROVE' else 'Flagged'}",
                    'description': (
                        f"{actor} {'confirmed receipt of' if action == 'APPROVE' else 'flagged discrepancy for'} "
                        f"₹{po.payout_amount:,.0f} payout to {po.secondary_account_name} ({po.payout_date})."
                    ),
                    'timestamp': now_str,
                    'isoDate': datetime.datetime.now().isoformat(),
                    'userName': actor,
                }] + hist
            else:
                if 'payoutDate' in payload or 'payout_date' in payload:
                    val = str(payload.get('payoutDate') or payload.get('payout_date') or '').strip()
                    if val:
                        ok_pdt, err_pdt = _validate_payout_date_not_before_collection(
                            loan, val, payment_id=po.payment_id
                        )
                        if not ok_pdt:
                            return jsonify({"error": err_pdt}), 400
                        po.payout_date = val
                if 'principalAmount' in payload or 'principal_amount' in payload:
                    po.principal_amount = round(safe_float(payload.get('principalAmount') or payload.get('principal_amount'), po.principal_amount), 2)
                if 'interestAmount' in payload or 'interest_amount' in payload:
                    po.interest_amount = round(safe_float(payload.get('interestAmount') or payload.get('interest_amount'), po.interest_amount), 2)
                if 'payoutAmount' in payload or 'payout_amount' in payload:
                    po.payout_amount = round(safe_float(payload.get('payoutAmount') or payload.get('payout_amount'), po.principal_amount + po.interest_amount), 2)
                if 'remarks' in payload:
                    po.remarks = str(payload.get('remarks') or '').strip() or None

            loan.history = json.dumps(hist)
            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            logger.error(f"Error updating JointLoanST payout: {e}")
            return jsonify({"error": str(e)}), 500

    @bp.route('/api/joint-loans-st/<loan_id>/payouts/<int:payout_id>', methods=['DELETE'])
    def delete_joint_loan_st_payout(loan_id, payout_id):
        loan = _find_loan(loan_id)
        if not loan:
            return jsonify({"error": "Joint Loan (ST) record not found"}), 404

        po = JointLoanSTPayout.query.filter_by(id=payout_id, loan_id=loan.id).first()
        if not po:
            return jsonify({"error": "Payout record not found"}), 404

        try:
            db.session.delete(po)
            db.session.commit()
            return jsonify({"success": True, "loan": _serialize_loan(loan)})
        except Exception as e:
            db.session.rollback()
            return jsonify({"error": str(e)}), 500

    return bp
