/*
Project: LoanDesk
Author: Dhinakaran Sekar
Email: dhinakaran.s@jubilantenterprises.in
Date: 2026-11-27 13:15
Description: Short-term joint loan (Joint Loan ST) management component handling per-day interest facilities, auto share calculation, approval workflows, collections, and audit history.
*/

import React, { useState, useMemo, useEffect, useRef } from 'react';
import _XLSX from 'xlsx-js-style';
import api from '../services/api';
import { TableLoader } from './common/LottieLoader';
import {
	ModernStatusDropdown,
	ModernAccountDropdown,
	ModernDateRangeCalendar,
	ModernAccountSelect,
	EditableDateCell,
	getStatusBadge,
	getPrimaryTagColor,
	formatIndianNumber,
	formatLoanDate,
	cleanLoanId,
	isAccountMatch,
	isLoanInDateRange,
	doesLoanMatchAccount,
	doesLoanMatchUserPermissions,
	isLoanSecondaryForUser,
	isUserAssignedPrimaryAccount,
	checkLoanMatchesUserPrimary,
	checkUserHasPrimaryAccessForLoanSecondary,
	checkLoanSecondaryRequiresApproval,
	getUsersWithPrimaryAccessForLoanSecondary,
	getLoanSecondaryAccounts,
	canUserAccessLoan,
} from './JointLoan';
import { notifyNewLoanApproval } from '../utils/desktopNotification';

const XLSX = _XLSX.default || _XLSX;
const PAGE_SIZE = 10;

const parseCleanNumber = (val) => {
	const cleaned = String(val ?? '').replace(/[^0-9.]/g, '');
	if (!cleaned) return 0;
	const num = parseFloat(cleaned);
	return Number.isNaN(num) ? 0 : num;
};

const formatPct = (num) => {
	if (!Number.isFinite(num) || num <= 0) return '0';
	return Number(num.toFixed(2)).toString();
};

const sanitizeDecimalInput = (raw) => {
	let clean = String(raw || '').replace(/[^0-9.]/g, '');
	const parts = clean.split('.');
	if (parts.length > 2) {
		clean = parts[0] + '.' + parts.slice(1).join('');
	}
	return clean;
};

const getTodayDDMMYYYY = () => {
	const now = new Date();
	const dd = String(now.getDate()).padStart(2, '0');
	const mm = String(now.getMonth() + 1).padStart(2, '0');
	const yyyy = now.getFullYear();
	return `${dd}-${mm}-${yyyy}`;
};

const parseDDMMYYYYDate = (str) => {
	if (!str) return null;
	const parts = String(str).trim().split(/[-/]/);
	if (parts.length !== 3) return null;
	const [p1, p2, p3] = parts.map((n) => parseInt(n, 10));
	if ([p1, p2, p3].some(Number.isNaN)) return null;
	if (String(parts[0]).length === 4) {
		return new Date(p1, p2 - 1, p3);
	}
	return new Date(p3, p2 - 1, p1);
};

const addDaysToDDMMYYYY = (str, daysToAdd) => {
	const dt = parseDDMMYYYYDate(str);
	if (!dt) return str || '';
	const next = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + daysToAdd);
	return `${String(next.getDate()).padStart(2, '0')}-${String(next.getMonth() + 1).padStart(2, '0')}-${next.getFullYear()}`;
};

const formatCurrency = (val) =>
	new Intl.NumberFormat('en-IN', {
		style: 'currency',
		currency: 'INR',
		minimumFractionDigits: 0,
		maximumFractionDigits: 2,
	}).format(Number(val) || 0);

const calcSTPartnerDailyInt = (principal, baseRatePerLakh) =>
	Number((((Number(principal) || 0) / 100000) * (Number(baseRatePerLakh) || 0)).toFixed(2));

const getSTLoanDailySummary = (loan) => {
	const baseRate =
		loan?.interest_per_lakh_per_day != null
			? Number(loan.interest_per_lakh_per_day)
			: Number(loan?.interest_per_day || 0);
	const priShare = Number(loan?.primary_account_share ?? loan?.primaryShare ?? 0);
	const totalPrincipal = Number(loan?.amount || 0);
	const priPrincipal = Number(
		loan?.primary_account_amount ?? ((totalPrincipal * priShare) / 100)
	);
	const secs = Array.isArray(loan?.secondaryAccounts) ? loan.secondaryAccounts : [];
	const priInt = calcSTPartnerDailyInt(priPrincipal, baseRate);
	const secIntSum = secs.reduce(
		(s, sa) => s + calcSTPartnerDailyInt(Number(sa.principal ?? sa.amount ?? 0), baseRate),
		0
	);
	const initialDailyTotal =
		totalPrincipal > 0 && baseRate > 0
			? calcSTPartnerDailyInt(totalPrincipal, baseRate)
			: Number((priInt + secIntSum).toFixed(2));
	const outPrin = Number(loan?.outstanding_principal ?? totalPrincipal);
	const currentDailyTotal =
		outPrin > 0 && baseRate > 0
			? calcSTPartnerDailyInt(outPrin, baseRate)
			: initialDailyTotal;
	return {
		ratePerLakh: baseRate,
		priInt,
		initialDailyTotal,
		currentDailyTotal,
	};
};

const getEffectiveSTLoanStatus = (loan) => {
	const rawStatus = loan?.status || 'Active';
	if (rawStatus === 'Rejected' || rawStatus === 'Pending') return rawStatus;

	const secs = Array.isArray(loan?.secondaryAccounts) ? loan.secondaryAccounts : [];
	if (secs.length === 0) return rawStatus;

	const payouts = Array.isArray(loan?.payouts) ? loan.payouts : [];
	const anyPayoutPendingConfirm = payouts.some((po) => po?.approvalStatus === 'PENDING');
	if (anyPayoutPendingConfirm) return 'Pending';

	if (Number(loan?.total_payout_pending || 0) > 0.5) return 'Pending';

	const secSummary = Array.isArray(loan?.secondaryPayoutSummary) ? loan.secondaryPayoutSummary : [];
	if (secSummary.some((s) => Number(s?.pendingTotal || 0) > 0.5 || Number(s?.pendingConfirmationCount || 0) > 0)) {
		return 'Pending';
	}

	const payments = Array.isArray(loan?.payments) ? loan.payments : [];
	if (payments.length > 0) {
		const secPctSum = secs.reduce((s, sa) => s + Number(sa.percentage ?? sa.share ?? 0), 0);
		let dueTotal = 0;
		payments.forEach((p) => {
			const bd = Array.isArray(p?.secondaryBreakdown) ? p.secondaryBreakdown : [];
			if (bd.length > 0) {
				dueTotal += bd.reduce(
					(s, b) => s + Number(b?.principalShare || 0) + Number(b?.interestShare || 0),
					0
				);
			} else {
				const pAmt = Number(p?.principalPaid || 0) + Number(p?.interestAmount || 0);
				dueTotal += (pAmt * secPctSum) / 100;
			}
		});
		const sentTotal = payouts
			.filter((po) => po?.approvalStatus !== 'REJECTED')
			.reduce((s, po) => s + Number(po?.payoutAmount || 0), 0);
		if (dueTotal - sentTotal > 0.5) return 'Pending';
	}

	return rawStatus;
};

const exportSTLoansToExcel = (loans, fileName = 'Joint_Loan_ST_Report.xlsx') => {
	const rows = loans.map((l, idx) => {
		const dailySummary = getSTLoanDailySummary(l);
		return {
			'#': idx + 1,
			'Loan ID': l.loan_ref_id || l.id,
			'Loan Date': formatLoanDate(l.loan_date),
			'Client Name': l.client_account_name || '-',
			'Follower Name': l.follower || l.follower_name || '-',
			'Primary Lender': l.primaryAccountName || l.primary || '-',
			'Primary Principal (₹)': Number(l.primary_account_amount || 0),
			'Primary Share %': `${l.primaryShare || 0}%`,
			'Secondary Lenders': (l.secondaryAccounts || [])
				.map((s) => `${s.accountName} (${s.share}%)`)
				.join(', '),
			'Total Principal (₹)': Number(l.amount || 0),
			'Rate / ₹1L / Day (₹)': dailySummary.ratePerLakh,
			'Interest / Day (₹)': dailySummary.initialDailyTotal,
			'Days Elapsed': Number(l.days_elapsed || 0),
			'Accrued Interest (₹)': Number(l.accrued_interest || 0),
			'Interest Paid (₹)': Number(l.total_interest_paid || 0),
			'Principal Paid (₹)': Number(l.total_principal_paid || 0),
			'Outstanding Principal (₹)': Number(l.outstanding_principal ?? l.amount ?? 0),
			'Status': l.status || 'Active',
		};
	});
	const ws = XLSX.utils.json_to_sheet(rows);
	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, ws, 'Joint Loan ST');
	XLSX.writeFile(wb, fileName);
};

const getSTApprovalFlags = (loan, accountObjects = []) => {
	const apStatus = (loan?.approval_status || 'PENDING_SECONDARY').toUpperCase();
	const secReq = checkLoanSecondaryRequiresApproval(loan, accountObjects);
	const isPendingSecondary = apStatus === 'PENDING_SECONDARY' && secReq;
	const isPendingAdmin =
		apStatus === 'PENDING_ADMIN' ||
		apStatus === 'VERIFIED' ||
		(apStatus === 'PENDING_SECONDARY' && !secReq);
	const isRejected = apStatus === 'REJECTED' || loan?.status === 'Rejected';
	const isFinallyApproved = apStatus === 'APPROVED' || apStatus === 'CLOSED';
	return { apStatus, secReq, isPendingSecondary, isPendingAdmin, isRejected, isFinallyApproved };
};

// ─────────────────────────────────────────────────────────────────────────────
// JointLoanSTDetailsPage: Full-page detail servicing & daily interest tracking
// ─────────────────────────────────────────────────────────────────────────────
function JointLoanSTDetailsPage({
	loan,
	onBack,
	onUpdateLoan,
	onDeleteLoan,
	userPermissions,
	isSecondaryLoan,
	currentUser,
	availableAccountObjects = [],
}) {
	const [activeTab, setActiveTab] = useState('collections'); // 'collections' | 'accounts' | 'history'
	const [isSubmittingApproval, setIsSubmittingApproval] = useState(false);
	const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
	const [rejectReason, setRejectReason] = useState('');
	const [actionFeedback, setActionFeedback] = useState(null);

	// Collection modal state
	const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
	const [collectionType, setCollectionType] = useState('both'); // 'principal_only' | 'interest_only' | 'both'
	const [paymentDate, setPaymentDate] = useState(getTodayDDMMYYYY);
	const [fromDate, setFromDate] = useState(loan.loan_date || getTodayDDMMYYYY());
	const [toDate, setToDate] = useState(getTodayDDMMYYYY);
	const [daysCount, setDaysCount] = useState(String(loan.days_elapsed || 0));
	const [interestPaidInput, setInterestPaidInput] = useState('');
	const [primaryInterestPaidInput, setPrimaryInterestPaidInput] = useState('');
	const [secondaryInterestPaidInputs, setSecondaryInterestPaidInputs] = useState({});
	const [principalPaidInput, setPrincipalPaidInput] = useState('');
	const [primaryPrincipalPaidInput, setPrimaryPrincipalPaidInput] = useState('');
	const [secondaryPrincipalPaidInputs, setSecondaryPrincipalPaidInputs] = useState({});
	const [payoutDateInput, setPayoutDateInput] = useState('');
	const [paymentRemarks, setPaymentRemarks] = useState('');
	const [tdsInput, setTdsInput] = useState('');
	const [includeLoanDate, setIncludeLoanDate] = useState(false);
	const [closeOnSettle, setCloseOnSettle] = useState(false);
	const [isSavingPayment, setIsSavingPayment] = useState(false);
	const [paymentError, setPaymentError] = useState('');

	// Primary -> Secondary Payout modal state
	const [isPayoutModalOpen, setIsPayoutModalOpen] = useState(false);
	const [editingPayoutObj, setEditingPayoutObj] = useState(null);
	const [payoutTargetAccount, setPayoutTargetAccount] = useState('');
	const [payoutLinkedPaymentId, setPayoutLinkedPaymentId] = useState(null);
	const [payoutModalDate, setPayoutModalDate] = useState(getTodayDDMMYYYY);
	const [payoutModalPrincipal, setPayoutModalPrincipal] = useState('');
	const [payoutModalInterest, setPayoutModalInterest] = useState('');
	const [payoutModalTotal, setPayoutModalTotal] = useState('');
	const [payoutModalRemarks, setPayoutModalRemarks] = useState('');
	const [payoutShareMeta, setPayoutShareMeta] = useState(null);
	const [payoutPartnerRows, setPayoutPartnerRows] = useState([]);
	const [isSavingPayout, setIsSavingPayout] = useState(false);
	const [payoutError, setPayoutError] = useState('');

	// Stop background scrolling when details modals are open
	useEffect(() => {
		const isAnyModalOpen = isPaymentModalOpen || isRejectModalOpen || isPayoutModalOpen;
		if (!isAnyModalOpen) return undefined;

		const originalBodyOverflow = document.body.style.overflow;
		const originalHtmlOverflow = document.documentElement.style.overflow;
		document.body.style.overflow = 'hidden';
		document.documentElement.style.overflow = 'hidden';

		const handleKeyDown = (e) => {
			if (e.key === 'Escape') {
				if (isPayoutModalOpen && !isSavingPayout) {
					setIsPayoutModalOpen(false);
				} else if (isPaymentModalOpen && !isSavingPayment) {
					setIsPaymentModalOpen(false);
				} else if (isRejectModalOpen && !isSubmittingApproval) {
					setIsRejectModalOpen(false);
				}
			}
		};
		window.addEventListener('keydown', handleKeyDown);
		return () => {
			document.body.style.overflow = originalBodyOverflow;
			document.documentElement.style.overflow = originalHtmlOverflow;
			window.removeEventListener('keydown', handleKeyDown);
		};
	}, [
		isPaymentModalOpen,
		isSavingPayment,
		isRejectModalOpen,
		isSubmittingApproval,
		isPayoutModalOpen,
		isSavingPayout,
	]);

	const { isPendingSecondary, isPendingAdmin, isRejected, isFinallyApproved } = getSTApprovalFlags(
		loan,
		availableAccountObjects
	);

	const isUserSecManager = checkUserHasPrimaryAccessForLoanSecondary(
		currentUser,
		loan,
		availableAccountObjects
	);
	const isCreator = Boolean(
		currentUser &&
			loan.requester_name &&
			String(loan.requester_name).trim().toLowerCase() ===
				String(currentUser.name || currentUser.employee_code || '').trim().toLowerCase()
	);

	const canEditFacility =
		isFinallyApproved &&
		(Boolean(userPermissions?.isAdmin) ||
			checkLoanMatchesUserPrimary(loan, userPermissions?.primary, availableAccountObjects));

	const notifyFeedback = (msg) => {
		setActionFeedback(msg);
		setTimeout(() => setActionFeedback(null), 3500);
	};

	const emitLoanEvents = () => {
		try {
			window.dispatchEvent(new CustomEvent('loanDesk_notifications_updated'));
			window.dispatchEvent(new CustomEvent('loanDesk_loans_updated'));
			window.dispatchEvent(new Event('loan_updated'));
		} catch (e) {}
	};

	const handleSecondaryApprove = async () => {
		if (isSubmittingApproval) return;
		setIsSubmittingApproval(true);
		try {
			const res = await api.approveJointLoanSTSecondary(loan.db_id || loan.id, {
				userName: currentUser?.name || 'Secondary Manager',
				userCode: currentUser?.employee_code || '',
			});
			if (res?.loan) onUpdateLoan(res.loan);
			notifyFeedback('Secondary approval granted. Sent to Admin.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Approval failed');
		} finally {
			setIsSubmittingApproval(false);
		}
	};

	const handleAdminApprove = async () => {
		if (isSubmittingApproval) return;
		setIsSubmittingApproval(true);
		try {
			const res = await api.approveJointLoanSTAdmin(loan.db_id || loan.id, {
				userName: currentUser?.name || 'Administrator',
				userCode: currentUser?.employee_code || '',
			});
			if (res?.loan) onUpdateLoan(res.loan);
			notifyFeedback('Facility authorized and activated.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Final approval failed');
		} finally {
			setIsSubmittingApproval(false);
		}
	};

	const handleRejectLoan = async () => {
		if (isSubmittingApproval || !rejectReason.trim()) return;
		setIsSubmittingApproval(true);
		try {
			const res = await api.rejectJointLoanST(loan.db_id || loan.id, {
				reason: rejectReason.trim(),
				userName: currentUser?.name || 'Reviewer',
				userRole: userPermissions?.isAdmin ? 'admin' : 'manager',
			});
			if (res?.loan) onUpdateLoan(res.loan);
			setIsRejectModalOpen(false);
			setRejectReason('');
			notifyFeedback('Facility rejected.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Reject failed');
		} finally {
			setIsSubmittingApproval(false);
		}
	};

	const dailySummary = useMemo(() => getSTLoanDailySummary(loan), [loan]);

	const minCollectionDateInfo = useMemo(() => {
		let bestStr = loan.loan_date || '';
		let bestDt = bestStr ? parseDDMMYYYYDate(bestStr) : null;
		let bestLabel = 'loan date';

		(loan.payments || []).forEach((p) => {
			const pStr = p?.paymentDate || '';
			const pDt = pStr ? parseDDMMYYYYDate(pStr) : null;
			if (pDt && (!bestDt || pDt > bestDt)) {
				bestDt = pDt;
				bestStr = pStr;
				bestLabel = 'previous collection date';
			}
		});

		return {
			minDate: bestDt ? bestStr : '',
			minLabel: bestLabel,
		};
	}, [loan.loan_date, loan.payments]);

	const getInterestSharePcts = () => {
		const actTotal = Number(scheduleData?.activePrincipal || 0);
		const secPctsRaw = secAccounts.map((sa, idx) => {
			if (actTotal > 0 && scheduleData?.secSummaries?.[idx]) {
				return Number(((Number(scheduleData.secSummaries[idx].activePrincipal || 0) / actTotal) * 100).toFixed(4));
			}
			return Number(sa.sharePct || 0);
		});
		const secPctSum = secPctsRaw.reduce((s, v) => s + v, 0);
		const priPctRaw = Math.max(0, Number((100 - secPctSum).toFixed(4)));
		return {
			priPct: Number(formatPct(priPctRaw)),
			secPctsRaw,
			secPctsDisplay: secPctsRaw.map((v) => Number(formatPct(v))),
		};
	};

	const buildPartnerSplitByPct = (rawTotalStr, secPctPairs) => {
		const total = parseCleanNumber(rawTotalStr);
		if (!rawTotalStr || total <= 0) {
			return { priStr: '', secMap: {} };
		}
		const secMap = {};
		let secSum = 0;
		secPctPairs.forEach(([accName, pct]) => {
			const val = Number(((total * Number(pct || 0)) / 100).toFixed(2));
			secSum += val;
			secMap[accName] = val > 0 ? formatIndianNumber(String(val)) : '0';
		});
		const priVal = Math.max(0, Number((total - secSum).toFixed(2)));
		return {
			priStr: priVal > 0 ? formatIndianNumber(String(priVal)) : '0',
			secMap,
		};
	};

	const applyPrincipalSplitByShare = (rawTotalStr) => {
		const { priStr, secMap } = buildPartnerSplitByPct(
			rawTotalStr,
			secAccounts.map((sa) => [sa.accountName, sa.sharePct])
		);
		setPrimaryPrincipalPaidInput(priStr);
		setSecondaryPrincipalPaidInputs(secMap);
	};

	const applyInterestSplitByShare = (rawTotalStr) => {
		const { secPctsRaw } = getInterestSharePcts();
		const { priStr, secMap } = buildPartnerSplitByPct(
			rawTotalStr,
			secAccounts.map((sa, idx) => [sa.accountName, secPctsRaw[idx] ?? sa.sharePct])
		);
		setPrimaryInterestPaidInput(priStr);
		setSecondaryInterestPaidInputs(secMap);
	};

	const recomputeSplitTotal = (priRaw, secMap) => {
		const priVal = parseCleanNumber(priRaw);
		const secSum = secAccounts.reduce((s, sa) => s + parseCleanNumber(secMap[sa.accountName]), 0);
		const nextTotal = Number((priVal + secSum).toFixed(2));
		return nextTotal > 0 ? formatIndianNumber(String(nextTotal)) : '';
	};

	const hasPriorInterestPeriod = useMemo(
		() =>
			(loan.payments || []).some(
				(p) => Number(p.interestAmount || 0) > 0 || Boolean(parseDDMMYYYYDate(p.toDate))
			),
		[loan.payments]
	);

	const openPaymentModal = (prefillDate = null, { isCloseFlow = false } = {}) => {
		const targetDateStr = typeof prefillDate === 'string' && prefillDate ? prefillDate : '';
		const payments = loan.payments || [];
		const lastPaidPeriod = [...payments]
			.reverse()
			.find((p) => Number(p.interestAmount || 0) > 0 || Boolean(parseDDMMYYYYDate(p.toDate)));
		const prevEndStr = lastPaidPeriod ? (lastPaidPeriod.toDate || lastPaidPeriod.paymentDate || '') : '';
		const prevEndDt = prevEndStr ? parseDDMMYYYYDate(prevEndStr) : null;
		const endStr = targetDateStr || getTodayDDMMYYYY();
		const endDt = parseDDMMYYYYDate(endStr);
		const hasPrevPeriod = Boolean(prevEndDt);
		const isNextStageAfterPrev = !targetDateStr && hasPrevPeriod && endDt && endDt > prevEndDt;
		const startStr = targetDateStr
			? targetDateStr
			: isNextStageAfterPrev
				? addDaysToDDMMYYYY(prevEndStr, 1)
				: prevEndStr || loan.loan_date || getTodayDDMMYYYY();
		const d1 = parseDDMMYYYYDate(startStr);
		const d2 = endDt;
		const initialIncludeLoan = false;
		const diff = targetDateStr
			? 1
			: d1 && d2
				? d2 >= d1
					? Math.round((d2 - d1) / (1000 * 60 * 60 * 24)) +
						(isNextStageAfterPrev || (!hasPrevPeriod && initialIncludeLoan) ? 1 : 0)
					: 0
				: Number(loan.days_elapsed || 0);
		const suggestedInt = Math.round(diff * dailySummary.currentDailyTotal);
		const suggestedStr = suggestedInt > 0 ? String(suggestedInt) : '';

		const minDt = minCollectionDateInfo.minDate
			? parseDDMMYYYYDate(minCollectionDateInfo.minDate)
			: null;
		const initialPayDate =
			endDt && minDt && endDt < minDt ? minCollectionDateInfo.minDate : endStr;

		setCollectionType('both');
		setIncludeLoanDate(initialIncludeLoan);
		setPaymentDate(initialPayDate);
		setFromDate(startStr);
		setToDate(endStr);
		setDaysCount(String(diff));
		setInterestPaidInput(suggestedInt > 0 ? formatIndianNumber(suggestedStr) : '');
		applyInterestSplitByShare(suggestedStr);
		if (isCloseFlow && maxBalancePrincipal > 0) {
			const prinStr = String(maxBalancePrincipal);
			setPrincipalPaidInput(formatIndianNumber(prinStr));
			applyPrincipalSplitByShare(prinStr);
		} else {
			setPrincipalPaidInput('');
			setPrimaryPrincipalPaidInput('');
			setSecondaryPrincipalPaidInputs({});
		}
		setPayoutDateInput('');
		setTdsInput('');
		setPaymentRemarks('');
		setCloseOnSettle(Boolean(isCloseFlow));
		setPaymentError('');
		setIsPaymentModalOpen(true);
	};

	const clampSplitValue = (rawVal, maxTotal, otherSum) => {
		const cleaned = sanitizeDecimalInput(rawVal);
		if (!cleaned) return '';
		const maxAllowed = Math.max(0, Number((maxTotal - otherSum).toFixed(2)));
		const num = parseCleanNumber(cleaned);
		return num > maxAllowed ? String(maxAllowed) : cleaned;
	};

	const handleTotalPrincipalPaidChange = (rawVal) => {
		const cleaned = clampSplitValue(rawVal, maxBalancePrincipal, 0);
		setPrincipalPaidInput(formatIndianNumber(cleaned));
		applyPrincipalSplitByShare(cleaned);
	};

	const handlePrimaryPrincipalPaidChange = (rawVal) => {
		const secSum = secAccounts.reduce(
			(s, sa) => s + parseCleanNumber(secondaryPrincipalPaidInputs[sa.accountName]),
			0
		);
		const cleaned = clampSplitValue(rawVal, maxBalancePrincipal, secSum);
		setPrimaryPrincipalPaidInput(formatIndianNumber(cleaned));
		setPrincipalPaidInput(recomputeSplitTotal(cleaned, secondaryPrincipalPaidInputs));
	};

	const handleSecondaryPrincipalPaidChange = (accountName, rawVal) => {
		const otherSum =
			parseCleanNumber(primaryPrincipalPaidInput) +
			secAccounts.reduce(
				(s, sa) =>
					sa.accountName === accountName
						? s
						: s + parseCleanNumber(secondaryPrincipalPaidInputs[sa.accountName]),
				0
			);
		const cleaned = clampSplitValue(rawVal, maxBalancePrincipal, otherSum);
		const nextMap = {
			...secondaryPrincipalPaidInputs,
			[accountName]: formatIndianNumber(cleaned),
		};
		setSecondaryPrincipalPaidInputs(nextMap);
		setPrincipalPaidInput(recomputeSplitTotal(primaryPrincipalPaidInput, nextMap));
	};

	const handleTotalInterestPaidChange = (rawVal) => {
		const cleaned = clampSplitValue(rawVal, maxBalanceInterest, 0);
		setInterestPaidInput(formatIndianNumber(cleaned));
		applyInterestSplitByShare(cleaned);
	};

	const handlePrimaryInterestPaidChange = (rawVal) => {
		const secSum = secAccounts.reduce(
			(s, sa) => s + parseCleanNumber(secondaryInterestPaidInputs[sa.accountName]),
			0
		);
		const cleaned = clampSplitValue(rawVal, maxBalanceInterest, secSum);
		setPrimaryInterestPaidInput(formatIndianNumber(cleaned));
		setInterestPaidInput(recomputeSplitTotal(cleaned, secondaryInterestPaidInputs));
	};

	const handleSecondaryInterestPaidChange = (accountName, rawVal) => {
		const otherSum =
			parseCleanNumber(primaryInterestPaidInput) +
			secAccounts.reduce(
				(s, sa) =>
					sa.accountName === accountName
						? s
						: s + parseCleanNumber(secondaryInterestPaidInputs[sa.accountName]),
				0
			);
		const cleaned = clampSplitValue(rawVal, maxBalanceInterest, otherSum);
		const nextMap = {
			...secondaryInterestPaidInputs,
			[accountName]: formatIndianNumber(cleaned),
		};
		setSecondaryInterestPaidInputs(nextMap);
		setInterestPaidInput(recomputeSplitTotal(primaryInterestPaidInput, nextMap));
	};

	const syncSuggestedInterestForDays = (diffVal, modeOverride = null) => {
		const activeMode = modeOverride || collectionType;
		if (activeMode === 'principal_only') return;
		const d = Number(diffVal) || 0;
		const suggested = Math.round(d * dailySummary.currentDailyTotal);
		setInterestPaidInput(suggested > 0 ? formatIndianNumber(String(suggested)) : '0');
		applyInterestSplitByShare(suggested > 0 ? String(suggested) : '');
	};

	const handleCollectionTypeChange = (nextType) => {
		setCollectionType(nextType);
		setPaymentError('');
		if (nextType === 'principal_only') {
			setInterestPaidInput('');
			setPrimaryInterestPaidInput('');
			setSecondaryInterestPaidInputs({});
		} else if (nextType === 'interest_only') {
			setPrincipalPaidInput('');
			setPrimaryPrincipalPaidInput('');
			setSecondaryPrincipalPaidInputs({});
			if (parseCleanNumber(interestPaidInput) <= 0) {
				syncSuggestedInterestForDays(parseInt(daysCount || '0', 10) || 0, nextType);
			}
		} else {
			if (parseCleanNumber(interestPaidInput) <= 0) {
				syncSuggestedInterestForDays(parseInt(daysCount || '0', 10) || 0, nextType);
			}
		}
	};

	const recalculatePeriodDays = (nextFrom, nextTo, includeLoanOverride = null) => {
		const d1 = parseDDMMYYYYDate(nextFrom);
		const d2 = parseDDMMYYYYDate(nextTo);
		if (d1 && d2) {
			const incLoan = includeLoanOverride !== null ? includeLoanOverride : includeLoanDate;
			const addInclusiveDay = hasPriorInterestPeriod || incLoan;
			const diff =
				d2 >= d1
					? Math.round((d2 - d1) / (1000 * 60 * 60 * 24)) + (addInclusiveDay ? 1 : 0)
					: 0;
			setDaysCount(String(diff));
			syncSuggestedInterestForDays(diff);
		}
	};

	const handleToggleCloseOnSettle = (checked) => {
		setCloseOnSettle(checked);
		if (checked) {
			setCollectionType('both');
			if (parseCleanNumber(principalPaidInput) <= 0 && maxBalancePrincipal > 0) {
				const prinStr = String(maxBalancePrincipal);
				setPrincipalPaidInput(formatIndianNumber(prinStr));
				applyPrincipalSplitByShare(prinStr);
			}
			syncSuggestedInterestForDays(parseInt(daysCount || '0', 10) || 0, 'both');
		}
	};

	const handleSubmitPayment = async (e) => {
		e.preventDefault();
		setPaymentError('');
		const payDt = parseDDMMYYYYDate(paymentDate);
		if (!payDt) {
			setPaymentError('Enter a valid Collection Date (dd-mm-yyyy).');
			return;
		}
		const minPayDt = minCollectionDateInfo.minDate
			? parseDDMMYYYYDate(minCollectionDateInfo.minDate)
			: null;
		if (minPayDt && payDt < minPayDt) {
			setPaymentError(
				`Collection Date cannot be earlier than ${minCollectionDateInfo.minLabel} (${minCollectionDateInfo.minDate}).`
			);
			return;
		}
		const includeInterest = collectionType !== 'principal_only';
		const includePrincipal = collectionType !== 'interest_only';

		const intAmt = includeInterest ? parseCleanNumber(interestPaidInput) : 0;
		const prinAmt = includePrincipal ? parseCleanNumber(principalPaidInput) : 0;
		const splitTotal = 0;
		const splitIntTotal = 0;
		const priPrinAmt = 0;
		const priIntAmt = 0;
		const secPrinBreakdown = [];
		const secIntBreakdown = [];

		if (collectionType === 'principal_only' && prinAmt <= 0) {
			setPaymentError('Enter Principal Paid amount.');
			return;
		}
		if (collectionType === 'interest_only' && intAmt <= 0) {
			setPaymentError('Enter Interest Paid amount.');
			return;
		}
		if (intAmt + prinAmt <= 0) {
			setPaymentError('Enter Interest Paid or Principal Paid amount.');
			return;
		}
		if (includePrincipal && prinAmt > maxBalancePrincipal + 0.01) {
			setPaymentError(
				`Principal Paid cannot exceed Balance Principal (${formatCurrency(maxBalancePrincipal)}).`
			);
			return;
		}
		if (includeInterest && intAmt > maxBalanceInterest + 0.01) {
			setPaymentError(
				`Interest Paid cannot exceed Balance Interest (${formatCurrency(maxBalanceInterest)}).`
			);
			return;
		}
		setIsSavingPayment(true);
		try {
			const payload = {
				paymentDate,
				fromDate: includeInterest ? fromDate : '',
				toDate: includeInterest ? toDate : '',
				daysCount: includeInterest ? (parseInt(daysCount || '0', 10) || 0) : 0,
				interestAmount: intAmt,
				principalPaid: prinAmt,
				tdsAmount: closeOnSettle ? parseCleanNumber(tdsInput) : 0,
				payoutDate: '',
				remarks: paymentRemarks.trim(),
				closeLoan: closeOnSettle,
				userRole: userPermissions?.isAdmin ? 'admin' : 'primary',
				is_super_admin: Boolean(userPermissions?.isAdmin),
				createdBy: currentUser?.name || currentUser?.employee_code || 'User',
			};
			if (prinAmt > 0) {
				payload.primaryPrincipalPaid =
					splitTotal > 0
						? priPrinAmt
						: Number(((prinAmt * primarySharePct) / 100).toFixed(2));
				payload.secondaryPrincipalBreakdown =
					splitTotal > 0
						? secPrinBreakdown
						: secAccounts.map((sa) => ({
								accountName: sa.accountName,
								amount: Number(((prinAmt * sa.sharePct) / 100).toFixed(2)),
							}));
			}
			if (intAmt > 0) {
				const { priPct, secPctsRaw } = getInterestSharePcts();
				payload.primaryInterestPaid =
					splitIntTotal > 0
						? priIntAmt
						: Number(((intAmt * priPct) / 100).toFixed(2));
				payload.secondaryInterestBreakdown =
					splitIntTotal > 0
						? secIntBreakdown
						: secAccounts.map((sa, idx) => ({
								accountName: sa.accountName,
								amount: Number(((intAmt * (secPctsRaw[idx] ?? sa.sharePct)) / 100).toFixed(2)),
							}));
			}
			const res = await api.addJointLoanSTPayment(loan.db_id || loan.id, payload);
			if (res?.loan) onUpdateLoan(res.loan);
			setIsPaymentModalOpen(false);
			notifyFeedback('Collection recorded successfully.');
			emitLoanEvents();
		} catch (err) {
			setPaymentError(err.message || 'Failed to record collection.');
		} finally {
			setIsSavingPayment(false);
		}
	};

	const handleDeletePayment = async (paymentId) => {
		try {
			const res = await api.deleteJointLoanSTPayment(loan.db_id || loan.id, paymentId);
			if (res?.loan) onUpdateLoan(res.loan);
			notifyFeedback('Collection entry removed.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Failed to remove entry.');
		}
	};

	const formatPayoutField = (val) => {
		const num = Math.max(0, Number(Number(val || 0).toFixed(2)));
		return num > 0 ? formatIndianNumber(String(num)) : '0';
	};

	const updatePayoutPartnerRow = (accountName, field, rawVal) => {
		const clean = sanitizeDecimalInput(rawVal);
		const formatted = clean ? formatIndianNumber(clean) : '';
		setPayoutPartnerRows((prev) =>
			prev.map((row) => {
				if (row.accountName !== accountName) return row;
				if (field === 'principal') {
					const sum = parseCleanNumber(clean) + parseCleanNumber(row.interestInput);
					return {
						...row,
						principalInput: formatted,
						totalInput: sum > 0 ? formatIndianNumber(String(Number(sum.toFixed(2)))) : '',
					};
				}
				if (field === 'interest') {
					const sum = parseCleanNumber(row.principalInput) + parseCleanNumber(clean);
					return {
						...row,
						interestInput: formatted,
						totalInput: sum > 0 ? formatIndianNumber(String(Number(sum.toFixed(2)))) : '',
					};
				}
				// total
				return {
					...row,
					totalInput: formatted,
					interestInput: parseCleanNumber(row.principalInput) === 0 ? formatted : row.interestInput,
				};
			})
		);
	};

	const applyPartnerRowAmounts = (accountName, prinVal, intVal) => {
		const pNum = Math.max(0, Number(Number(prinVal || 0).toFixed(2)));
		const iNum = Math.max(0, Number(Number(intVal || 0).toFixed(2)));
		const totNum = Number((pNum + iNum).toFixed(2));
		setPayoutPartnerRows((prev) =>
			prev.map((row) =>
				row.accountName === accountName
					? {
							...row,
							principalInput: formatPayoutField(pNum),
							interestInput: formatPayoutField(iNum),
							totalInput: totNum > 0 ? formatIndianNumber(String(totNum)) : '',
						}
					: row
			)
		);
	};

	const openPayoutModal = ({ prefillAccount = '', linkedPayment = null, existingPayout = null } = {}) => {
		setPayoutError('');
		const resolveTargetSec = (accName) =>
			secAccounts.findIndex(
				(sa) => (sa.accountName || '').trim().toLowerCase() === (accName || '').trim().toLowerCase()
			);

		if (existingPayout) {
			const accName = existingPayout.secondaryAccountName || secAccounts[0]?.accountName || '';
			const secIdx = resolveTargetSec(accName);
			const secAcc = secIdx >= 0 ? secAccounts[secIdx] : secAccounts[0];
			const matchedRow = existingPayout.paymentId
				? scheduleData.rows.find((r) => r.type === 'paid' && r.payment?.id === existingPayout.paymentId)
				: null;
			const sharePrin = matchedRow && secIdx >= 0 ? Number(matchedRow.secPrinShares?.[secIdx] || 0) : 0;
			const shareInt = matchedRow && secIdx >= 0 ? Number(matchedRow.secInterests?.[secIdx] || 0) : 0;
			const pAmt = Number(existingPayout.principalAmount || 0);
			const iAmt = Number(existingPayout.interestAmount || 0);
			const tAmt = Number(existingPayout.payoutAmount || 0) || Number((pAmt + iAmt).toFixed(2));
			setEditingPayoutObj(existingPayout);
			setPayoutTargetAccount(accName);
			setPayoutLinkedPaymentId(existingPayout.paymentId || null);
			setPayoutModalDate(existingPayout.payoutDate || getTodayDDMMYYYY());
			setPayoutPartnerRows([
				{
					accountName: accName,
					tag: secAcc?.tag || accName.slice(0, 3).toUpperCase(),
					sharePct: secAcc?.sharePct || 0,
					sharePrin,
					shareInt,
					remPrin: 0,
					remInt: 0,
					alreadySentAmt: 0,
					principalInput: formatPayoutField(pAmt),
					interestInput: formatPayoutField(iAmt),
					totalInput: tAmt > 0 ? formatIndianNumber(String(tAmt)) : '',
				},
			]);
			setPayoutModalRemarks(existingPayout.remarks || '');
			setIsPayoutModalOpen(true);
			return;
		}

		setEditingPayoutObj(null);
		setPayoutLinkedPaymentId(linkedPayment?.id || null);
		setPayoutTargetAccount(prefillAccount || secAccounts[0]?.accountName || '');

		const targetList =
			prefillAccount && secAccounts.some((sa) => (sa.accountName || '').trim().toLowerCase() === prefillAccount.trim().toLowerCase())
				? secAccounts.filter((sa) => (sa.accountName || '').trim().toLowerCase() === prefillAccount.trim().toLowerCase())
				: secAccounts;

		const rows = targetList.map((sa) => {
			const secIdx = resolveTargetSec(sa.accountName);
			let sugPrin = 0;
			let sugInt = 0;
			let sharePrin = 0;
			let shareInt = 0;
			let remPrin = 0;
			let remInt = 0;
			let alreadySentAmt = 0;

			if (linkedPayment) {
				const matchedRow = scheduleData.rows.find(
					(r) => r.type === 'paid' && r.payment?.id === linkedPayment.id
				);
				const bd = (linkedPayment.secondaryBreakdown || []).find(
					(b) => (b.accountName || '').trim().toLowerCase() === (sa.accountName || '').trim().toLowerCase()
				);
				const sentForPayment = payoutsList.filter(
					(po) =>
						po.paymentId === linkedPayment.id &&
						(po.secondaryAccountName || '').trim().toLowerCase() ===
							(bd?.accountName || sa.accountName || '').trim().toLowerCase() &&
						po.approvalStatus !== 'REJECTED'
				);
				alreadySentAmt = sentForPayment.reduce((s, po) => s + Number(po.payoutAmount || 0), 0);
				sharePrin =
					matchedRow && secIdx >= 0 && Array.isArray(matchedRow.secPrinShares)
						? Number(matchedRow.secPrinShares[secIdx] || 0)
						: Number(bd?.principalShare || 0);
				shareInt =
					matchedRow && secIdx >= 0 && Array.isArray(matchedRow.secInterests)
						? Number(matchedRow.secInterests[secIdx] || 0)
						: Number(bd?.interestShare || 0);
				const rem = Math.max(0, Number((sharePrin + shareInt - alreadySentAmt).toFixed(2)));
				if (alreadySentAmt > 0) {
					const sentInt = sentForPayment.reduce((s, po) => s + Number(po.interestAmount || 0), 0);
					const sentPrin = sentForPayment.reduce((s, po) => s + Number(po.principalAmount || 0), 0);
					remInt = Math.max(0, Number((shareInt - sentInt).toFixed(2)));
					remPrin = Math.max(0, Number((rem - remInt).toFixed(2)));
					if (remPrin + remInt <= 0) {
						remPrin = Math.max(0, Number((sharePrin - sentPrin).toFixed(2)));
					}
				}
				sugPrin = alreadySentAmt > 0 && remPrin + remInt > 0 ? remPrin : sharePrin;
				sugInt = alreadySentAmt > 0 && remPrin + remInt > 0 ? remInt : shareInt;
			} else {
				const summaryItem = payoutSummaryList.find(
					(x) => (x.accountName || '').trim().toLowerCase() === (sa.accountName || '').trim().toLowerCase()
				);
				if (summaryItem) {
					sharePrin = Number(summaryItem.duePrincipal || 0);
					shareInt = Number(summaryItem.dueInterest || 0);
					alreadySentAmt = Number(summaryItem.sentTotal || 0);
					remPrin = Math.max(0, Number((sharePrin - (summaryItem.sentPrincipal || 0)).toFixed(2)));
					remInt = Math.max(0, Number((shareInt - (summaryItem.sentInterest || 0)).toFixed(2)));
					sugPrin = alreadySentAmt > 0 && remPrin + remInt > 0 ? remPrin : sharePrin;
					sugInt = alreadySentAmt > 0 && remPrin + remInt > 0 ? remInt : shareInt;
				}
			}

			const totSug = Number((sugPrin + sugInt).toFixed(2));
			return {
				accountName: sa.accountName,
				tag: sa.tag || '',
				sharePct: sa.sharePct || 0,
				sharePrin,
				shareInt,
				remPrin,
				remInt,
				alreadySentAmt,
				principalInput: formatPayoutField(sugPrin),
				interestInput: formatPayoutField(sugInt),
				totalInput: totSug > 0 ? formatIndianNumber(String(totSug)) : '',
			};
		});

		setPayoutModalDate(linkedPayment ? (linkedPayment.paymentDate || getTodayDDMMYYYY()) : getTodayDDMMYYYY());
		setPayoutPartnerRows(rows);
		setPayoutModalRemarks('');
		setIsPayoutModalOpen(true);
	};

	const payoutMinDateInfo = useMemo(() => {
		const linkedPmt = payoutLinkedPaymentId
			? (Array.isArray(loan.payments) ? loan.payments : []).find(
					(p) => p.id === payoutLinkedPaymentId
				)
			: null;
		if (linkedPmt?.paymentDate) {
			return { minDate: linkedPmt.paymentDate, minLabel: 'collection date' };
		}
		return { minDate: loan.loan_date || '', minLabel: 'loan date' };
	}, [payoutLinkedPaymentId, loan.payments, loan.loan_date]);

	const handleSubmitPayout = async (e) => {
		e.preventDefault();
		setPayoutError('');
		const payoutDt = parseDDMMYYYYDate(payoutModalDate.trim());
		if (!payoutDt) {
			setPayoutError('Enter a valid Payout Date (dd-mm-yyyy).');
			return;
		}
		const minPayoutDt = payoutMinDateInfo.minDate
			? parseDDMMYYYYDate(payoutMinDateInfo.minDate)
			: null;
		if (minPayoutDt && payoutDt < minPayoutDt) {
			setPayoutError(
				`Payout Date cannot be earlier than ${payoutMinDateInfo.minLabel} (${payoutMinDateInfo.minDate}).`
			);
			return;
		}

		const rowsToSubmit = payoutPartnerRows
			.map((row) => {
				const prinAmt = parseCleanNumber(row.principalInput);
				const intAmt = parseCleanNumber(row.interestInput);
				const totalAmt = parseCleanNumber(row.totalInput) || Number((prinAmt + intAmt).toFixed(2));
				return { ...row, prinAmt, intAmt, totalAmt };
			})
			.filter((row) => row.totalAmt > 0);

		if (rowsToSubmit.length === 0) {
			setPayoutError('Enter Payout Amount greater than 0 for at least one secondary partner.');
			return;
		}

		setIsSavingPayout(true);
		try {
			let latestLoan = null;
			if (editingPayoutObj) {
				const r = rowsToSubmit[0];
				const res = await api.updateJointLoanSTPayout(loan.db_id || loan.id, editingPayoutObj.id, {
					secondaryAccountName: r.accountName,
					paymentId: payoutLinkedPaymentId,
					payoutDate: payoutModalDate.trim(),
					principalAmount: r.prinAmt,
					interestAmount: r.intAmt > 0 || r.prinAmt > 0 ? r.intAmt : r.totalAmt,
					payoutAmount: r.totalAmt,
					remarks: payoutModalRemarks.trim(),
					createdBy: currentUser?.name || currentUser?.employee_code || 'User',
					userRole: userPermissions?.isAdmin ? 'admin' : 'primary',
					isSuperAdmin: Boolean(userPermissions?.isAdmin),
				});
				if (res?.loan) latestLoan = res.loan;
			} else {
				for (const r of rowsToSubmit) {
					const res = await api.addJointLoanSTPayout(loan.db_id || loan.id, {
						secondaryAccountName: r.accountName,
						paymentId: payoutLinkedPaymentId,
						payoutDate: payoutModalDate.trim(),
						principalAmount: r.prinAmt,
						interestAmount: r.intAmt > 0 || r.prinAmt > 0 ? r.intAmt : r.totalAmt,
						payoutAmount: r.totalAmt,
						remarks: payoutModalRemarks.trim(),
						createdBy: currentUser?.name || currentUser?.employee_code || 'User',
						userRole: userPermissions?.isAdmin ? 'admin' : 'primary',
						isSuperAdmin: Boolean(userPermissions?.isAdmin),
					});
					if (res?.loan) latestLoan = res.loan;
				}
			}
			if (latestLoan) onUpdateLoan(latestLoan);
			setIsPayoutModalOpen(false);
			notifyFeedback(editingPayoutObj ? 'Secondary payout updated.' : 'Secondary payout recorded.');
			emitLoanEvents();
		} catch (err) {
			setPayoutError(err.message || 'Failed to save secondary payout.');
		} finally {
			setIsSavingPayout(false);
		}
	};

	const handlePayoutAction = async (payoutId, action) => {
		try {
			const res = await api.updateJointLoanSTPayout(loan.db_id || loan.id, payoutId, {
				action,
				approverName: currentUser?.name || currentUser?.employee_code || 'Manager',
			});
			if (res?.loan) onUpdateLoan(res.loan);
			notifyFeedback(action === 'APPROVE' ? 'Payout receipt confirmed.' : 'Payout discrepancy flagged.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Failed to update payout status.');
		}
	};

	const handleDeletePayout = async (payoutId) => {
		try {
			const res = await api.deleteJointLoanSTPayout(loan.db_id || loan.id, payoutId);
			if (res?.loan) onUpdateLoan(res.loan);
			notifyFeedback('Secondary payout removed.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Failed to delete payout.');
		}
	};

	const handleToggleCloseLoan = async () => {
		const nextStatus = loan.status === 'Closed' ? 'Active' : 'Closed';
		try {
			const res = await api.updateJointLoanST(loan.db_id || loan.id, {
				status: nextStatus,
				closed_date: nextStatus === 'Closed' ? getTodayDDMMYYYY() : null,
				userName: currentUser?.name || currentUser?.employee_code || 'User',
			});
			if (res?.loan) onUpdateLoan(res.loan);
			notifyFeedback(nextStatus === 'Closed' ? 'Facility marked as Closed.' : 'Facility reopened.');
			emitLoanEvents();
		} catch (err) {
			notifyFeedback(err.message || 'Failed to update status.');
		}
	};

	const badge = getStatusBadge(getEffectiveSTLoanStatus(loan));
	const accountsList = Array.isArray(loan.accountDetails) ? loan.accountDetails : [];
	const paymentsList = useMemo(
		() => (Array.isArray(loan.payments) ? loan.payments : []),
		[loan.payments]
	);
	const payoutsList = useMemo(
		() => (Array.isArray(loan.payouts) ? loan.payouts : []),
		[loan.payouts]
	);
	const historyList = Array.isArray(loan.history) ? loan.history : [];

	const primaryTag =
		loan.primary ||
		(loan.primaryAccountName ? loan.primaryAccountName.slice(0, 3).toUpperCase() : 'PRI');
	const primarySharePct = Number(loan.primary_account_share ?? loan.primaryShare ?? 0);
	const secAccounts = useMemo(
		() =>
			(Array.isArray(loan.secondaryAccounts) ? loan.secondaryAccounts : []).map((sa) => ({
				...sa,
				tag: sa.accountTag || (sa.accountName ? sa.accountName.slice(0, 3).toUpperCase() : 'SEC'),
				sharePct: Number(sa.percentage ?? sa.share ?? 0),
				storedPrincipal: Number(sa.principal ?? sa.amount ?? 0),
				storedDailyInt: Number(sa.interestPerDay ?? 0),
			})),
		[loan.secondaryAccounts]
	);

	// Build period summary rows from Loan Date to Today (or Closed Date) using elapsed calendar days
	const scheduleData = useMemo(() => {
		const todayNow = new Date();
		const todayMid = new Date(todayNow.getFullYear(), todayNow.getMonth(), todayNow.getDate());
		const toStr = (d) =>
			`${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
		const parseMid = (str) => {
			const dt = parseDDMMYYYYDate(str);
			return dt ? new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()) : null;
		};
		const diffDays = (d1, d2) =>
			d1 && d2 ? Math.max(0, Math.round((d2 - d1) / (1000 * 60 * 60 * 24))) : 0;

		const parsedStart = parseMid(loan.loan_date);
		const startMid = parsedStart || todayMid;

		const parsedClosed =
			loan.status === 'Closed' && loan.closed_date ? parseMid(loan.closed_date) : null;
		let endMid = parsedClosed || todayMid;
		if (endMid < startMid) endMid = startMid;

		const elapsedTotalDays = diffDays(startMid, endMid);

		const totalInitialPrincipal = Number(loan.amount || 0);
		const ratePerLakh =
			loan.interest_per_lakh_per_day != null
				? Number(loan.interest_per_lakh_per_day)
				: Number(loan.interest_per_day || 0);
		const storedPriPrincipal = Number(
			loan.primary_account_amount ?? (totalInitialPrincipal * primarySharePct) / 100
		);

		const getLenderPrincipals = (activeTotal) => {
			const useStoredPrin = Math.abs(activeTotal - totalInitialPrincipal) < 0.01;
			const priPrincipal = useStoredPrin
				? storedPriPrincipal
				: Number(((activeTotal * primarySharePct) / 100).toFixed(2));
			const secPrins = secAccounts.map((sa) =>
				useStoredPrin ? sa.storedPrincipal : Number(((activeTotal * sa.sharePct) / 100).toFixed(2))
			);
			return { priPrincipal, secPrins };
		};

		const getPaymentPrinSplit = (p) => {
			const pPrin = Number(p.principalPaid || 0);
			const secAmts = secAccounts.map((sa) => {
				const matched = (p.secondaryBreakdown || []).find(
					(b) =>
						String(b.accountName || '').trim().toLowerCase() ===
						String(sa.accountName || '').trim().toLowerCase()
				);
				if (matched && matched.principalShare != null) {
					return Number(matched.principalShare || 0);
				}
				return Number(((pPrin * sa.sharePct) / 100).toFixed(2));
			});
			const priAmt =
				p.primaryPrincipalPaid != null
					? Number(p.primaryPrincipalPaid || 0)
					: Math.max(0, Number((pPrin - secAmts.reduce((s, v) => s + v, 0)).toFixed(2)));
			return { totalAmt: pPrin, priAmt, secAmts };
		};

		// Day-by-day accrued interest matching elapsed calendar days and principal reductions
		const prinPaidByDate = {};
		paymentsList.forEach((p) => {
			const key = String(p.paymentDate || '').trim();
			const pPrin = Number(p.principalPaid || 0);
			if (key && pPrin > 0) {
				prinPaidByDate[key] = (prinPaidByDate[key] || 0) + pPrin;
			}
		});

		let accruedRaw = 0;
		if (elapsedTotalDays > 0 && ratePerLakh > 0) {
			let runPrin = totalInitialPrincipal;
			const cur = new Date(startMid);
			for (let d = 0; d < elapsedTotalDays && d < 3650; d += 1) {
				const dStr = toStr(cur);
				runPrin = Math.max(0, runPrin - (prinPaidByDate[dStr] || 0));
				accruedRaw += calcSTPartnerDailyInt(Math.max(0, runPrin), ratePerLakh);
				cur.setDate(cur.getDate() + 1);
			}
		}
		const effectiveAccrued = Number(accruedRaw.toFixed(2));

		const addDaysMid = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

		const rows = [];
		let runningPrincipal = totalInitialPrincipal;
		let runningPriPrincipal = storedPriPrincipal;
		let runningSecPrincipals = secAccounts.map((sa) => sa.storedPrincipal);
		let periodStart = startMid;
		let hasPriorPeriodEnd = false;

		paymentsList.forEach((p) => {
			const explicitFrom = parseMid(p.fromDate);
			const explicitTo = parseMid(p.toDate);
			const defaultFromMid = hasPriorPeriodEnd ? addDaysMid(periodStart, 1) : periodStart;
			const pFromMid = explicitFrom || defaultFromMid;
			const pToMid = explicitTo || parseMid(p.paymentDate) || pFromMid;
			const rowInt = Number(p.interestAmount || 0);
			const rowDays =
				Number(p.daysCount) > 0
					? Number(p.daysCount)
					: rowInt > 0 || explicitTo
						? pToMid >= pFromMid
							? diffDays(pFromMid, pToMid) + (hasPriorPeriodEnd ? 1 : 0)
							: 0
						: 0;

			const useCustomIntSplit = Boolean(p.hasCustomInterestSplit || p.primaryInterestPaid != null);
			const secInts = secAccounts.map((sa, idx) => {
				if (useCustomIntSplit) {
					const matched = (p.secondaryBreakdown || []).find(
						(b) =>
							String(b.accountName || '').trim().toLowerCase() ===
							String(sa.accountName || '').trim().toLowerCase()
					);
					if (matched && matched.interestShare != null) {
						return Number(matched.interestShare || 0);
					}
				}
				const wt =
					runningPrincipal > 0
						? (runningSecPrincipals[idx] || 0) / runningPrincipal
						: sa.sharePct / 100;
				return Number((rowInt * wt).toFixed(2));
			});
			const secIntSum = secInts.reduce((s, v) => s + v, 0);
			const priInt =
				useCustomIntSplit && p.primaryInterestPaid != null
					? Number(p.primaryInterestPaid || 0)
					: Math.max(0, Number((rowInt - secIntSum).toFixed(2)));
			const pSplit = getPaymentPrinSplit(p);
			const activePrinSnapshot = Math.max(0, Number(runningPrincipal.toFixed(2)));
			const dailyTotalSnapshot = calcSTPartnerDailyInt(activePrinSnapshot, ratePerLakh);

			rows.push({
				key: `pmt-${p.id}`,
				type: 'paid',
				days: rowDays,
				fromDateStr: toStr(pFromMid),
				toDateStr: toStr(pToMid),
				paymentDate: p.paymentDate,
				principalPaid: pSplit.totalAmt,
				priPrinPaid: pSplit.priAmt,
				secPrinShares: pSplit.secAmts,
				activePrincipal: activePrinSnapshot,
				priPrincipal: Math.max(0, Number(runningPriPrincipal.toFixed(2))),
				secPrincipals: runningSecPrincipals.map((sp) => Math.max(0, Number(sp.toFixed(2)))),
				dailyTotal: dailyTotalSnapshot,
				totalInterest: Number(rowInt.toFixed(2)),
				totalCollected: Number((rowInt + pSplit.totalAmt).toFixed(2)),
				priInterest: priInt,
				secInterests: secInts,
				payment: p,
			});

			runningPrincipal = Math.max(0, runningPrincipal - pSplit.totalAmt);
			runningPriPrincipal = Math.max(0, runningPriPrincipal - pSplit.priAmt);
			runningSecPrincipals = runningSecPrincipals.map((sp, idx) =>
				Math.max(0, sp - (pSplit.secAmts[idx] || 0))
			);
			if ((rowInt > 0 || explicitTo) && pToMid && pToMid > periodStart) {
				periodStart = pToMid;
				hasPriorPeriodEnd = true;
			}
		});

		const remainingDays = diffDays(periodStart, endMid);
		if (rows.length === 0 || (remainingDays > 0 && runningPrincipal > 0 && loan.status !== 'Closed')) {
			const openFromMid =
				hasPriorPeriodEnd && remainingDays > 0 ? addDaysMid(periodStart, 1) : periodStart;
			const activePrin = Math.max(0, Number(runningPrincipal.toFixed(2)));
			const priPrincipal = Number(runningPriPrincipal.toFixed(2));
			const secPrins = runningSecPrincipals.map((sp) => Number(sp.toFixed(2)));
			const dailyTotal = calcSTPartnerDailyInt(activePrin, ratePerLakh);
			const dailyPri = calcSTPartnerDailyInt(priPrincipal, ratePerLakh);
			const dailySecs = secPrins.map((sp) => calcSTPartnerDailyInt(sp, ratePerLakh));

			rows.push({
				key: `open-${toStr(openFromMid)}-${toStr(endMid)}`,
				type: 'active',
				days: remainingDays,
				fromDateStr: toStr(openFromMid),
				toDateStr: toStr(endMid),
				activePrincipal: activePrin,
				priPrincipal,
				secPrincipals: secPrins,
				dailyTotal,
				totalInterest: Number((remainingDays * dailyTotal).toFixed(2)),
				totalCollected: 0,
				priInterest: Number((remainingDays * dailyPri).toFixed(2)),
				secInterests: dailySecs.map((d) => Number((remainingDays * d).toFixed(2))),
			});
		}

		const totalDays = rows.reduce((s, r) => s + Number(r.days || 0), 0);
		const totalInterest = Number(rows.reduce((s, r) => s + r.totalInterest, 0).toFixed(2));
		const totalPriInt = Number(rows.reduce((s, r) => s + r.priInterest, 0).toFixed(2));
		const totalCollectedCash = Number(
			rows.reduce((s, r) => s + Number(r.totalCollected || 0), 0).toFixed(2)
		);
		const totalPrinRepaid = Number(
			rows.reduce((s, r) => s + Number(r.principalPaid || 0), 0).toFixed(2)
		);
		const activePrincipal = Number((loan.outstanding_principal ?? runningPrincipal).toFixed(2));
		const activePriPrincipal = Math.max(0, Number(runningPriPrincipal.toFixed(2)));
		const secSummaries = secAccounts.map((sa, idx) => ({
			tag: sa.tag,
			activePrincipal: Math.max(0, Number((runningSecPrincipals[idx] || 0).toFixed(2))),
			totalInterest: Number(
				rows.reduce((s, r) => s + (r.secInterests[idx] || 0), 0).toFixed(2)
			),
		}));

		return {
			rows,
			elapsedTotalDays,
			totalDays,
			ratePerLakh,
			effectiveAccrued,
			totalInterest,
			totalPriInt,
			totalCollectedCash,
			totalPrinRepaid,
			activePrincipal,
			activePriPrincipal,
			secSummaries,
		};
	}, [
		loan.loan_date,
		loan.closed_date,
		loan.status,
		loan.amount,
		loan.outstanding_principal,
		loan.interest_per_day,
		loan.interest_per_lakh_per_day,
		loan.primary_account_amount,
		primarySharePct,
		secAccounts,
		paymentsList,
	]);

	const maxBalancePrincipal = Math.max(0, Number(scheduleData.activePrincipal || 0));
	const activeStageRow = scheduleData.rows.find((r) => r.type === 'active');
	const maxBalanceInterest = Math.max(
		0,
		Number(activeStageRow ? activeStageRow.totalInterest : (dailySummary.pendingInterest || 0)),
		Math.round((parseInt(daysCount || '0', 10) || 0) * dailySummary.currentDailyTotal)
	);

	// Compute secondary payout balances directly from period split so UI always stays exact
	const payoutSummaryList = useMemo(() => {
		if (secAccounts.length === 0) {
			return Array.isArray(loan.secondaryPayoutSummary) ? loan.secondaryPayoutSummary : [];
		}
		const paidRows = scheduleData.rows.filter((r) => r.type === 'paid');
		return secAccounts.map((sa, idx) => {
			const duePrin = Number(
				paidRows.reduce((s, r) => s + Number(r.secPrinShares?.[idx] || 0), 0).toFixed(2)
			);
			const dueInt = Number(
				paidRows.reduce((s, r) => s + Number(r.secInterests?.[idx] || 0), 0).toFixed(2)
			);
			const dueTotal = Number((duePrin + dueInt).toFixed(2));
			const matchingPos = payoutsList.filter(
				(po) =>
					(po.secondaryAccountName || '').trim().toLowerCase() ===
						(sa.accountName || '').trim().toLowerCase() &&
					po.approvalStatus !== 'REJECTED'
			);
			const sentPrin = Number(
				matchingPos.reduce((s, po) => s + Number(po.principalAmount || 0), 0).toFixed(2)
			);
			const sentInt = Number(
				matchingPos.reduce((s, po) => s + Number(po.interestAmount || 0), 0).toFixed(2)
			);
			const sentTotal = Number(
				matchingPos.reduce((s, po) => s + Number(po.payoutAmount || 0), 0).toFixed(2)
			);
			const pendingTotal = Math.max(0, Number((dueTotal - sentTotal).toFixed(2)));
			const pendingConfirm = matchingPos.filter((po) => po.approvalStatus === 'PENDING').length;
			return {
				accountName: sa.accountName,
				accountTag: sa.tag,
				share: String(sa.sharePct),
				percentage: sa.sharePct,
				duePrincipal: duePrin,
				dueInterest: dueInt,
				dueTotal,
				sentPrincipal: sentPrin,
				sentInterest: sentInt,
				sentTotal,
				pendingTotal,
				pendingConfirmationCount: pendingConfirm,
			};
		});
	}, [secAccounts, scheduleData.rows, payoutsList, loan.secondaryPayoutSummary]);

	return (
		<div className="flex flex-col w-full gap-space-lg font-sans">
			{/* Breadcrumb & Quick Actions */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-2 border-b border-slate-200/80">
				<nav className="flex items-center gap-2 text-[13px] font-medium flex-wrap" aria-label="Breadcrumb">
					<button
						type="button"
						onClick={onBack}
						className="text-slate-500 hover:text-primary font-semibold transition-colors cursor-pointer hover:underline"
					>
						Joint Loan (ST)
					</button>
					<span className="text-slate-300 font-normal">/</span>
					<div className="flex items-center gap-2 flex-wrap">
						<span className="font-bold text-[14px] text-slate-900">
							{loan.client_account_name || 'Client'}
						</span>
						{(loan.follower || loan.follower_name) && (
							<span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md ring-1 ring-indigo-200">
								<span className="material-symbols-outlined text-[13px]">person</span>
								<span>{loan.follower || loan.follower_name}</span>
							</span>
						)}
						<span className="font-extrabold text-[11px] text-primary bg-primary/10 px-2 py-0.5 rounded-md ring-1 ring-primary/20 tracking-tight ">
							{loan.loan_ref_id || loan.id}
						</span>
						<span className="inline-flex items-center font-bold text-[11px] text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md ring-1 ring-slate-200/90">
							{formatLoanDate(loan.loan_date)}
						</span>
						<span
							className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badge.color}`}
						>
							<span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
							<span>{loan.status}</span>
						</span>
						{isSecondaryLoan && (
							<span className="font-bold text-[11px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md ring-1 ring-amber-200 flex items-center gap-1">
								<span className="material-symbols-outlined" style={{ fontSize: '14px' }}>lock</span>
								<span>Secondary Account View</span>
							</span>
						)}
					</div>
				</nav>

				<div className="flex items-center gap-2 flex-wrap">
					{actionFeedback && (
						<span className="text-[12px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-xl ring-1 ring-emerald-200 flex items-center gap-1">
							<span className="material-symbols-outlined text-[16px]">check_circle</span>
							<span>{actionFeedback}</span>
						</span>
					)}

					{canEditFacility && (
						<button
							type="button"
							onClick={() =>
								loan.status === 'Closed'
									? handleToggleCloseLoan()
									: openPaymentModal(null, { isCloseFlow: true })
							}
							className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[12.5px] shadow-2xs transition-all cursor-pointer"
						>
							<span className="material-symbols-outlined text-[16px]">
								{loan.status === 'Closed' ? 'lock_open' : 'task_alt'}
							</span>
							<span>{loan.status === 'Closed' ? 'Reopen' : 'Close Loan'}</span>
						</button>
					)}

					<button
						type="button"
						onClick={() => exportSTLoansToExcel([loan], `${loan.loan_ref_id || loan.id}_ST.xlsx`)}
						className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-bold text-[12.5px] shadow-sm transition-all bg-primary-container hover:bg-primary text-on-primary active:scale-95 cursor-pointer"
					>
						<span className="material-symbols-outlined text-[16px]">download</span>
						<span>Export</span>
					</button>

					{onDeleteLoan && (
						<button
							type="button"
							disabled={isSecondaryLoan}
							onClick={() => !isSecondaryLoan && onDeleteLoan(loan)}
							className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border font-bold text-[12.5px] shadow-2xs transition-all ${
								isSecondaryLoan
									? 'border-slate-200 text-slate-400 bg-slate-100 cursor-not-allowed opacity-60'
									: 'border-rose-200 text-rose-600 hover:bg-rose-50 active:scale-95 cursor-pointer'
							}`}
						>
							<span className="material-symbols-outlined text-[16px]">delete</span>
							<span>Delete</span>
						</button>
					)}
				</div>
			</div>

			{/* Multi-Stage Approval Workflow Action Banner */}
			{!isFinallyApproved && (isPendingSecondary || isPendingAdmin || isRejected) && (
				<div
					className={`p-4 sm:p-5 rounded-2xl border shadow-sm transition-all flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${
						isRejected
							? 'bg-rose-50/90 border-rose-200 text-rose-950'
							: isPendingSecondary
								? 'bg-amber-50/90 border-amber-200/90 text-amber-950'
								: 'bg-emerald-50/90 border-emerald-200/90 text-emerald-950'
					}`}
				>
					<div className="flex items-start gap-3.5">
						<div
							className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
								isRejected
									? 'bg-rose-500 text-white'
									: isPendingSecondary
										? 'bg-amber-500 text-white'
										: 'bg-emerald-600 text-white'
							}`}
						>
							<span className="material-symbols-outlined text-[22px]">
								{isRejected ? 'cancel' : isPendingSecondary ? 'verified' : 'shield_person'}
							</span>
						</div>
						<div>
							<div className="flex items-center gap-2 flex-wrap">
								<span
									className={`text-[11px] uppercase font-black px-2 py-0.5 rounded-md ${
										isRejected
											? 'bg-rose-200 text-rose-800'
											: isPendingSecondary
												? 'bg-amber-200 text-amber-900'
												: 'bg-emerald-200 text-emerald-900'
									}`}
								>
									{isRejected
										? 'Rejected'
										: isPendingSecondary
											? 'Stage 1: Secondary Review'
											: 'Stage 2: Final Admin Review'}
								</span>
								<h4 className="font-extrabold text-[15px]">
									{isRejected
										? 'Joint Loan (ST) Application Rejected'
										: isPendingSecondary
											? `Pending Secondary Lender Approval (${getLoanSecondaryAccounts(loan).join(', ') || 'Secondary'})`
											: 'Pending Final Authorization by Administrator'}
								</h4>
							</div>
							<p className="text-[12.5px] mt-1 leading-relaxed opacity-90">
								{isRejected
									? `Reason: ${loan.rejection_reason || 'Facility declined by reviewer.'}`
									: isPendingSecondary
										? 'Verify principal split and per-day interest terms before forwarding to Administrator.'
										: `Verified by ${loan.verified_by || 'Secondary Manager'}. Awaiting Administrator activation.`}
							</p>
						</div>
					</div>

					{!isRejected && (
						<div className="flex items-center gap-2.5 shrink-0 self-end md:self-center">
							{isPendingSecondary && isUserSecManager && !userPermissions?.isAdmin && !isCreator && (
								<>
									<button
										type="button"
										disabled={isSubmittingApproval}
										onClick={handleSecondaryApprove}
										className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-[12.5px] shadow-sm transition-all active:scale-95 cursor-pointer disabled:opacity-50"
									>
										<span className="material-symbols-outlined text-[17px]">verified</span>
										<span>{isSubmittingApproval ? 'Approving...' : 'Approve as Sec. Manager'}</span>
									</button>
									<button
										type="button"
										disabled={isSubmittingApproval}
										onClick={() => setIsRejectModalOpen(true)}
										className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-bold text-[12.5px] shadow-2xs transition-all cursor-pointer disabled:opacity-50"
									>
										<span className="material-symbols-outlined text-[17px]">close</span>
										<span>Reject</span>
									</button>
								</>
							)}

							{isPendingAdmin && userPermissions?.isAdmin && (
								<>
									<button
										type="button"
										disabled={isSubmittingApproval}
										onClick={handleAdminApprove}
										className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[12.5px] shadow-sm transition-all active:scale-95 cursor-pointer disabled:opacity-50"
									>
										<span className="material-symbols-outlined text-[17px]">shield_person</span>
										<span>Authorize &amp; Activate (Final Approval)</span>
									</button>
									<button
										type="button"
										disabled={isSubmittingApproval}
										onClick={() => setIsRejectModalOpen(true)}
										className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-bold text-[12.5px] shadow-2xs transition-all cursor-pointer disabled:opacity-50"
									>
										<span className="material-symbols-outlined text-[17px]">close</span>
										<span>Reject</span>
									</button>
								</>
							)}
						</div>
					)}
				</div>
			)}

			{/* 4-Card Financial Metrics Strip */}
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-space-md">
				<div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-sm ring-1 ring-slate-200/80 flex flex-col justify-between">
					<div className="flex items-center justify-between text-slate-500 font-bold text-[12px] uppercase tracking-wider">
						<span>Total Principal</span>
						<span className="material-symbols-outlined text-primary text-[20px]">account_balance</span>
					</div>
					<div className="my-2">
						<div className="font-extrabold text-[24px] text-slate-900 leading-tight">
							{formatCurrency(loan.amount)}
						</div>
						<div className="flex items-center gap-1 text-[12px] text-slate-500 mt-1">
							<span className="font-bold text-slate-800">
								{formatCurrency(loan.outstanding_principal ?? loan.amount)}
							</span>
							<span>outstanding</span>
						</div>
					</div>
				</div>

				<div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-sm ring-1 ring-slate-200/80 flex flex-col justify-between">
					<div className="flex items-center justify-between text-slate-500 font-bold text-[12px] uppercase tracking-wider">
						<span>Interest / Day</span>
						<span className="material-symbols-outlined text-orange-600 text-[20px]">today</span>
					</div>
					<div className="my-2">
						<div className="font-extrabold text-[24px] text-slate-900 leading-tight">
							{formatCurrency(dailySummary.currentDailyTotal)}
							<span className="text-xs font-bold text-slate-400"> /day</span>
						</div>
						<div className="flex items-center gap-1 text-[12px] text-slate-500 mt-1 flex-wrap">
							<span className="font-bold text-slate-700">
								{formatCurrency(scheduleData.ratePerLakh)}/1L
							</span>
							<span>•</span>
							<span className="font-bold text-orange-700">{loan.days_elapsed || 0}d</span>
							<span>• {formatCurrency(scheduleData.effectiveAccrued)} accrued</span>
						</div>
					</div>
				</div>

				<div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-sm ring-1 ring-slate-200/80 flex flex-col justify-between">
					<div className="flex items-center justify-between text-slate-500 font-bold text-[12px] uppercase tracking-wider">
						<span>Interest Paid</span>
						<span className="material-symbols-outlined text-emerald-600 text-[20px]">payments</span>
					</div>
					<div className="my-2">
						<div className="font-extrabold text-[24px] text-emerald-700 leading-tight">
							{formatCurrency(loan.total_interest_paid || 0)}
						</div>
						<div className="flex items-center gap-1 text-[12px] text-slate-500 mt-1">
							<span className="font-bold text-amber-700">
								{formatCurrency(
									Math.max(0, Number((scheduleData.effectiveAccrued - (loan.total_interest_paid || 0)).toFixed(2)))
								)}
							</span>
							<span>interest due</span>
						</div>
					</div>
				</div>

				<div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-sm ring-1 ring-slate-200/80 flex flex-col justify-between">
					<div className="flex items-center justify-between text-slate-500 font-bold text-[12px] uppercase tracking-wider">
						<span>Total Collected</span>
						<span className="material-symbols-outlined text-blue-600 text-[20px]">receipt_long</span>
					</div>
					<div className="my-2">
						<div className="font-extrabold text-[24px] text-slate-900 leading-tight">
							{formatCurrency(loan.total_collected || 0)}
						</div>
						<div className="flex items-center gap-1 text-[12px] text-slate-500 mt-1">
							<span className="font-bold text-slate-700">{paymentsList.length}</span>
							<span>{paymentsList.length === 1 ? 'collection entry' : 'collection entries'}</span>
						</div>
					</div>
				</div>
			</div>

			{/* Section Tabs */}
			<div className="sticky top-16 z-20 bg-surface/95 backdrop-blur-md pt-2 border-b border-slate-200/80 flex items-center justify-between">
				<div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
					{[
						{ id: 'collections', label: 'Stage-Wise Report', icon: 'timeline', count: scheduleData.rows.length },
						{ id: 'accounts', label: 'Account Details', icon: 'account_balance_wallet', count: accountsList.length },
						{ id: 'history', label: 'Loan History', icon: 'history', count: historyList.length },
					].map((tab) => {
						const active = activeTab === tab.id;
						return (
							<button
								key={tab.id}
								type="button"
								onClick={() => setActiveTab(tab.id)}
								className={`px-4 py-2.5 border-b-2 font-bold text-[13px] transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
									active
										? 'border-primary text-primary'
										: 'border-transparent text-slate-500 hover:text-slate-800'
								}`}
							>
								<span className="material-symbols-outlined text-[18px]">{tab.icon}</span>
								<span>{tab.label}</span>
								<span
									className={`text-[11px] px-2 py-0.2 rounded-full font-extrabold ${
										active ? 'bg-primary/10 text-primary' : 'bg-slate-200 text-slate-700'
									}`}
								>
									{tab.count}
								</span>
							</button>
						);
					})}
				</div>
			</div>

			{/* TAB 1: Stage-Wise Collection & Settlement Report */}
			{activeTab === 'collections' && (
				<div className="flex flex-col gap-space-lg">
					<div className="bg-surface-container-lowest rounded-2xl shadow-sm ring-1 ring-slate-200/80 overflow-hidden flex flex-col">
						<div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
							<div className="flex items-center gap-3">
								<div className="flex items-center justify-center w-10 h-10 rounded-xl bg-primary/10 text-primary">
									<span className="material-symbols-outlined text-[20px]">timeline</span>
								</div>
								<div>
									<h3 className="font-extrabold text-[17px] text-slate-900">
										Stage-Wise Collection &amp; Settlement Report
									</h3>
									<p className="text-[12px] text-slate-500 mt-0.5">
										Accrues {formatCurrency(dailySummary.currentDailyTotal)} / day ({formatCurrency(scheduleData.ratePerLakh)} per ₹1 Lakh) • {scheduleData.elapsedTotalDays}{' '}
										{scheduleData.elapsedTotalDays === 1 ? 'day' : 'days'} elapsed
									</p>
								</div>
							</div>

							{canEditFacility && (
								<div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
									<button
										type="button"
										onClick={() => openPaymentModal()}
										className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-[12.5px] font-bold shadow-xs transition-all active:scale-95 cursor-pointer"
									>
										<span className="material-symbols-outlined text-[18px]">add</span>
										<span>Record Collection</span>
									</button>
								</div>
							)}
						</div>

						{/* Vertical Timeline + 2 Right-Side Boxes (Collected | Settled) */}
						<div className="p-5 sm:p-6">
							{(() => {
								const totalSecPendingAll = payoutSummaryList.reduce(
									(s, item) => s + Number(item.pendingTotal || 0),
									0
								);
								const anyPayoutAwaitingConfirmAll = payoutSummaryList.some(
									(item) => Number(item.pendingConfirmationCount || 0) > 0
								);
								const recentStages = [...scheduleData.rows].reverse();

								return (
									<div className="relative border-l-2 border-slate-200 ml-3 sm:ml-4 pl-6 space-y-6 tabular-nums">
										{recentStages.map((row, idx) => {
											const stageNo = recentStages.length - idx;
											const isPaidRow = row.type === 'paid';
											const linkedPayouts = isPaidRow
												? payoutsList.filter(
														(po) => po.paymentId === row.payment.id && po.approvalStatus !== 'REJECTED'
													)
												: [];
											const rowSecShareDue = isPaidRow
												? Number(
														(
															(row.secPrinShares || []).reduce((ss, v) => ss + Number(v || 0), 0) +
															(row.secInterests || []).reduce((ss, v) => ss + Number(v || 0), 0)
														).toFixed(2)
													)
												: 0;
											const rowSecSent = linkedPayouts.reduce(
												(s, po) => s + Number(po.payoutAmount || 0),
												0
											);
											const rowAwaitingConfirm = linkedPayouts.some(
												(po) => po.approvalStatus === 'PENDING'
											);
											const isRowSettled =
												isPaidRow &&
												(secAccounts.length === 0 ||
													rowSecShareDue <= 0.5 ||
													(linkedPayouts.length > 0
														? rowSecSent >= rowSecShareDue - 0.5 && !rowAwaitingConfirm
														: totalSecPendingAll <= 0.5 && !anyPayoutAwaitingConfirmAll));
											const isPayoutSentAwaitingConfirm =
												isPaidRow &&
												!isRowSettled &&
												((linkedPayouts.length > 0 && rowSecSent >= rowSecShareDue - 0.5 && rowAwaitingConfirm) ||
													(linkedPayouts.length === 0 && totalSecPendingAll <= 0.5 && anyPayoutAwaitingConfirmAll));
											const secShareRows = secAccounts.map((sa, sIdx) => ({
												sa,
												displayPrin: Number(
													(isPaidRow ? row.secPrinShares?.[sIdx] : row.secPrincipals?.[sIdx]) || 0
												),
												displayInt: Number(row.secInterests?.[sIdx] || 0),
											}));
											const settlementPrinAmt = Number(
												secShareRows.reduce((s, r) => s + r.displayPrin, 0).toFixed(2)
											);
											const settlementIntAmt = Number(
												secShareRows.reduce((s, r) => s + r.displayInt, 0).toFixed(2)
											);
											const secShareTagSummary = secAccounts
												.map((sa) => `${sa.tag} (${sa.sharePct}%)`)
												.join(' + ');

											const nodeStyle = isRowSettled
												? 'bg-emerald-50 text-emerald-700 border-emerald-300'
												: isPaidRow
													? 'bg-blue-50 text-blue-700 border-blue-300'
													: 'bg-amber-50 text-amber-700 border-amber-300';
											const nodeIcon = isRowSettled
												? 'check_circle'
												: isPaidRow
													? 'payments'
													: 'schedule';
											const remainingToSend = Math.max(0, Number((rowSecShareDue - rowSecSent).toFixed(2)));

											return (
												<div key={row.key} className="relative group">
													{/* Leftmost Vertical Timeline Node */}
													<div
														className={`absolute -left-[35px] top-4 w-6 h-6 rounded-full flex items-center justify-center border-2 bg-white shadow-2xs transition-transform group-hover:scale-110 ${nodeStyle}`}
													>
														<span className="material-symbols-outlined text-[15px]">{nodeIcon}</span>
													</div>

													{/* Stage Header Strip */}
													{(() => {
														const isPrincipalOnlyStage =
															isPaidRow &&
															Number(row.totalInterest || 0) <= 0 &&
															Number(row.principalPaid || 0) > 0;
														return (
															<div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
																<div className="flex items-center gap-2 flex-wrap">
																	<span className="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-slate-900 text-white">
																		Stage #{stageNo}
																	</span>
																	{!isPrincipalOnlyStage && (
																		<>
																			<span className="text-[12.5px] font-extrabold text-slate-900">
																				{row.days} {row.days === 1 ? 'Day' : 'Days'}
																			</span>
																			<span className="text-[11.5px] font-medium text-slate-500">
																				({row.fromDateStr} → {row.toDateStr})
																			</span>
																		</>
																	)}
																	{idx === 0 && (
																		<span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-primary/10 text-primary">
																			Latest
																		</span>
																	)}
																</div>
																<span className="text-[11px] font-semibold text-slate-500">
																	Active Principal: <strong className="text-slate-800">{formatCurrency(row.activePrincipal)}</strong>
																	{row.dailyTotal > 0 ? ` • ${formatCurrency(row.dailyTotal)}/day` : ''}
																</span>
															</div>
														);
													})()}

													{/* 2 Side-by-Side Boxes: Box 1 (Collected) | Box 2 (Settled) */}
													<div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
														{/* Box 1: Collected (Client Payment / Period Interest) */}
														<div
															className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-shadow hover:shadow-xs ${
																isPaidRow
																	? 'bg-blue-50/35 border-blue-200/80'
																	: 'bg-amber-50/30 border-amber-200/80'
															}`}
														>
															<div className="space-y-2.5">
																<div className="flex items-center justify-between gap-2">
																	<div className="flex items-center gap-2">
																		<span
																			className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
																				isPaidRow
																					? 'bg-blue-100 text-blue-800'
																					: 'bg-amber-100 text-amber-800'
																			}`}
																		>
																			<span className="material-symbols-outlined" style={{fontSize: "16px"}}>
																				{isPaidRow ? 'account_balance_wallet' : 'hourglass_top'}
																			</span>
																			<span>{isPaidRow ? 'Collected' : 'Pending Collection'}</span>
																		</span>
																		{isPaidRow && row.paymentDate && (
																			<span className="text-[10px] font-bold text-slate-500">
																				{row.paymentDate}
																				{Number(row.payment?.tdsAmount || 0) > 0 && (
																					<span className="ml-1.5 text-amber-700">
																						• TDS: {formatCurrency(row.payment.tdsAmount)}
																					</span>
																				)}
																			</span>
																		)}
																	</div>

																	{isPaidRow && canEditFacility ? (
																		<button
																			type="button"
																			onClick={() => handleDeletePayment(row.payment.id)}
																			className="w-8 h-8 flex justify-center items-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
																			title="Delete this collection entry"
																		>
																			<span className="material-symbols-outlined text-[16px]">delete</span>
																		</button>
																	) : !isPaidRow && canEditFacility ? (
																		<button
																			type="button"
																			onClick={() => openPaymentModal()}
																			className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-primary text-white hover:bg-primary-container transition-all cursor-pointer active:scale-95"
																		>
																			<span className="material-symbols-outlined text-[13px]">payments</span>
																			<span>Collect</span>
																		</button>
																	) : null}
																</div>

																{isPaidRow ? (
																	<>
																		<div className="grid grid-cols-2 gap-3 pt-1">
																			<div className="rounded-xl bg-white/80 border border-blue-100 px-3 py-2.5">
																				<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
																					Principal Received
																				</div>
																				<div className="text-[16px] font-extrabold text-slate-900 leading-tight mt-0.5">
																					{formatCurrency(row.principalPaid || 0)}
																				</div>
																			</div>
																			<div className="rounded-xl bg-white/80 border border-blue-100 px-3 py-2.5">
																				<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
																					Interest Received
																				</div>
																				<div className="text-[16px] font-extrabold text-blue-900 leading-tight mt-0.5">
																					{formatCurrency(row.totalInterest || 0)}
																				</div>
																			</div>
																		</div>
																		<div className="pt-2 border-t border-blue-200/60 flex items-center justify-between gap-2 text-[11.5px]">
																			<span className="font-bold text-blue-900">
																				{primaryTag} ({primarySharePct}%)
																			</span>
																			<span className="text-slate-600 font-semibold">
																				Prin {formatCurrency(row.priPrinPaid || 0)} + Int {formatCurrency(row.priInterest || 0)}
																			</span>
																		</div>
																	</>
																) : (
																	<div className="grid grid-cols-2 gap-3 pt-1">
																		<div className="rounded-xl bg-white/80 border border-amber-100 px-3 py-2.5">
																			<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
																				Balance Principal
																			</div>
																			<div className="text-[16px] font-extrabold text-slate-900 leading-tight mt-0.5">
																				{formatCurrency(row.activePrincipal || 0)}
																			</div>
																		</div>
																		<div className="rounded-xl bg-white/80 border border-amber-100 px-3 py-2.5">
																			<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
																				Balance Interest
																			</div>
																			<div className="text-[16px] font-extrabold text-amber-800 leading-tight mt-0.5">
																				{formatCurrency(row.totalInterest || 0)}
																			</div>
																		</div>
																	</div>
																)}
															</div>
														</div>

														{/* Box 2: Settled (Secondary Lender Share Payout — shown only after collection) */}
														{isPaidRow && (
														<div
															className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-shadow hover:shadow-xs ${
																isRowSettled
																	? 'bg-emerald-50/35 border-emerald-200/80'
																	: isPaidRow
																		? 'bg-amber-50/40 border-amber-200/90'
																		: 'bg-slate-50/70 border-slate-200/80'
															}`}
														>
															<div className="space-y-2.5">
																<div className="flex items-center justify-between gap-2">
																	<div className="flex items-center gap-2 flex-wrap">
																		<span
																			className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
																				isRowSettled
																					? 'bg-emerald-100 text-emerald-800'
																					: isPaidRow
																						? 'bg-amber-100 text-amber-800'
																						: 'bg-slate-200/80 text-slate-600'
																			}`}
																		>
																			<span className="material-symbols-outlined" style={{fontSize: "16px"}}>
																				{isRowSettled ? 'verified' : isPaidRow ? 'hourglass_top' : 'send'}
																			</span>
																			<span>
																				{isRowSettled
																					? 'Settled'
																					: isPayoutSentAwaitingConfirm
																						? 'Awaiting Confirm'
																						: isPaidRow
																							? 'Settlement Pending'
																							: 'Settlement Waiting'}
																			</span>
																		</span>
																		{secAccounts.length > 0 && (
																			<span
																				className={`text-[10px] font-bold ${
																					isRowSettled
																						? 'text-emerald-700/80'
																						: isPaidRow
																							? 'text-amber-700/80'
																							: 'text-slate-500'
																				}`}
																			>
																				{secShareTagSummary}
																			</span>
																		)}
																	</div>

																	{isPaidRow &&
																		canEditFacility &&
																		secAccounts.length > 0 &&
																		remainingToSend > 0.5 &&
																		!isRowSettled && (
																			<button
																				type="button"
																				onClick={() => openPayoutModal({ linkedPayment: row.payment })}
																				className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white transition-all cursor-pointer active:scale-95"
																			>
																				<span className="material-symbols-outlined text-[13px]">send</span>
																				<span>Send Payout</span>
																			</button>
																		)}
																</div>

																{secAccounts.length === 0 ? (
																	<div className="text-[12px] text-slate-500 font-medium py-2">
																		No secondary lenders allocated — primary partner receives 100%.
																	</div>
																) : (
																	<>
																		<div className="grid grid-cols-2 gap-3 pt-1">
																			<div
																				className={`rounded-xl bg-white/80 border px-3 py-2.5 ${
																					isRowSettled
																						? 'border-emerald-100'
																						: isPaidRow
																							? 'border-amber-100'
																							: 'border-slate-200/80'
																				}`}
																			>
																				<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
																					Principal
																				</div>
																				<div className="text-[16px] font-extrabold text-slate-900 leading-tight mt-0.5">
																					{formatCurrency(settlementPrinAmt)}
																				</div>
																			</div>
																			<div
																				className={`rounded-xl bg-white/80 border px-3 py-2.5 ${
																					isRowSettled
																						? 'border-emerald-100'
																						: isPaidRow
																							? 'border-amber-100'
																							: 'border-slate-200/80'
																				}`}
																			>
																				<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
																					Interest
																				</div>
																				<div
																					className={`text-[16px] font-extrabold leading-tight mt-0.5 ${
																						isRowSettled
																							? 'text-emerald-900'
																							: isPaidRow
																								? 'text-amber-800'
																								: 'text-slate-700'
																					}`}
																				>
																					{formatCurrency(settlementIntAmt)}
																				</div>
																			</div>
																		</div>

																		{secShareRows.length > 1 && (
																			<div
																				className={`pt-2 border-t space-y-1 text-[11.5px] ${
																					isRowSettled
																						? 'border-emerald-200/60'
																						: isPaidRow
																							? 'border-amber-200/60'
																							: 'border-slate-200/70'
																				}`}
																			>
																				{secShareRows.map(({ sa, displayPrin, displayInt }, sIdx) => (
																					<div
																						key={`box2-sec-${row.key}-${sIdx}`}
																						className="flex items-center justify-between gap-2"
																					>
																						<span
																							className={`font-bold ${
																								isRowSettled
																									? 'text-emerald-900'
																									: isPaidRow
																										? 'text-amber-900'
																										: 'text-slate-700'
																							}`}
																						>
																							{sa.tag} ({sa.sharePct}%)
																						</span>
																						<span className="text-slate-600 font-semibold">
																							Prin {formatCurrency(displayPrin)} + Int {formatCurrency(displayInt)}
																						</span>
																					</div>
																				))}
																			</div>
																		)}
																	</>
																)}
															</div>
														</div>
														)}
													</div>
												</div>
											);
										})}
									</div>
								);
							})()}
						</div>

						{/* Consolidated / Direct Payouts not linked to a single stage */}
						{(() => {
							const unlinkedPayouts = [...payoutsList]
								.filter((po) => !po.paymentId)
								.reverse();
							if (unlinkedPayouts.length === 0) return null;
							return (
								<div className="px-5 sm:px-6 py-4 bg-purple-50/35 border-t border-purple-100 space-y-2.5">
									<div className="flex items-center justify-between gap-2">
										<span className="text-[11.5px] font-extrabold uppercase tracking-wider text-purple-900 flex items-center gap-1.5">
											<span className="material-symbols-outlined text-[16px]">account_balance</span>
											<span>Consolidated Secondary Payouts ({unlinkedPayouts.length})</span>
										</span>
									</div>
									<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
										{unlinkedPayouts.map((po) => {
											const isPendPo = po.approvalStatus === 'PENDING';
											const isRejectedPo = po.approvalStatus === 'REJECTED';
											const canConfirmThis =
												isPendPo &&
												(Boolean(userPermissions?.isAdmin) ||
													(po.approvalTarget === 'PRIMARY' ? canEditFacility : isUserSecManager));
											return (
												<div
													key={po.id}
													className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-purple-200/80 text-[12px]"
												>
													<div className="flex items-center gap-2 min-w-0">
														<span className="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-extrabold text-[10.5px]">
															{po.secondaryAccountTag}
														</span>
														<span className="font-extrabold text-slate-900">
															{formatCurrency(po.payoutAmount)}
														</span>
														<span className="text-slate-500 text-[11px] truncate">
															{po.payoutDate}
														</span>
													</div>
													<div className="flex items-center gap-1 shrink-0">
														<span
															className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
																isPendPo
																	? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
																	: isRejectedPo
																		? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
																		: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
															}`}
														>
															{isPendPo ? 'Pending' : isRejectedPo ? 'Discrepancy' : 'Settled'}
														</span>
														{canConfirmThis && (
															<>
																<button
																	type="button"
																	onClick={() => handlePayoutAction(po.id, 'APPROVE')}
																	className="p-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
																	title="Confirm payout received"
																>
																	<span className="material-symbols-outlined text-[14px]">check</span>
																</button>
																<button
																	type="button"
																	onClick={() => handlePayoutAction(po.id, 'REJECT')}
																	className="p-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
																	title="Flag discrepancy"
																>
																	<span className="material-symbols-outlined text-[14px]">close</span>
																</button>
															</>
														)}
														{canEditFacility && (
															<>
																<button
																	type="button"
																	onClick={() => openPayoutModal({ existingPayout: po })}
																	className="p-1 rounded text-slate-400 hover:text-primary hover:bg-primary/10 cursor-pointer"
																	title="Edit payout"
																>
																	<span className="material-symbols-outlined text-[14px]">edit</span>
																</button>
																<button
																	type="button"
																	onClick={() => handleDeletePayout(po.id)}
																	className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
																	title="Delete payout"
																>
																	<span className="material-symbols-outlined text-[14px]">delete</span>
																</button>
															</>
														)}
													</div>
												</div>
											);
										})}
									</div>
								</div>
							);
						})()}
					</div>
				</div>
			)}

			{/* TAB 2: Account Details */}
			{activeTab === 'accounts' && (
				<div className="bg-surface-container-lowest rounded-2xl shadow-sm ring-1 ring-slate-200/80 overflow-hidden flex flex-col">
					<div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3">
						<div className="flex items-center justify-center w-10 h-10 rounded-xl bg-primary/10 text-primary">
							<span className="material-symbols-outlined text-[20px]">account_balance_wallet</span>
						</div>
						<div>
							<h3 className="font-extrabold text-[17px] text-slate-900">Partner Capital &amp; Daily Interest Split</h3>
							<p className="text-[12px] text-slate-500 mt-0.5">
								Principal contribution, ownership share %, and per-day interest earnings per lender.
							</p>
						</div>
					</div>
					<div className="overflow-x-auto">
						<table className="w-full text-left border-collapse">
							<thead>
								<tr className="border-b border-slate-200/80 bg-surface-container-low/50 text-slate-600 font-bold text-[12px] uppercase tracking-wider">
									<th className="py-3.5 px-4 w-12 text-center">#</th>
									<th className="py-3.5 px-4">Account Name</th>
									<th className="py-3.5 px-4">Role</th>
									<th className="py-3.5 px-4 text-right">Principal</th>
									<th className="py-3.5 px-4 text-center">Share %</th>
									<th className="py-3.5 px-4 text-right">Int / Day</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-slate-100 text-[13px]">
								{accountsList.map((acc, idx) => (
									<tr key={acc.id || idx} className="hover:bg-surface-container-low/40 transition-colors">
										<td className="py-3.5 px-4 text-center text-slate-400 font-bold text-[12px]">
											{idx + 1}
										</td>
										<td className="py-3.5 px-4 font-bold text-slate-900">
											<div className="flex items-center gap-2">
												<span>{acc.accountName}</span>
												<span
													className={`text-[10px] font-extrabold px-2 py-0.5 rounded ring-1 ${getPrimaryTagColor(
														acc.accountTag || acc.accountName,
														availableAccountObjects
													)}`}
												>
													{acc.accountTag}
												</span>
											</div>
										</td>
										<td className="py-3.5 px-4">
											<span
												className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
													acc.isPrimary
														? 'bg-primary/10 text-primary'
														: 'bg-purple-50 text-purple-700'
												}`}
											>
												{acc.accountCategory}
											</span>
										</td>
										<td className="py-3.5 px-4 text-right  font-bold text-slate-900">
											{formatCurrency(acc.principal)}
										</td>
										<td className="py-3.5 px-4 text-center  font-bold text-slate-800">
											{acc.share}%
										</td>
										<td className="py-3.5 px-4 text-right  font-bold text-orange-700">
											{formatCurrency(
												calcSTPartnerDailyInt(acc.principal, scheduleData.ratePerLakh)
											)}
										</td>
									</tr>
								))}
							</tbody>
							<tfoot>
								<tr className="border-t-2 border-slate-200 bg-slate-50/80 font-bold text-[13px] text-slate-800">
									<td className="p-4"></td>
									<td className="p-4 font-extrabold text-slate-900">Total Facility</td>
									<td className="p-4 text-slate-400">—</td>
									<td className="p-4 text-right  font-extrabold text-slate-900">
										{formatCurrency(loan.amount)}
									</td>
									<td className="p-4 text-center">
										<span className="inline-block px-2.5 py-0.5 rounded-md text-[12px] font-extrabold bg-indigo-100/70 text-indigo-800 ring-1 ring-indigo-300">
											100%
										</span>
									</td>
									<td className="p-4 text-right  font-extrabold text-orange-700">
										{formatCurrency(dailySummary.initialDailyTotal)}
									</td>
								</tr>
							</tfoot>
						</table>
					</div>
				</div>
			)}

			{/* TAB 3: Loan History */}
			{activeTab === 'history' && (
				<div className="bg-surface-container-lowest rounded-2xl shadow-sm ring-1 ring-slate-200/80 p-5 space-y-3">
					{historyList.length === 0 ? (
						<div className="py-10 text-center text-xs text-slate-400">No audit history entries yet.</div>
					) : (
						historyList.map((item, idx) => (
							<div
								key={item.id || idx}
								className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 flex items-start justify-between gap-3"
							>
								<div>
									<div className="font-bold text-[13px] text-slate-900">{item.title}</div>
									<p className="text-[12px] text-slate-600 mt-0.5">{item.description}</p>
								</div>
								<span className="text-[11px]  text-slate-400 whitespace-nowrap shrink-0">
									{item.timestamp}
								</span>
							</div>
						))
					)}
				</div>
			)}

			{/* Record Collection Modal */}
			{isPaymentModalOpen && (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm overscroll-contain animate-in fade-in duration-150"
					onClick={() => !isSavingPayment && setIsPaymentModalOpen(false)}
				>
					<div
						className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] shadow-2xl ring-1 ring-slate-200 flex flex-col overflow-hidden"
						onClick={(e) => e.stopPropagation()}
					>
						<div className="px-4 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
							<div>
								<h3 className="font-bold text-[17px] text-slate-900">Record ST Collection</h3>
								<p className="text-[12px] text-slate-500">
									Daily interest: {formatCurrency(dailySummary.currentDailyTotal)} / day ({formatCurrency(scheduleData.ratePerLakh)} per ₹1 Lakh)
								</p>
							</div>
							<button
								type="button"
								onClick={() => !isSavingPayment && setIsPaymentModalOpen(false)}
								className="w-9 h-9 flex justify-center items-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
							>
								<span className="material-symbols-outlined">close</span>
							</button>
						</div>

						<form onSubmit={handleSubmitPayment} className="p-6 space-y-4 text-[13px] overflow-y-auto overscroll-contain flex-1 min-h-0">
							<div>
								<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
									Collection Type
								</label>
								<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
									{[
										{ id: 'principal_only', label: 'Principal Only', icon: 'payments' },
										{ id: 'interest_only', label: 'Interest Only', icon: 'percent' },
										{ id: 'both', label: 'Both (Prin & Int)', icon: 'account_balance_wallet' },
									].map((opt) => {
										const isActive = collectionType === opt.id;
										return (
											<button
												key={opt.id}
												type="button"
												onClick={() => handleCollectionTypeChange(opt.id)}
												className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border text-[12px] font-bold transition-all cursor-pointer ${
													isActive
														? 'bg-primary text-white border-primary shadow-sm'
														: 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-800'
												}`}
											>
												<span className="material-symbols-outlined text-[16px]">{opt.icon}</span>
												<span>{opt.label}</span>
											</button>
										);
									})}
								</div>
							</div>

							{(() => {
								const renderPrincipalPaidField = (heightClass = 'h-10') => (
									<div>
										<div className="flex items-center justify-between mb-1">
											<label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
												Principal Paid (₹)
											</label>
											<span className="text-[10.5px] font-semibold text-slate-400">
												Max: {formatCurrency(maxBalancePrincipal)}
											</span>
										</div>
										<div className="relative">
											<span className="absolute left-3 top-2.5 text-slate-400 font-bold">₹</span>
											<input
												type="text"
												inputMode="decimal"
												value={principalPaidInput}
												onChange={(e) => handleTotalPrincipalPaidChange(e.target.value)}
												placeholder="0"
												className={`w-full ${heightClass} pl-7 pr-3 rounded-xl border border-slate-200 font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary/20`}
											/>
										</div>
									</div>
								);

								return (
									<>
										<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
											<div>
												<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
													Collection Date *
												</label>
												<EditableDateCell
													value={paymentDate}
													onChange={setPaymentDate}
													minDate={minCollectionDateInfo.minDate}
													minDateLabel={minCollectionDateInfo.minLabel}
													placeholder="dd-mm-yyyy"
													align="left"
													fullWidth={true}
												/>
											</div>
											{collectionType === 'principal_only' ? (
												renderPrincipalPaidField('h-[42px]')
											) : (
												<div>
													<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
														Days Count
													</label>
													<input
														type="number"
														min="0"
														value={daysCount}
														onChange={(e) => {
															const val = e.target.value;
															const nextDays = Math.max(0, parseInt(val || '0', 10) || 0);
															setDaysCount(val);
															if (parseDDMMYYYYDate(fromDate)) {
																const isInclusive = hasPriorInterestPeriod || includeLoanDate;
																const offset = isInclusive ? Math.max(0, nextDays - 1) : nextDays;
																setToDate(addDaysToDDMMYYYY(fromDate, offset));
															}
															syncSuggestedInterestForDays(nextDays);
														}}
														className="w-full h-[42px] px-3 rounded-xl border border-slate-200 font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
													/>
												</div>
											)}
										</div>

										{collectionType !== 'principal_only' && (
											<>
												<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
													<div>
														<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
															From Date
														</label>
														<EditableDateCell
															value={fromDate}
															onChange={(val) => {
																setFromDate(val);
																recalculatePeriodDays(val, toDate);
															}}
															placeholder="dd-mm-yyyy"
															align="left"
															fullWidth={true}
														/>
													</div>
													<div>
														<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
															To Date
														</label>
														<EditableDateCell
															value={toDate}
															onChange={(val) => {
																setToDate(val);
																recalculatePeriodDays(fromDate, val);
															}}
															placeholder="dd-mm-yyyy"
															align="right"
															fullWidth={true}
														/>
													</div>
												</div>

												{!hasPriorInterestPeriod && (
													<div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80">
														<label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
															<input
																type="checkbox"
																checked={includeLoanDate}
																onChange={(e) => {
																	const checked = e.target.checked;
																	setIncludeLoanDate(checked);
																	recalculatePeriodDays(fromDate, toDate, checked);
																}}
																className="rounded border-slate-300 text-primary focus:ring-primary/20"
															/>
															<span>Include Loan Date ({loan.loan_date || 'Start Date'})</span>
														</label>
														<span className="text-[11px] font-semibold text-slate-400">
															Last date included
														</span>
													</div>
												)}

												<div className={`grid grid-cols-1 ${collectionType === 'both' ? 'sm:grid-cols-2' : ''} gap-3`}>
													<div>
														<div className="flex items-center justify-between mb-1">
															<label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
																Interest Paid (₹)
															</label>
															<span className="text-[10.5px] font-semibold text-slate-400">
																Max: {formatCurrency(maxBalanceInterest)}
															</span>
														</div>
														<div className="relative">
															<span className="absolute left-3 top-2.5 text-slate-400 font-bold">₹</span>
															<input
																type="text"
																inputMode="decimal"
																value={interestPaidInput}
																onChange={(e) => handleTotalInterestPaidChange(e.target.value)}
																placeholder="0"
																className="w-full h-10 pl-7 pr-3 rounded-xl border border-slate-200 font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
															/>
														</div>
													</div>
													{collectionType === 'both' && renderPrincipalPaidField('h-10')}
												</div>
											</>
										)}
									</>
								);
							})()}

							<div className={`grid grid-cols-1 ${closeOnSettle ? 'sm:grid-cols-2' : ''} gap-3`}>
								{closeOnSettle && (
									<div>
										<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
											TDS (₹) (Optional)
										</label>
										<div className="relative">
											<span className="absolute left-3 top-2.5 text-slate-400 font-bold">₹</span>
											<input
												type="text"
												inputMode="decimal"
												value={tdsInput}
												onChange={(e) => setTdsInput(formatIndianNumber(sanitizeDecimalInput(e.target.value)))}
												placeholder="0"
												className="w-full h-[42px] pl-7 pr-3 rounded-xl border border-slate-200 font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
											/>
										</div>
									</div>
								)}
								<div>
									<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
										Remarks
									</label>
									<input
										type="text"
										value={paymentRemarks}
										onChange={(e) => setPaymentRemarks(e.target.value)}
										placeholder="Optional notes"
										className="w-full h-[42px] px-3 rounded-xl border border-slate-200 font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-primary/20"
									/>
								</div>
							</div>

							<label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
								<input
									type="checkbox"
									checked={closeOnSettle}
									onChange={(e) => handleToggleCloseOnSettle(e.target.checked)}
									className="rounded border-slate-300 text-primary focus:ring-primary/20"
								/>
								<span>Mark this Joint Loan (ST) as Closed after saving</span>
							</label>

							{paymentError && (
								<div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
									{paymentError}
								</div>
							)}

							<div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
								<button
									type="button"
									onClick={() => setIsPaymentModalOpen(false)}
									className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={isSavingPayment}
									className="px-5 py-2 rounded-xl text-xs font-bold bg-primary-container hover:bg-primary text-on-primary shadow-sm transition-all cursor-pointer disabled:opacity-60"
								>
									{isSavingPayment ? 'Saving...' : 'Save Collection'}
								</button>
							</div>
						</form>
					</div>
				</div>
			)}

			{/* Send Payout to Secondary Modal */}
			{isPayoutModalOpen && (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm overscroll-contain animate-in fade-in duration-150"
					onClick={() => !isSavingPayout && setIsPayoutModalOpen(false)}
				>
					<div
						className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl ring-1 ring-slate-200 overflow-hidden"
						onClick={(e) => e.stopPropagation()}
					>
						<div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
							<div>
								<h3 className="font-bold text-[17px] text-slate-900">
									{editingPayoutObj ? 'Edit Secondary Payout' : 'Send Payout to Secondary'}
								</h3>
								<p className="text-[12px] text-slate-500">
									Record when {primaryTag} sends collected principal / interest share to secondary partner.
								</p>
							</div>
							<button
								type="button"
								onClick={() => !isSavingPayout && setIsPayoutModalOpen(false)}
								className="w-8 h-8 flex justify-center items-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
							>
								<span className="material-symbols-outlined">close</span>
							</button>
						</div>

						<form onSubmit={handleSubmitPayout} className="p-6 space-y-4 text-[13px] max-h-[80vh] overflow-y-auto">
							{(() => {
								const linkedPmt = payoutLinkedPaymentId
									? paymentsList.find((p) => p.id === payoutLinkedPaymentId)
									: null;
								const collectedPrin = linkedPmt
									? Number(linkedPmt.principalPaid || 0)
									: paymentsList.reduce((s, p) => s + Number(p.principalPaid || 0), 0);
								const collectedInt = linkedPmt
									? Number(linkedPmt.interestAmount || 0)
									: paymentsList.reduce((s, p) => s + Number(p.interestAmount || 0), 0);
								return (
									<div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-blue-50/50 border border-blue-200/80">
										<div className="rounded-lg bg-white/90 border border-blue-100 px-3 py-2">
											<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
												Collected Principal
											</div>
											<div className="text-[15px] font-extrabold text-slate-900 mt-0.5">
												{formatCurrency(collectedPrin)}
											</div>
										</div>
										<div className="rounded-lg bg-white/90 border border-blue-100 px-3 py-2">
											<div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
												Collected Interest
											</div>
											<div className="text-[15px] font-extrabold text-blue-900 mt-0.5">
												{formatCurrency(collectedInt)}
											</div>
										</div>
									</div>
								);
							})()}

							<div>
								<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
									Payout Date *
								</label>
								<EditableDateCell
									value={payoutModalDate}
									onChange={setPayoutModalDate}
									minDate={payoutMinDateInfo.minDate}
									minDateLabel={payoutMinDateInfo.minLabel}
									placeholder="dd-mm-yyyy"
									align="left"
									fullWidth={true}
								/>
							</div>

							{/* Separate fields per Secondary Partner with Share % & Share Amounts */}
							<div className="space-y-3">
								{payoutPartnerRows.map((row) => (
									<div
										key={row.accountName}
										className="p-3.5 rounded-2xl border border-purple-200/80 bg-purple-50/35 space-y-3"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex items-center gap-2 min-w-0">
												<span className="font-extrabold text-[13px] text-slate-900 truncate">
													{row.accountName}
												</span>
												<span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200 shrink-0">
													{row.tag} • {row.sharePct}% Share
												</span>
											</div>
											{(row.sharePrin > 0 || row.shareInt > 0) && (
												<div className="flex items-center gap-2 text-[11px]">
													{row.alreadySentAmt > 0 && row.remPrin + row.remInt > 0.5 && (
														<button
															type="button"
															onClick={() =>
																applyPartnerRowAmounts(row.accountName, row.remPrin, row.remInt)
															}
															className="font-bold text-amber-700 hover:underline cursor-pointer"
														>
															Fill Remaining (
															{formatCurrency(
																Number((row.remPrin + row.remInt).toFixed(2))
															)}
															)
														</button>
													)}
													<button
														type="button"
														onClick={() =>
															applyPartnerRowAmounts(row.accountName, row.sharePrin, row.shareInt)
														}
														className="font-bold text-purple-700 hover:underline cursor-pointer"
													>
														Auto-fill {row.sharePct}%
													</button>
												</div>
											)}
										</div>

										<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
											<div>
												<label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-600 mb-1">
													Principal Share (₹)
												</label>
												<div className="relative">
													<span className="absolute left-3 top-2.5 text-slate-400 font-bold">₹</span>
													<input
														type="text"
														inputMode="decimal"
														value={row.principalInput}
														onChange={(e) =>
															updatePayoutPartnerRow(row.accountName, 'principal', e.target.value)
														}
														placeholder="0"
														className="w-full h-10 pl-7 pr-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-purple-500/20"
													/>
												</div>
											</div>
											<div>
												<label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-600 mb-1">
													Interest Share (₹)
												</label>
												<div className="relative">
													<span className="absolute left-3 top-2.5 text-slate-400 font-bold">₹</span>
													<input
														type="text"
														inputMode="decimal"
														value={row.interestInput}
														onChange={(e) =>
															updatePayoutPartnerRow(row.accountName, 'interest', e.target.value)
														}
														placeholder="0"
														className="w-full h-10 pl-7 pr-2.5 rounded-xl border border-slate-200 bg-white font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-purple-500/20"
													/>
												</div>
											</div>
											<div>
												<label className="block text-[10.5px] font-bold uppercase tracking-wider text-purple-800 mb-1">
													Total Payout (₹)
												</label>
												<div className="relative">
													<span className="absolute left-3 top-2.5 text-purple-500 font-bold">₹</span>
													<input
														type="text"
														inputMode="decimal"
														value={row.totalInput}
														onChange={(e) =>
															updatePayoutPartnerRow(row.accountName, 'total', e.target.value)
														}
														placeholder="0"
														className="w-full h-10 pl-7 pr-2.5 rounded-xl border border-purple-300 bg-purple-50/50 font-extrabold text-purple-900 focus:outline-hidden focus:ring-2 focus:ring-purple-500/20"
													/>
												</div>
											</div>
										</div>
									</div>
								))}
							</div>

							<div>
								<label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
									Remarks / Transfer Mode (Optional)
								</label>
								<input
									type="text"
									value={payoutModalRemarks}
									onChange={(e) => setPayoutModalRemarks(e.target.value)}
									placeholder="e.g. NEFT / IMPS / Cash transfer"
									className="w-full h-10 px-3 rounded-xl border border-slate-200 font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-purple-500/20"
								/>
							</div>

							{payoutError && (
								<div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
									{payoutError}
								</div>
							)}

							<div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
								<button
									type="button"
									onClick={() => setIsPayoutModalOpen(false)}
									className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={isSavingPayout}
									className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-purple-700 hover:bg-purple-800 text-white shadow-sm transition-all cursor-pointer disabled:opacity-60"
								>
									<span className="material-symbols-outlined text-[16px]">send</span>
									<span>{isSavingPayout ? 'Saving...' : editingPayoutObj ? 'Update Payout' : 'Save Payout'}</span>
								</button>
							</div>
						</form>
					</div>
				</div>
			)}

			{/* Reject Confirmation Modal */}
			{isRejectModalOpen && (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm overscroll-contain"
					onClick={() => setIsRejectModalOpen(false)}
				>
					<div
						className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl ring-1 ring-slate-200"
						onClick={(e) => e.stopPropagation()}
					>
						<h3 className="font-extrabold text-[16px] text-rose-600 flex items-center gap-2 pb-3 border-b border-slate-100">
							<span className="material-symbols-outlined text-[20px]">cancel</span>
							<span>Reject Joint Loan (ST)</span>
						</h3>
						<textarea
							rows={3}
							value={rejectReason}
							onChange={(e) => setRejectReason(e.target.value)}
							placeholder="Reason for rejection..."
							className="w-full mt-4 p-3 bg-white border border-slate-200 rounded-xl text-[12.5px] outline-none focus:border-rose-500 resize-none"
						/>
						<div className="flex items-center justify-end gap-2 mt-4 pt-3 border-t border-slate-100">
							<button
								type="button"
								onClick={() => setIsRejectModalOpen(false)}
								className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
							>
								Cancel
							</button>
							<button
								type="button"
								disabled={!rejectReason.trim() || isSubmittingApproval}
								onClick={handleRejectLoan}
								className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
							>
								Confirm Reject
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Follower Combobox (synced with Settings -> Followers, still allows typing)
// ─────────────────────────────────────────────────────────────────────────────
function FollowerSelect({ value, onChange, followers = [] }) {
	const [isOpen, setIsOpen] = useState(false);
	const wrapperRef = useRef(null);

	const activeFollowers = useMemo(
		() =>
			followers.filter(
				(f) => f && f.name && (f.status || 'active').toLowerCase() === 'active'
			),
		[followers]
	);

	const filteredFollowers = useMemo(() => {
		const q = String(value || '').toLowerCase().trim();
		if (!q) return activeFollowers;
		const matched = activeFollowers.filter(
			(f) =>
				f.name.toLowerCase().includes(q) ||
				(f.phone && f.phone.toLowerCase().includes(q))
		);
		// If current value matches an item exactly, still let user pick any follower on reopen
		return matched.length > 0 ? matched : activeFollowers;
	}, [activeFollowers, value]);

	useEffect(() => {
		if (!isOpen) return;
		const onOutside = (e) => {
			if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
				setIsOpen(false);
			}
		};
		const onEsc = (e) => {
			if (e.key === 'Escape') setIsOpen(false);
		};
		document.addEventListener('mousedown', onOutside);
		document.addEventListener('keydown', onEsc);
		return () => {
			document.removeEventListener('mousedown', onOutside);
			document.removeEventListener('keydown', onEsc);
		};
	}, [isOpen]);

	return (
		<div ref={wrapperRef} className="relative w-full">
			<input
				type="text"
				value={value}
				onFocus={() => setIsOpen(true)}
				onChange={(e) => {
					onChange(e.target.value);
					if (!isOpen) setIsOpen(true);
				}}
				placeholder={
					activeFollowers.length > 0
						? 'Select or type follower name'
						: 'Enter follower / executive name'
				}
				className="w-full h-10 pl-3 pr-14 rounded-xl text-[13px] font-semibold bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 text-slate-900 shadow-2xs"
			/>
			<div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
				{value && (
					<button
						type="button"
						onClick={() => {
							onChange('');
							setIsOpen(true);
						}}
						className="p-1 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer"
						title="Clear follower"
					>
						<span className="material-symbols-outlined text-[15px]">close</span>
					</button>
				)}
				<button
					type="button"
					onClick={() => setIsOpen((prev) => !prev)}
					className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
					title="Toggle followers list"
				>
					<span
						className={`material-symbols-outlined text-[17px] transition-transform duration-150 ${
							isOpen ? 'rotate-180 text-primary' : ''
						}`}
					>
						expand_more
					</span>
				</button>
			</div>

			{isOpen && (
				<div className="absolute left-0 top-full mt-1.5 w-full bg-white rounded-2xl shadow-xl ring-1 ring-slate-200/90 p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100">
					<div className="max-h-48 overflow-y-auto overscroll-contain space-y-0.5">
						{filteredFollowers.length > 0 ? (
							filteredFollowers.map((f) => {
								const isSelected =
									String(value || '').trim().toLowerCase() === f.name.trim().toLowerCase();
								return (
									<button
										key={f.id || f.name}
										type="button"
										onClick={() => {
											onChange(f.name);
											setIsOpen(false);
										}}
										className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer text-left ${
											isSelected
												? 'bg-primary/10 text-primary font-bold'
												: 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
										}`}
									>
										<span className="truncate">{f.name}</span>
										<div className="flex items-center gap-1.5 shrink-0">
											{f.phone && (
												<span className="text-[10.5px] text-slate-400 font-medium">
													{f.phone}
												</span>
											)}
											{isSelected && (
												<span className="material-symbols-outlined text-[15px] text-primary">
													check
												</span>
											)}
										</div>
									</button>
								);
							})
						) : (
							<div className="px-3 py-3 text-center text-[11.5px] text-slate-400">
								No followers configured in Settings → Followers yet
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Main JointLoanST Portfolio Component
// ─────────────────────────────────────────────────────────────────────────────
export default function JointLoanST({
	searchQuery: propSearchQuery = '',
	currentUser: propCurrentUser,
	resetViewTrigger,
}) {
	const [loans, setLoans] = useState([]);
	const [isLoadingLoans, setIsLoadingLoans] = useState(true);
	const [internalSearchQuery, setInternalSearchQuery] = useState('');
	const searchQuery = propSearchQuery !== '' ? propSearchQuery : internalSearchQuery;

	const [statusFilter, setStatusFilter] = useState('ALL');
	const [accountFilter, setAccountFilter] = useState('ALL');
	const [dateRangeFilter, setDateRangeFilter] = useState({ startDate: '', endDate: '' });
	const [accountRoleFilter, setAccountRoleFilter] = useState('all'); // 'all' | 'primary' | 'secondary'
	const [currentPage, setCurrentPage] = useState(1);

	const [selectedLoan, setSelectedLoan] = useState(null);
	const [availableAccountObjects, setAvailableAccountObjects] = useState([]);
	const [allUsers, setAllUsers] = useState([]);
	const [managedFollowers, setManagedFollowers] = useState([]);
	const [isSyncing, setIsSyncing] = useState(false);
	const [syncFeedback, setSyncFeedback] = useState(null);
	const [isExportDropdownOpen, setIsExportDropdownOpen] = useState(false);
	const exportDropdownRef = useRef(null);

	// Create Modal State
	const [isCreateOpen, setIsCreateOpen] = useState(false);
	const [loanIdInput, setLoanIdInput] = useState('');
	const [clientNameInput, setClientNameInput] = useState('');
	const [followerNameInput, setFollowerNameInput] = useState('');
	const [loanDateInput, setLoanDateInput] = useState(getTodayDDMMYYYY);
	const [totalPrincipalInput, setTotalPrincipalInput] = useState('');
	const [primaryLenderInput, setPrimaryLenderInput] = useState('');
	const [primaryPrincipalInput, setPrimaryPrincipalInput] = useState('');
	const [primaryShareInput, setPrimaryShareInput] = useState('');
	const [secondaryAccounts, setSecondaryAccounts] = useState([
		{ id: 1, accountName: '', amount: '', sharePercent: '' },
	]);
	const [interestPerDayInput, setInterestPerDayInput] = useState('');
	const [tenureDaysInput, setTenureDaysInput] = useState('');
	const [formError, setFormError] = useState('');
	const [isSubmittingLoan, setIsSubmittingLoan] = useState(false);

	// Modals & Alerts
	const [loanToDelete, setLoanToDelete] = useState(null);
	const [isDeletingLoan, setIsDeletingLoan] = useState(false);
	const [accessRestrictedModal, setAccessRestrictedModal] = useState({ isOpen: false, loan: null });
	const [bottomAlert, setBottomAlert] = useState(null);
	const alertTimerRef = useRef(null);

	const showBottomRightAlert = (msg) => {
		if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
		setBottomAlert(msg);
		alertTimerRef.current = setTimeout(() => setBottomAlert(null), 5000);
	};

	useEffect(() => () => alertTimerRef.current && clearTimeout(alertTimerRef.current), []);

	// Stop background scrolling when New Joint Loan (ST) or portfolio modals are open
	useEffect(() => {
		const isAnyModalOpen =
			isCreateOpen || Boolean(loanToDelete) || accessRestrictedModal.isOpen;
		if (!isAnyModalOpen) return undefined;

		const originalBodyOverflow = document.body.style.overflow;
		const originalHtmlOverflow = document.documentElement.style.overflow;
		document.body.style.overflow = 'hidden';
		document.documentElement.style.overflow = 'hidden';

		const handleKeyDown = (e) => {
			if (e.key === 'Escape') {
				if (loanToDelete && !isDeletingLoan) {
					setLoanToDelete(null);
				} else if (accessRestrictedModal.isOpen) {
					setAccessRestrictedModal({ isOpen: false, loan: null });
				}
			}
		};
		window.addEventListener('keydown', handleKeyDown);
		return () => {
			document.body.style.overflow = originalBodyOverflow;
			document.documentElement.style.overflow = originalHtmlOverflow;
			window.removeEventListener('keydown', handleKeyDown);
		};
	}, [isCreateOpen, loanToDelete, isDeletingLoan, accessRestrictedModal.isOpen]);

	// Reset detail view when clicking Sidebar menu again
	useEffect(() => {
		if (resetViewTrigger !== undefined && resetViewTrigger > 0) {
			setSelectedLoan(null);
			setIsCreateOpen(false);
			setAccessRestrictedModal({ isOpen: false, loan: null });
		}
	}, [resetViewTrigger]);

	useEffect(() => {
		const handleReset = () => {
			setSelectedLoan(null);
			setIsCreateOpen(false);
			setAccessRestrictedModal({ isOpen: false, loan: null });
		};
		window.addEventListener('reset-joint-loan-st-view', handleReset);
		return () => window.removeEventListener('reset-joint-loan-st-view', handleReset);
	}, []);

	// Close export dropdown on outside click or Escape
	useEffect(() => {
		if (!isExportDropdownOpen) return;
		const onOutside = (e) => {
			if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target)) {
				setIsExportDropdownOpen(false);
			}
		};
		const onEsc = (e) => e.key === 'Escape' && setIsExportDropdownOpen(false);
		document.addEventListener('mousedown', onOutside);
		document.addEventListener('keydown', onEsc);
		return () => {
			document.removeEventListener('mousedown', onOutside);
			document.removeEventListener('keydown', onEsc);
		};
	}, [isExportDropdownOpen]);

	const activeUser = useMemo(() => {
		if (propCurrentUser) return propCurrentUser;
		try {
			const stored = sessionStorage.getItem('loanDesk_user') || localStorage.getItem('loanDesk_user');
			return stored ? JSON.parse(stored) : null;
		} catch (e) {
			return null;
		}
	}, [propCurrentUser]);

	const isSuperAdmin = useMemo(() => {
		if (!activeUser) return false;
		const role = (activeUser.role || '').trim().toLowerCase();
		const code = (activeUser.employee_code || '').trim().toLowerCase();
		return (
			role === 'super admin' ||
			role === 'admin' ||
			code === 'jc0033' ||
			code === 'admin' ||
			Boolean(activeUser?.permissions?.isAdmin)
		);
	}, [activeUser]);

	const userPermissions = useMemo(() => {
		if (!activeUser) return { isAdmin: true, primary: [], secondary: [] };
		const isAdmin =
			['admin', 'super admin'].includes((activeUser.role || '').toLowerCase()) ||
			Boolean(activeUser?.permissions?.isAdmin);

		let perms = activeUser.permissions;
		if (typeof perms === 'string') {
			try {
				perms = JSON.parse(perms);
			} catch (e) {
				perms = {};
			}
		}

		let primary = [];
		let secondary = [];
		if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
			primary = Array.isArray(perms.primary) ? perms.primary : [];
			secondary = Array.isArray(perms.secondary) ? perms.secondary : [];
		} else if (Array.isArray(perms)) {
			primary = perms;
		}

		return { isAdmin, primary, secondary };
	}, [activeUser]);

	const loadAllData = async (showLoader = true) => {
		if (showLoader) setIsLoadingLoans(true);
		try {
			const [stRes, accsRes, usersRes, followersRes] = await Promise.allSettled([
				api.getJointLoansST(),
				api.getAccountNames(),
				api.getUsers(),
				api.getFollowers(),
			]);
			if (stRes.status === 'fulfilled' && Array.isArray(stRes.value)) {
				setLoans(
					stRes.value.map((l) => ({
						...l,
						status: getEffectiveSTLoanStatus(l),
					}))
				);
			}
			if (accsRes.status === 'fulfilled' && Array.isArray(accsRes.value)) {
				setAvailableAccountObjects(accsRes.value);
			}
			if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
				setAllUsers(usersRes.value);
			}
			if (followersRes.status === 'fulfilled' && Array.isArray(followersRes.value)) {
				setManagedFollowers(followersRes.value);
			}
		} catch (err) {
			console.warn('JointLoanST data fetch warning:', err);
		} finally {
			if (showLoader) setIsLoadingLoans(false);
		}
	};

	useEffect(() => {
		loadAllData(true);
		const onLoansUpdated = () => loadAllData(false);
		const onFollowersUpdated = () =>
			api.getFollowers().then((res) => Array.isArray(res) && setManagedFollowers(res)).catch(() => {});
		window.addEventListener('loanDesk_loans_updated', onLoansUpdated);
		window.addEventListener('loan_updated', onLoansUpdated);
		window.addEventListener('loanDesk_followers_updated', onFollowersUpdated);
		return () => {
			window.removeEventListener('loanDesk_loans_updated', onLoansUpdated);
			window.removeEventListener('loan_updated', onLoansUpdated);
			window.removeEventListener('loanDesk_followers_updated', onFollowersUpdated);
		};
	}, []);

	const handleRefresh = async () => {
		if (isSyncing) return;
		setIsSyncing(true);
		await loadAllData(false);
		setIsSyncing(false);
		setSyncFeedback('Synced');
		setTimeout(() => setSyncFeedback(null), 2500);
	};

	const availableAccountNames = useMemo(
		() =>
			availableAccountObjects
				.map((a) => (a?.name || a?.acronym || '').trim())
				.filter(Boolean),
		[availableAccountObjects]
	);

	// Primary lender options: admins see all DB accounts; standard users see assigned primary accounts
	const primaryLenderOptions = useMemo(() => {
		if (userPermissions.isAdmin) return availableAccountNames;
		return availableAccountNames.filter((name) =>
			isUserAssignedPrimaryAccount(name, userPermissions, availableAccountObjects)
		);
	}, [availableAccountNames, userPermissions, availableAccountObjects]);

	// Role Counts & Permitted Loans
	const roleCounts = useMemo(() => {
		let all = 0;
		let primary = 0;
		let secondary = 0;
		loans.forEach((loan) => {
			if (doesLoanMatchUserPermissions(loan, userPermissions, availableAccountObjects, 'all')) all += 1;
			if (doesLoanMatchUserPermissions(loan, userPermissions, availableAccountObjects, 'primary')) primary += 1;
			if (doesLoanMatchUserPermissions(loan, userPermissions, availableAccountObjects, 'secondary')) secondary += 1;
		});
		return { all, primary, secondary };
	}, [loans, userPermissions, availableAccountObjects]);

	const userPermittedLoans = useMemo(() => {
		return loans.filter((loan) => {
			const isPendingSec = loan.approval_status === 'PENDING_SECONDARY';
			if (
				accountRoleFilter !== 'primary' &&
				isPendingSec &&
				checkUserHasPrimaryAccessForLoanSecondary(activeUser, loan, availableAccountObjects)
			) {
				return true;
			}
			return doesLoanMatchUserPermissions(loan, userPermissions, availableAccountObjects, accountRoleFilter);
		});
	}, [loans, userPermissions, availableAccountObjects, accountRoleFilter, activeUser]);

	const statusFilterOptions = useMemo(() => {
		const activeCount = userPermittedLoans.filter((l) => l.status === 'Active').length;
		const pendingCount = userPermittedLoans.filter((l) => l.status === 'Pending').length;
		const overdueCount = userPermittedLoans.filter((l) => l.status === 'Overdue').length;
		const closedCount = userPermittedLoans.filter((l) => l.status === 'Closed').length;
		return [
			{ id: 'ALL', label: 'All Statuses', dot: 'bg-primary', count: userPermittedLoans.length },
			{ id: 'Active', label: 'Active', dot: 'bg-emerald-500', count: activeCount },
			{ id: 'Pending', label: 'Pending', dot: 'bg-amber-500', count: pendingCount },
			{ id: 'Overdue', label: 'Overdue', dot: 'bg-rose-500', count: overdueCount },
			{ id: 'Closed', label: 'Closed', dot: 'bg-slate-400', count: closedCount },
		];
	}, [userPermittedLoans]);

	const accountFilterOptions = useMemo(() => {
		let dbOptions = availableAccountObjects
			.filter((acc) => acc && (acc.name || acc.acronym))
			.map((acc) => {
				const name = (acc.name || acc.acronym).trim();
				const count = userPermittedLoans.filter((loan) =>
					doesLoanMatchAccount(loan, name, availableAccountObjects)
				).length;
				return {
					id: name,
					label: name,
					acronym: acc.acronym || '',
					color: acc.color || 'blue',
					count,
				};
			});

		if (!userPermissions.isAdmin && (userPermissions.primary.length > 0 || userPermissions.secondary.length > 0)) {
			const allowedList = [...userPermissions.primary, ...userPermissions.secondary];
			dbOptions = dbOptions.filter((opt) =>
				allowedList.some((target) => isAccountMatch(opt.acronym || opt.label, target, availableAccountObjects))
			);
		}

		dbOptions.sort((a, b) => (b.count !== a.count ? b.count - a.count : a.label.localeCompare(b.label)));
		return [{ id: 'ALL', label: 'All Accounts', count: userPermittedLoans.length }, ...dbOptions];
	}, [availableAccountObjects, userPermittedLoans, userPermissions]);

	const filteredLoans = useMemo(() => {
		const q = searchQuery.toLowerCase().trim();
		return userPermittedLoans.filter((loan) => {
			if (statusFilter !== 'ALL' && loan.status !== statusFilter) return false;
			if (!doesLoanMatchAccount(loan, accountFilter, availableAccountObjects)) return false;
			if (!isLoanInDateRange(loan, dateRangeFilter.startDate, dateRangeFilter.endDate)) return false;
			if (q) {
				const id = String(loan.loan_ref_id || loan.id || '').toLowerCase();
				const client = String(loan.client_account_name || '').toLowerCase();
				const follower = String(loan.follower || loan.follower_name || '').toLowerCase();
				const pri = String(loan.primaryAccountName || loan.primary || '').toLowerCase();
				if (!id.includes(q) && !client.includes(q) && !follower.includes(q) && !pri.includes(q)) return false;
			}
			return true;
		});
	}, [userPermittedLoans, statusFilter, accountFilter, dateRangeFilter, searchQuery, availableAccountObjects]);

	const totalItems = filteredLoans.length;
	const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
	const startIndex = (currentPage - 1) * PAGE_SIZE;
	const endIndex = Math.min(startIndex + PAGE_SIZE, totalItems);
	const paginatedLoans = useMemo(
		() => filteredLoans.slice(startIndex, endIndex),
		[filteredLoans, startIndex, endIndex]
	);

	useEffect(() => {
		if (currentPage > totalPages) setCurrentPage(Math.max(1, totalPages));
	}, [currentPage, totalPages]);

	useEffect(() => {
		setCurrentPage(1);
	}, [statusFilter, searchQuery, accountFilter, dateRangeFilter, accountRoleFilter]);

	const getPageNumbers = () => {
		if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
		if (currentPage <= 3) return [1, 2, 3, 4, '...', totalPages];
		if (currentPage >= totalPages - 2) {
			return [1, '...', totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
		}
		return [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
	};

	// KPI aggregations
	const kpiStats = useMemo(() => {
		const sumAmt = (arr) => arr.reduce((s, l) => s + Number(l.amount || 0), 0);
		const active = userPermittedLoans.filter((l) => l.status === 'Active');
		const overdue = userPermittedLoans.filter((l) => l.status === 'Overdue');
		const closed = userPermittedLoans.filter((l) => l.status === 'Closed');
		const pending = userPermittedLoans.filter((l) => l.status === 'Pending');
		return {
			totalCount: userPermittedLoans.length,
			totalCapital: sumAmt(userPermittedLoans),
			activeCount: active.length,
			activeCapital: sumAmt(active),
			overdueCount: overdue.length,
			overdueCapital: sumAmt(overdue),
			closedCount: closed.length,
			closedCapital: sumAmt(closed),
			pendingCount: pending.length,
			pendingCapital: sumAmt(pending),
		};
	}, [userPermittedLoans]);

	// ── Auto-Calculating Principal & Share % Handlers ──────────────────────────
	const handleTotalPrincipalChange = (raw) => {
		const clean = sanitizeDecimalInput(raw);
		const formatted = clean ? formatIndianNumber(clean) : '';
		setTotalPrincipalInput(formatted);
		const total = parseCleanNumber(clean);
		if (total <= 0) return;

		if (secondaryAccounts.length === 1) {
			const priAmt = parseCleanNumber(primaryPrincipalInput);
			if (priAmt > 0) {
				const clampedPri = Math.min(priAmt, total);
				const secAmt = Math.max(0, Number((total - clampedPri).toFixed(2)));
				setPrimaryPrincipalInput(formatIndianNumber(String(clampedPri)));
				setPrimaryShareInput(formatPct((clampedPri / total) * 100));
				setSecondaryAccounts((prev) =>
					prev.map((row) => ({
						...row,
						amount: secAmt > 0 ? formatIndianNumber(String(secAmt)) : '0',
						sharePercent: formatPct((secAmt / total) * 100),
					}))
				);
				return;
			}
		}

		// Multi-secondary: clamp/recompute percentages and adjust primary to keep total <= 100%
		let runningSecAmt = 0;
		const nextSecs = secondaryAccounts.map((row) => {
			const sAmt = parseCleanNumber(row.amount);
			if (sAmt <= 0) return row;
			const clampedAmt = Math.min(sAmt, Math.max(0, Number((total - runningSecAmt).toFixed(2))));
			runningSecAmt += clampedAmt;
			return {
				...row,
				amount: clampedAmt > 0 ? formatIndianNumber(String(clampedAmt)) : '0',
				sharePercent: formatPct((clampedAmt / total) * 100),
			};
		});
		setSecondaryAccounts(nextSecs);

		const priAmt = parseCleanNumber(primaryPrincipalInput);
		if (priAmt > 0 || runningSecAmt > 0) {
			const maxPri = Math.max(0, Number((total - runningSecAmt).toFixed(2)));
			const clampedPri = Math.min(priAmt > 0 ? priAmt : maxPri, maxPri);
			setPrimaryPrincipalInput(formatIndianNumber(String(clampedPri)));
			setPrimaryShareInput(formatPct((clampedPri / total) * 100));
		}
	};

	const handlePrimaryPrincipalChange = (raw) => {
		const clean = sanitizeDecimalInput(raw);
		if (!clean) {
			setPrimaryPrincipalInput('');
			setPrimaryShareInput('');
			return;
		}
		const total = parseCleanNumber(totalPrincipalInput);
		let num = parseCleanNumber(clean);
		const secSum = secondaryAccounts.reduce((s, r) => s + parseCleanNumber(r.amount), 0);
		const maxAllowed =
			total > 0
				? secondaryAccounts.length === 1
					? total
					: Math.max(0, Number((total - secSum).toFixed(2)))
				: Infinity;
		const clamped = total > 0 && num > maxAllowed;
		if (clamped) num = maxAllowed;

		setPrimaryPrincipalInput(formatIndianNumber(clamped ? String(num) : clean));

		if (total > 0) {
			const priPct = (num / total) * 100;
			setPrimaryShareInput(formatPct(priPct));

			if (secondaryAccounts.length === 1) {
				const secAmt = Math.max(0, Number((total - num).toFixed(2)));
				setSecondaryAccounts((prev) =>
					prev.map((row) => ({
						...row,
						amount: formatIndianNumber(String(secAmt)),
						sharePercent: formatPct((secAmt / total) * 100),
					}))
				);
			}
		}
	};

	const handlePrimaryShareChange = (raw) => {
		const clean = sanitizeDecimalInput(raw);
		if (!clean) {
			setPrimaryShareInput('');
			setPrimaryPrincipalInput('');
			return;
		}
		const total = parseCleanNumber(totalPrincipalInput);
		const secPctSum = secondaryAccounts.reduce((s, r) => s + parseCleanNumber(r.sharePercent), 0);
		const maxPct = secondaryAccounts.length === 1 ? 100 : Math.max(0, Number((100 - secPctSum).toFixed(4)));
		let pct = parseCleanNumber(clean);
		const clamped = pct > maxPct;
		if (clamped) pct = maxPct;

		setPrimaryShareInput(clamped ? formatPct(pct) : clean);

		if (total > 0) {
			const priAmt = Number(((pct / 100) * total).toFixed(2));
			setPrimaryPrincipalInput(formatIndianNumber(String(priAmt)));
			if (secondaryAccounts.length === 1) {
				const secAmt = Math.max(0, Number((total - priAmt).toFixed(2)));
				setSecondaryAccounts((prev) =>
					prev.map((row) => ({
						...row,
						amount: formatIndianNumber(String(secAmt)),
						sharePercent: formatPct(Math.max(0, 100 - pct)),
					}))
				);
			}
		}
	};

	const handleUpdateSecondaryRow = (id, field, rawValue) => {
		if (field === 'accountName') {
			setSecondaryAccounts((prev) => prev.map((r) => (r.id === id ? { ...r, accountName: rawValue } : r)));
			return;
		}

		const total = parseCleanNumber(totalPrincipalInput);
		const otherAmtSum = secondaryAccounts
			.filter((r) => r.id !== id)
			.reduce((s, r) => s + parseCleanNumber(r.amount), 0);
		const otherPctSum = secondaryAccounts
			.filter((r) => r.id !== id)
			.reduce((s, r) => s + parseCleanNumber(r.sharePercent), 0);

		if (field === 'amount') {
			const clean = sanitizeDecimalInput(rawValue);
			if (!clean) {
				setSecondaryAccounts((prev) =>
					prev.map((r) => (r.id === id ? { ...r, amount: '', sharePercent: '' } : r))
				);
				if (total > 0) {
					const newPri = Math.max(0, Number((total - otherAmtSum).toFixed(2)));
					setPrimaryPrincipalInput(formatIndianNumber(String(newPri)));
					setPrimaryShareInput(formatPct((newPri / total) * 100));
				}
				return;
			}

			let num = parseCleanNumber(clean);
			const maxAllowed = total > 0 ? Math.max(0, Number((total - otherAmtSum).toFixed(2))) : Infinity;
			const clamped = total > 0 && num > maxAllowed;
			if (clamped) num = maxAllowed;

			const formattedAmt = formatIndianNumber(clamped ? String(num) : clean);
			const shareStr = total > 0 ? formatPct((num / total) * 100) : '';

			setSecondaryAccounts((prev) =>
				prev.map((r) => (r.id === id ? { ...r, amount: formattedAmt, sharePercent: shareStr } : r))
			);
			if (total > 0) {
				const newPri = Math.max(0, Number((total - (num + otherAmtSum)).toFixed(2)));
				setPrimaryPrincipalInput(formatIndianNumber(String(newPri)));
				setPrimaryShareInput(formatPct((newPri / total) * 100));
			}
			return;
		}

		if (field === 'sharePercent') {
			const clean = sanitizeDecimalInput(rawValue);
			if (!clean) {
				setSecondaryAccounts((prev) =>
					prev.map((r) => (r.id === id ? { ...r, sharePercent: '', amount: '' } : r))
				);
				if (total > 0) {
					const newPri = Math.max(0, Number((total - otherAmtSum).toFixed(2)));
					setPrimaryPrincipalInput(formatIndianNumber(String(newPri)));
					setPrimaryShareInput(formatPct((newPri / total) * 100));
				}
				return;
			}

			let pct = parseCleanNumber(clean);
			const maxPct = Math.max(0, Number((100 - otherPctSum).toFixed(4)));
			const clamped = pct > maxPct;
			if (clamped) pct = maxPct;

			let amtStr = '';
			if (total > 0) {
				const rowAmt = Number(((pct / 100) * total).toFixed(2));
				amtStr = formatIndianNumber(String(rowAmt));
				const newPriPct = Math.max(0, 100 - (pct + otherPctSum));
				const newPriAmt = Math.max(0, Number((total - (rowAmt + otherAmtSum)).toFixed(2)));
				setPrimaryShareInput(formatPct(newPriPct));
				setPrimaryPrincipalInput(formatIndianNumber(String(newPriAmt)));
			}

			setSecondaryAccounts((prev) =>
				prev.map((r) =>
					r.id === id
						? { ...r, sharePercent: clamped ? formatPct(pct) : clean, amount: amtStr }
						: r
				)
			);
		}
	};

	const handleAddSecondaryRow = () => {
		setSecondaryAccounts((prev) => [
			...prev,
			{ id: Date.now() + Math.random(), accountName: '', amount: '', sharePercent: '' },
		]);
	};

	const handleRemoveSecondaryRow = (id) => {
		if (secondaryAccounts.length <= 1) return;
		const total = parseCleanNumber(totalPrincipalInput);
		setSecondaryAccounts((prev) => {
			const next = prev.filter((r) => r.id !== id);
			if (total > 0) {
				const secSum = next.reduce((s, r) => s + parseCleanNumber(r.amount), 0);
				const newPri = Math.max(0, Number((total - secSum).toFixed(2)));
				setPrimaryPrincipalInput(formatIndianNumber(String(newPri)));
				setPrimaryShareInput(formatPct((newPri / total) * 100));
			}
			return next;
		});
	};

	const resetCreateForm = () => {
		setLoanIdInput('');
		setClientNameInput('');
		setFollowerNameInput('');
		setLoanDateInput(getTodayDDMMYYYY());
		setTotalPrincipalInput('');
		setPrimaryLenderInput(primaryLenderOptions.length === 1 ? primaryLenderOptions[0] : '');
		setPrimaryPrincipalInput('');
		setPrimaryShareInput('');
		setSecondaryAccounts([{ id: 1, accountName: '', amount: '', sharePercent: '' }]);
		setInterestPerDayInput('');
		setTenureDaysInput('');
		setFormError('');
		setIsSubmittingLoan(false);
	};

	const handleOpenCreateModal = () => {
		resetCreateForm();
		setIsCreateOpen(true);
	};

	const handleCreateLoanSubmit = async (e) => {
		e.preventDefault();
		setFormError('');

		const clientName = clientNameInput.trim();
		const totalPrincipal = parseCleanNumber(totalPrincipalInput);
		const primaryLender = primaryLenderInput.trim();
		const primaryPrincipal = parseCleanNumber(primaryPrincipalInput);
		const primaryShare = parseCleanNumber(primaryShareInput);
		const interestPerDay = parseCleanNumber(interestPerDayInput);
		const optionalLoanId = loanIdInput.trim();

		if (!clientName) {
			setFormError('Client Name is required.');
			return;
		}
		if (totalPrincipal <= 0) {
			setFormError('Total Principal must be greater than 0.');
			return;
		}
		if (!primaryLender) {
			setFormError('Primary Lender is required.');
			return;
		}
		if (!isSuperAdmin && !isUserAssignedPrimaryAccount(primaryLender, userPermissions, availableAccountObjects)) {
			setFormError('You can only create loans for your assigned Primary Lender account(s).');
			return;
		}
		if (primaryPrincipal <= 0) {
			setFormError('Primary Principal must be greater than 0.');
			return;
		}

		const validSecondaries = [];
		for (let i = 0; i < secondaryAccounts.length; i += 1) {
			const row = secondaryAccounts[i];
			const name = (row.accountName || '').trim();
			const amt = parseCleanNumber(row.amount);
			const pct = parseCleanNumber(row.sharePercent);
			if (!name) {
				setFormError(`Select Secondary Lender for row #${i + 1}.`);
				return;
			}
			if (isAccountMatch(name, primaryLender, availableAccountObjects)) {
				setFormError('Primary Lender and Secondary Lender cannot be the same.');
				return;
			}
			if (validSecondaries.some((v) => isAccountMatch(v.accountName, name, availableAccountObjects))) {
				setFormError(`Duplicate Secondary Lender "${name}" is not allowed.`);
				return;
			}
			if (amt <= 0) {
				setFormError(`Secondary Principal for "${name}" must be greater than 0.`);
				return;
			}
			validSecondaries.push({
				accountName: name,
				principal: amt,
				amount: amt,
				sharePercent: pct > 0 ? pct : Number(((amt / totalPrincipal) * 100).toFixed(2)),
			});
		}

		const secPrincipalSum = validSecondaries.reduce((s, r) => s + r.principal, 0);
		if (Math.abs(primaryPrincipal + secPrincipalSum - totalPrincipal) > 1) {
			setFormError(
				`Primary Principal (${formatCurrency(primaryPrincipal)}) + Secondary Principal (${formatCurrency(
					secPrincipalSum
				)}) must equal Total Principal (${formatCurrency(totalPrincipal)}).`
			);
			return;
		}

		if (interestPerDayInput.trim() === '' || interestPerDay < 0) {
			setFormError('Enter a valid Interest/Day amount.');
			return;
		}

		const trimmedTenure = tenureDaysInput.trim();
		const parsedTenureDays = trimmedTenure !== '' ? parseInt(trimmedTenure, 10) : null;
		if (trimmedTenure !== '' && (!Number.isFinite(parsedTenureDays) || parsedTenureDays <= 0)) {
			setFormError('Enter a valid Tenure Days (must be greater than 0).');
			return;
		}

		setIsSubmittingLoan(true);
		try {
			const hasRef = Boolean(cleanLoanId(optionalLoanId));
			const check = await api.checkLoanSTIdExists(
				hasRef ? optionalLoanId : '',
				clientName,
				loanDateInput
			);
			if (check?.exists) {
				setFormError(check.message || 'A matching Joint Loan (ST) already exists.');
				setIsSubmittingLoan(false);
				return;
			}

			const res = await api.createJointLoanST({
				loan_ref_id: hasRef ? optionalLoanId : null,
				client_account_name: clientName,
				follower: followerNameInput.trim(),
				loan_date: loanDateInput || getTodayDDMMYYYY(),
				loan_amount: totalPrincipal,
				primary_account_name: primaryLender,
				primary_account_amount: primaryPrincipal,
				primary_account_share:
					primaryShare > 0 ? primaryShare : Number(((primaryPrincipal / totalPrincipal) * 100).toFixed(2)),
				secondaryAccounts: validSecondaries,
				interest_per_day: interestPerDay,
				tenure_days: parsedTenureDays,
				is_super_admin: isSuperAdmin,
				role: activeUser?.role,
				employee_code: activeUser?.employee_code,
				requester_name: activeUser?.name || activeUser?.employee_code || 'Staff Officer',
			});

			await loadAllData(false);
			setIsCreateOpen(false);
			setCurrentPage(1);

			const createdId = res?.loan?.loan_ref_id || res?.loan?.id || 'ST Loan';
			const isAuto = Boolean(res?.is_auto_approved || isSuperAdmin);
			const secMgr = res?.sec_manager_name || 'Secondary Manager';
			showBottomRightAlert(
				isAuto
					? `Joint Loan (ST) ${createdId} created and activated immediately.`
					: `Joint Loan (ST) ${createdId} created. Approval request sent to ${secMgr}.`
			);
			if (!isAuto && res?.loan) {
				notifyNewLoanApproval(res.loan, secMgr);
			}
			window.dispatchEvent(new CustomEvent('loanDesk_notifications_updated'));
			window.dispatchEvent(new CustomEvent('loanDesk_loans_updated'));
			window.dispatchEvent(new Event('loan_updated'));
		} catch (err) {
			setFormError(err.message || 'Failed to create Joint Loan (ST).');
		} finally {
			setIsSubmittingLoan(false);
		}
	};

	const handleConfirmDelete = async () => {
		if (!loanToDelete || isDeletingLoan) return;
		setIsDeletingLoan(true);
		try {
			await api.deleteJointLoanST(loanToDelete.db_id || loanToDelete.id, {
				db_id: loanToDelete.db_id,
			});
			setLoans((prev) => prev.filter((l) => l.db_id !== loanToDelete.db_id));
			if (selectedLoan && selectedLoan.db_id === loanToDelete.db_id) {
				setSelectedLoan(null);
			}
			setLoanToDelete(null);
			showBottomRightAlert('Joint Loan (ST) deleted.');
			window.dispatchEvent(new CustomEvent('loanDesk_notifications_updated'));
			window.dispatchEvent(new CustomEvent('loanDesk_loans_updated'));
		} catch (err) {
			showBottomRightAlert(err.message || 'Failed to delete loan.');
		} finally {
			setIsDeletingLoan(false);
		}
	};

	const hasActiveFilters =
		statusFilter !== 'ALL' ||
		accountFilter !== 'ALL' ||
		Boolean(dateRangeFilter.startDate) ||
		Boolean(dateRangeFilter.endDate) ||
		Boolean(internalSearchQuery);

	const handleResetFilters = () => {
		setStatusFilter('ALL');
		setAccountFilter('ALL');
		setDateRangeFilter({ startDate: '', endDate: '' });
		setInternalSearchQuery('');
	};

	// Live modal allocation summary
	const formAllocation = useMemo(() => {
		const total = parseCleanNumber(totalPrincipalInput);
		const priAmt = parseCleanNumber(primaryPrincipalInput);
		const secAmt = secondaryAccounts.reduce((s, r) => s + parseCleanNumber(r.amount), 0);
		const allocated = priAmt + secAmt;
		const remaining = total - allocated;
		const ratePerLakh = parseCleanNumber(interestPerDayInput);
		const priIntDay = calcSTPartnerDailyInt(priAmt, ratePerLakh);
		const secIntDaySum = secondaryAccounts.reduce(
			(s, r) => s + calcSTPartnerDailyInt(parseCleanNumber(r.amount), ratePerLakh),
			0
		);
		const intDay =
			total > 0 && ratePerLakh > 0
				? calcSTPartnerDailyInt(total, ratePerLakh)
				: Number((priIntDay + secIntDaySum).toFixed(2));
		return {
			total,
			lakhsFactor: total > 0 ? total / 100000 : 0,
			priAmt,
			secAmt,
			allocated,
			remaining,
			isBalanced: total > 0 && Math.abs(remaining) <= 1,
			ratePerLakh,
			intDay,
			priIntDay,
			secIntDaySum: Number(secIntDaySum.toFixed(2)),
		};
	}, [totalPrincipalInput, primaryPrincipalInput, secondaryAccounts, interestPerDayInput]);

	// Render full-page details view if a loan is selected
	if (selectedLoan) {
		return (
			<>
				<JointLoanSTDetailsPage
					loan={selectedLoan}
					onBack={() => setSelectedLoan(null)}
					onUpdateLoan={(updated) => {
						const normalized = updated
							? { ...updated, status: getEffectiveSTLoanStatus(updated) }
							: updated;
						setLoans((prev) => prev.map((l) => (l.db_id === normalized.db_id ? normalized : l)));
						setSelectedLoan(normalized);
					}}
					onDeleteLoan={(target) => setLoanToDelete(target)}
					userPermissions={userPermissions}
					isSecondaryLoan={isLoanSecondaryForUser(
						selectedLoan,
						userPermissions,
						accountRoleFilter,
						availableAccountObjects
					)}
					currentUser={activeUser}
					availableAccountObjects={availableAccountObjects}
				/>
				{/* Delete Confirmation Modal */}
				{loanToDelete && (
					<DeleteSTLoanModal
						loan={loanToDelete}
						isDeleting={isDeletingLoan}
						onCancel={() => !isDeletingLoan && setLoanToDelete(null)}
						onConfirm={handleConfirmDelete}
					/>
				)}
			</>
		);
	}

	return (
		<div className="flex flex-col w-full gap-space-lg font-sans">
			{/* Top Header & Page Title (JointLoan.jsx style) */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<div className="flex items-center gap-3">
						<div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shadow-xs">
							<span className="material-symbols-outlined text-[24px]">print_portrait_short</span>
						</div>
						<div>
							<h1 className="text-[24px] font-extrabold text-slate-900 tracking-tight leading-tight">
								Short Term (JL) Portfolio
							</h1>
							<p className="text-[12px] text-slate-500 mt-0.5">
								Short-term multi-party facilities with per-day interest calculation &amp; partner share tracking
							</p>
						</div>
					</div>
				</div>

				<div className="flex items-center gap-space-sm flex-wrap">
					{syncFeedback && (
						<span className="text-[12px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-xl ring-1 ring-emerald-200 flex items-center gap-1 transition-all">
							<span className="material-symbols-outlined text-[16px] text-emerald-600">check_circle</span>
							{syncFeedback}
						</span>
					)}

					{/* Role Toggle Button Group: All, Primary, Secondary */}
					<div className="inline-flex items-center p-1 bg-surface-container-low rounded-xl border border-slate-200/80 shadow-2xs">
						<button
							type="button"
							onClick={() => setAccountRoleFilter('all')}
							className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-[12px] transition-all cursor-pointer ${
								accountRoleFilter === 'all'
									? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
									: 'text-slate-600 hover:text-slate-900 hover:bg-surface-container/50'
							}`}
						>
							<span>All</span>
							<span
								className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
									accountRoleFilter === 'all'
										? 'bg-slate-100 text-slate-800 ring-1 ring-slate-200'
										: 'bg-slate-200/70 text-slate-600'
								}`}
							>
								{roleCounts.all}
							</span>
						</button>

						<button
							type="button"
							onClick={() => setAccountRoleFilter('primary')}
							className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-[12px] transition-all cursor-pointer ${
								accountRoleFilter === 'primary'
									? 'bg-white text-emerald-700 shadow-xs ring-1 ring-emerald-200/70'
									: 'text-slate-600 hover:text-slate-900 hover:bg-surface-container/50'
							}`}
						>
							<span className="w-2 h-2 rounded-full bg-emerald-500"></span>
							<span>Primary</span>
							<span
								className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
									accountRoleFilter === 'primary'
										? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-200'
										: 'bg-slate-200/70 text-slate-600'
								}`}
							>
								{roleCounts.primary}
							</span>
						</button>

						<button
							type="button"
							onClick={() => setAccountRoleFilter('secondary')}
							className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-[12px] transition-all cursor-pointer ${
								accountRoleFilter === 'secondary'
									? 'bg-white text-purple-700 shadow-xs ring-1 ring-purple-200/70'
									: 'text-slate-600 hover:text-slate-900 hover:bg-surface-container/50'
							}`}
						>
							<span className="w-2 h-2 rounded-full bg-purple-500"></span>
							<span>Secondary</span>
							<span
								className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
									accountRoleFilter === 'secondary'
										? 'bg-purple-100 text-purple-800 ring-1 ring-purple-200'
										: 'bg-slate-200/70 text-slate-600'
								}`}
							>
								{roleCounts.secondary}
							</span>
						</button>
					</div>

					{/* Export Dropdown */}
					<div ref={exportDropdownRef} className="relative inline-block text-left">
						<button
							type="button"
							onClick={() => setIsExportDropdownOpen((prev) => !prev)}
							disabled={filteredLoans.length === 0}
							className="flex items-center gap-1.5 bg-blue-700 hover:bg-blue-900 text-white border border-slate-200/80 px-3 py-2 rounded-xl font-bold text-[12.5px] shadow-xs transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
						>
							<span className="material-symbols-outlined text-[18px] text-white">download</span>
							<span>Export</span>
							<span className="material-symbols-outlined text-[16px] text-white/80">
								{isExportDropdownOpen ? 'expand_less' : 'expand_more'}
							</span>
						</button>

						{isExportDropdownOpen && (
							<div className="absolute right-0 top-full mt-1.5 z-50 min-w-[210px] bg-white rounded-2xl shadow-xl ring-1 ring-slate-200/90 p-1.5 flex flex-col gap-1">
								<button
									type="button"
									onClick={() => {
										setIsExportDropdownOpen(false);
										exportSTLoansToExcel(filteredLoans, 'Joint_Loan_ST_Portfolio.xlsx');
									}}
									className="flex items-center gap-2.5 p-2 rounded-xl text-left bg-emerald-50 text-emerald-700 font-bold text-[12.5px] cursor-pointer hover:bg-emerald-100 transition-colors"
								>
									<span className="material-symbols-outlined text-[18px]">summarize</span>
									<span>Export ST Excel (.xlsx)</span>
								</button>
							</div>
						)}
					</div>

					<button
						type="button"
						onClick={handleOpenCreateModal}
						className="flex items-center gap-1.5 bg-primary-container hover:bg-primary text-on-primary px-3 py-2 rounded-xl font-bold text-[12.5px] shadow-sm transition-all active:scale-95 cursor-pointer"
					>
						<span className="material-symbols-outlined text-[18px]">add</span>
						<span>New Loan</span>
					</button>
				</div>
			</div>

			{/* KPI Summary Cards */}
			<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-space-md">
				{[
					{
						key: 'ALL',
						label: 'Total Loans',
						icon: 'print_portrait_short',
						iconClass: 'text-primary',
						activeClass: 'ring-1 ring-primary/80 bg-primary/5 shadow-md',
						hoverClass: 'ring-slate-200/80 hover:ring-primary/40',
						titleActive: 'text-primary font-extrabold',
						count: kpiStats.totalCount,
						amount: kpiStats.totalCapital,
						subText: 'total portfolio',
						amountClass: 'font-bold text-primary',
					},
					{
						key: 'Active',
						label: 'Active Loans',
						icon: 'hub',
						iconClass: 'text-emerald-600',
						activeClass: 'ring-1 ring-emerald-500 bg-emerald-50/30 shadow-md',
						hoverClass: 'ring-slate-200/80 hover:ring-emerald-300',
						titleActive: 'text-emerald-700 font-extrabold',
						count: kpiStats.activeCount,
						amount: kpiStats.activeCapital,
						subText: 'in servicing',
						amountClass: 'font-bold text-emerald-700',
					},
					{
						key: 'Closed',
						label: 'Closed Loans',
						icon: 'task_alt',
						iconClass: 'text-slate-500',
						activeClass: 'ring-1 ring-slate-600 bg-slate-100 shadow-md',
						hoverClass: 'ring-slate-200/80 hover:ring-slate-400',
						titleActive: 'text-slate-800 font-extrabold',
						count: kpiStats.closedCount,
						amount: kpiStats.closedCapital,
						subText: 'settled',
						amountClass: 'font-bold text-slate-700',
					},
					{
						key: 'Pending',
						label: 'Pending',
						icon: 'pending_actions',
						iconClass: 'text-amber-600',
						activeClass: 'ring-1 ring-amber-500 bg-amber-50/30 shadow-md',
						hoverClass: 'ring-slate-200/80 hover:ring-amber-300',
						titleActive: 'text-amber-800 font-extrabold',
						count: kpiStats.pendingCount,
						amount: kpiStats.pendingCapital,
						subText: 'awaiting approval',
						amountClass: 'font-bold text-amber-700',
					},
				].map((card) => {
					const isSelected = statusFilter === card.key;
					const nextFilter = card.key === 'ALL' ? 'ALL' : isSelected ? 'ALL' : card.key;
					return (
						<div
							key={card.key}
							onClick={() => setStatusFilter(nextFilter)}
							className={`bg-surface-container-lowest rounded-2xl p-space-md shadow-sm ring-1 transition-all cursor-pointer hover:shadow-md flex flex-col justify-between ${
								isSelected ? card.activeClass : card.hoverClass
							}`}
						>
							<div className="flex items-center justify-between text-slate-500 font-bold text-[12px] uppercase tracking-wider">
								<span className={isSelected ? card.titleActive : ''}>{card.label}</span>
								<span className={`material-symbols-outlined text-[20px] ${card.iconClass}`}>
									{card.icon}
								</span>
							</div>
							<div className="my-2">
								<div className="font-extrabold text-[28px] text-slate-900 leading-tight">{card.count}</div>
								<div className="flex items-center gap-1 text-[12px] mt-1">
									<span className={card.amountClass}>{formatCurrency(card.amount)}</span>
									<span className="text-slate-500">{card.subText}</span>
								</div>
							</div>
						</div>
					);
				})}
			</div>

			{/* Main Card: Controls, Filters & Table */}
			<div className="bg-white rounded-3xl p-5 sm:p-6 shadow-sm ring-1 ring-slate-200/80 flex flex-col gap-5">
				<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
					<div className="flex items-center flex-wrap gap-2.5">
						<ModernStatusDropdown
							value={statusFilter}
							onChange={setStatusFilter}
							options={statusFilterOptions}
						/>
						<ModernAccountDropdown
							value={accountFilter}
							onChange={setAccountFilter}
							options={accountFilterOptions}
						/>
						<ModernDateRangeCalendar
							startDate={dateRangeFilter.startDate}
							endDate={dateRangeFilter.endDate}
							onChange={setDateRangeFilter}
						/>
						{hasActiveFilters && (
							<button
								type="button"
								onClick={handleResetFilters}
								className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs font-bold transition-all cursor-pointer shadow-2xs"
							>
								<span className="material-symbols-outlined text-[15px]">filter_list_off</span>
								<span>Reset All</span>
							</button>
						)}
					</div>

					<div className="relative min-w-[200px] sm:w-64">
						<span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
							search
						</span>
						<input
							type="text"
							value={internalSearchQuery}
							onChange={(e) => setInternalSearchQuery(e.target.value)}
							placeholder="Search borrower, follower, ID, amount..."
							className="w-full h-9 pl-8 pr-8 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:bg-white placeholder:text-slate-400 font-medium"
						/>
						{internalSearchQuery && (
							<button
								type="button"
								onClick={() => setInternalSearchQuery('')}
								className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
							>
								<span className="material-symbols-outlined text-[16px]">close</span>
							</button>
						)}
					</div>
				</div>

				<div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
					<table className="w-full text-left border-collapse">
						<thead>
							<tr className="bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
								<th className="py-3 px-4 text-center w-14">#</th>
								<th className="py-3 px-4 whitespace-nowrap">Loan ID</th>
								<th className="py-3 px-4 whitespace-nowrap">Loan Date</th>
								<th className="py-3 px-4 whitespace-nowrap">Client Name</th>
								<th className="py-3 px-4 whitespace-nowrap">Follower</th>
								<th className="py-3 px-4 whitespace-nowrap">Primary</th>
								<th className="py-3 px-4 whitespace-nowrap">Principal</th>
								<th className="py-3 px-4 whitespace-nowrap">Int / Day</th>
								<th className="py-3 px-4 whitespace-nowrap">Days</th>
								<th className="py-3 px-4 whitespace-nowrap">Status</th>
								<th className="py-3 px-4 whitespace-nowrap text-right">Action</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-slate-100 text-[13px] bg-white">
							{isLoadingLoans ? (
								<TableLoader colSpan={11} text="Loading joint loans (ST)..." size="lg" />
							) : filteredLoans.length === 0 ? (
								<tr>
									<td colSpan="11" className="py-16 text-center">
										<div className="max-w-sm mx-auto">
											<div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
												<span className="material-symbols-outlined text-[28px]">search_off</span>
											</div>
											<h3 className="text-sm font-bold text-slate-800">No short term loans (JL) found</h3>
											<p className="text-xs text-slate-500 mt-1">
												{hasActiveFilters
													? 'No loans match your current filter and search criteria.'
													: 'Click "New Loan" to create a short-term daily-interest joint loan.'}
											</p>
											{hasActiveFilters && (
												<button
													type="button"
													onClick={handleResetFilters}
													className="mt-3 text-xs font-bold text-primary hover:underline cursor-pointer"
												>
													Clear filters
												</button>
											)}
										</div>
									</td>
								</tr>
							) : (
								paginatedLoans.map((loan, idx) => {
									const canAccess = canUserAccessLoan(
										loan,
										activeUser,
										userPermissions,
										availableAccountObjects,
										allUsers
									);
									const badge = getStatusBadge(getEffectiveSTLoanStatus(loan));
									const primaryTag = loan.primary || loan.primaryAccountName || 'N/A';
									const canDelete =
										Boolean(userPermissions?.isAdmin) ||
										checkLoanMatchesUserPrimary(
											loan,
											userPermissions?.primary,
											availableAccountObjects
										);

									return (
										<tr
											key={loan.db_id || loan.id || idx}
											onClick={() => {
												if (!canAccess) {
													setAccessRestrictedModal({ isOpen: true, loan });
												} else {
													setSelectedLoan(loan);
												}
											}}
											className="hover:bg-slate-50/90 transition-colors cursor-pointer group"
										>
											<td className="py-3 px-4 text-center font-bold text-slate-400 text-xs">
												{startIndex + idx + 1}
											</td>
											<td className="py-3 px-4 whitespace-nowrap">
												<span className=" text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md">
													{loan.loan_ref_id || loan.id}
												</span>
											</td>
											<td className="py-3 px-4 whitespace-nowrap text-slate-600 font-medium">
												{formatLoanDate(loan.loan_date)}
											</td>
											<td className="py-3 px-4 font-extrabold text-slate-900 group-hover:text-primary transition-colors">
												{loan.client_account_name || '-'}
											</td>
											<td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
												{loan.follower || loan.follower_name || '—'}
											</td>
											<td className="py-3 px-4 whitespace-nowrap">
												<span
													className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-extrabold ring-1 ${getPrimaryTagColor(
														primaryTag,
														availableAccountObjects
													)}`}
												>
													{primaryTag}
												</span>
											</td>
											<td className="py-3 px-4 whitespace-nowrap font-extrabold text-slate-900 ">
												{formatCurrency(loan.amount)}
											</td>
											<td className="py-3 px-4 whitespace-nowrap font-bold text-orange-700 ">
												{(() => {
													const rowDaily = getSTLoanDailySummary(loan);
													return (
														<>
															<div>{formatCurrency(rowDaily.initialDailyTotal)}/d</div>
															<div className="text-[10.5px] font-semibold text-slate-400">
																{formatCurrency(rowDaily.ratePerLakh)} / 1L
															</div>
														</>
													);
												})()}
											</td>
											<td className="py-3 px-4 whitespace-nowrap">
												{(() => {
													const startDt = parseDDMMYYYYDate(loan.loan_date);
													const todayNow = new Date();
													const todayMid = new Date(
														todayNow.getFullYear(),
														todayNow.getMonth(),
														todayNow.getDate()
													);
													const closedDt =
														loan.status === 'Closed' && loan.closed_date
															? parseDDMMYYYYDate(loan.closed_date)
															: null;
													const endMid = closedDt || todayMid;
													const actualDays = startDt
														? Math.max(0, Math.round((endMid - startDt) / (1000 * 60 * 60 * 24)))
														: Number(loan.days_elapsed || 0);
													const tenureDays = Number(loan.tenure_days ?? loan.tenureDays ?? 0);
													const crossedDays = tenureDays > 0 ? Math.max(0, actualDays - tenureDays) : 0;
													const leftDays = tenureDays > 0 ? Math.max(0, tenureDays - actualDays) : 0;

													return (
														<>
															<div className="font-extrabold text-[13px] leading-tight">
																<span className="text-slate-600">
																	{tenureDays > 0 ? `${tenureDays}d` : '—'}
																</span>
																<span className="text-slate-400 font-semibold mx-1">/</span>
																<span
																	className={
																		crossedDays > 0
																			? 'text-rose-600'
																			: loan.status === 'Closed'
																				? 'text-emerald-700'
																				: 'text-slate-900'
																	}
																>
																	{actualDays}d
																</span>
															</div>
															<div className="text-[10.5px] font-semibold mt-0.5">
																{crossedDays > 0 ? (
																	<span className="text-rose-600 font-bold">+{crossedDays}d crossed</span>
																) : (
																	<span className="text-slate-400">Tenure / Actual</span>
																)}
															</div>
														</>
													);
												})()}
											</td>
											<td className="py-3 px-4 whitespace-nowrap">
												<span
													className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${badge.color}`}
												>
													<span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`}></span>
													<span>{loan.status}</span>
												</span>
											</td>
											<td className="py-3 px-4 text-right whitespace-nowrap">
												<div className="flex items-center justify-end">
													<button
														type="button"
														disabled={!canDelete}
														onClick={(e) => {
															e.stopPropagation();
															if (canDelete) setLoanToDelete(loan);
														}}
														className={`flex items-center justify-center p-1.5 rounded-lg transition-colors ${
															!canDelete
																? 'text-slate-300 cursor-not-allowed opacity-40'
																: 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer'
														}`}
														title={canDelete ? 'Delete loan' : 'Delete disabled'}
													>
														<span className="material-symbols-outlined" style={{ fontSize: '18px' }}>
															delete
														</span>
													</button>
												</div>
											</td>
										</tr>
									);
								})
							)}
						</tbody>
					</table>

					{/* Pagination Footer */}
					<div className="border-t border-slate-100 px-4 py-3 sm:px-5 sm:py-3.5 bg-slate-50/50 rounded-b-2xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 select-none">
						<div className="flex items-center gap-2 text-slate-500 font-medium text-center sm:text-left">
							<span>
								Showing{' '}
								<span className="font-bold text-slate-900">{totalItems === 0 ? 0 : startIndex + 1}</span>{' '}
								to <span className="font-bold text-slate-900">{endIndex}</span> of{' '}
								<span className="font-bold text-slate-900">{totalItems}</span> loans
							</span>
							{totalItems !== userPermittedLoans.length && (
								<span className="text-[11px] font-semibold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full ring-1 ring-slate-200/70">
									{userPermittedLoans.length} total
								</span>
							)}
						</div>

						<div className="flex items-center gap-1">
							<button
								type="button"
								onClick={() => setCurrentPage(1)}
								disabled={currentPage === 1}
								className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
							>
								<span className="material-symbols-outlined text-[18px]">first_page</span>
							</button>
							<button
								type="button"
								onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
								disabled={currentPage === 1}
								className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
							>
								<span className="material-symbols-outlined text-[18px]">chevron_left</span>
							</button>
							<div className="flex items-center gap-1 mx-0.5">
								{getPageNumbers().map((page, pIdx) =>
									page === '...' ? (
										<span
											key={`ellipsis-${pIdx}`}
											className="h-8 w-6 flex items-center justify-center text-slate-400 font-bold text-[12px]"
										>
											…
										</span>
									) : (
										<button
											key={page}
											type="button"
											onClick={() => setCurrentPage(page)}
											className={`h-8 min-w-[32px] px-2 flex items-center justify-center rounded-xl text-[12px] font-bold transition-all active:scale-95 cursor-pointer ${
												page === currentPage
													? 'bg-primary text-white shadow-xs'
													: 'text-slate-700 hover:text-slate-900 hover:bg-white'
											}`}
										>
											{page}
										</button>
									)
								)}
							</div>
							<button
								type="button"
								onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
								disabled={currentPage === totalPages || totalItems === 0}
								className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
							>
								<span className="material-symbols-outlined text-[18px]">chevron_right</span>
							</button>
							<button
								type="button"
								onClick={() => setCurrentPage(totalPages)}
								disabled={currentPage === totalPages || totalItems === 0}
								className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
							>
								<span className="material-symbols-outlined text-[18px]">last_page</span>
							</button>
						</div>
					</div>
				</div>
			</div>

			{/* New Joint Loan (ST) Create Modal */}
			{isCreateOpen && (
				<div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm font-sans overscroll-contain">
					<div className="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col shadow-2xl ring-1 ring-slate-200 overflow-hidden">
						<div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex-shrink-0">
							<div>
								<div className="flex items-center gap-2.5">
									<h3 className="font-bold text-[18px] text-slate-900">New Short Term (JL)</h3>
									{!userPermissions.isAdmin && userPermissions.primary?.length > 0 && (
										<span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md ring-1 ring-emerald-300">
											<span className="material-symbols-outlined text-[13px] text-emerald-600">verified_user</span>
											<span>Assigned: {userPermissions.primary.join(', ')}</span>
										</span>
									)}
								</div>
								<p className="text-[12px] text-slate-500 mt-0.5">
									Enter principal split and per-day interest. Share % calculates automatically when amounts are entered.
								</p>
							</div>
							<button
								type="button"
								onClick={() => !isSubmittingLoan && setIsCreateOpen(false)}
								className="p-1 h-9 w-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
							>
								<span className="material-symbols-outlined">close</span>
							</button>
						</div>

						<form onSubmit={handleCreateLoanSubmit} className="flex flex-col min-h-0 overflow-hidden">
							<div className="overflow-y-auto overscroll-contain px-6 py-4 space-y-4">
								{/* Row 1: Loan ID (optional) & Loan Date */}
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Loan ID <span className="text-slate-400 font-normal normal-case">(Optional)</span>
										</label>
										<input
											type="text"
											value={loanIdInput}
											onChange={(e) => setLoanIdInput(e.target.value.toUpperCase())}
											placeholder="e.g. STJL00001"
											className="w-full h-[42px] px-3 rounded-xl text-[13px]  font-bold uppercase bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 text-slate-900 shadow-2xs"
										/>
									</div>

									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Loan Date <span className="text-rose-500">*</span>
										</label>
										<EditableDateCell
											value={loanDateInput}
											onChange={setLoanDateInput}
											placeholder="dd-mm-yyyy"
											align="right"
											fullWidth={true}
										/>
									</div>
								</div>

								{/* Row 2: Client Name (Full Width) */}
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Client Name <span className="text-rose-500">*</span>
										</label>
										<input
											type="text"
											required
											value={clientNameInput}
											onChange={(e) => setClientNameInput(e.target.value)}
											placeholder="Enter client name"
											className="w-full h-10 px-3 rounded-xl text-[13px] font-semibold bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 text-slate-900 shadow-2xs"
										/>
									</div>
									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Follower <span className="text-slate-400 font-normal normal-case">(Optional)</span>
										</label>
										<FollowerSelect
											value={followerNameInput}
											onChange={setFollowerNameInput}
											followers={managedFollowers}
										/>
									</div>
								</div>

								{/* Row 3: Total Principal, Interest/Day & Tenure Days */}
								<div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Total Principal (₹) <span className="text-rose-500">*</span>
										</label>
										<div className="relative">
											<span className="absolute left-3 top-2.5 text-[13px] font-bold text-slate-400">₹</span>
											<input
												type="text"
												inputMode="decimal"
												required
												value={totalPrincipalInput}
												onChange={(e) => handleTotalPrincipalChange(e.target.value)}
												placeholder="10,00,000"
												className="w-full h-10 pl-7 pr-3 rounded-xl text-[13px] font-extrabold bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 text-slate-900 shadow-2xs"
											/>
										</div>
									</div>

									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Interest / Day (per ₹1 Lakh) <span className="text-rose-500">*</span>
										</label>
										<div className="relative">
											<span className="absolute left-3 top-2.5 text-[13px] font-bold text-slate-400">₹</span>
											<input
												type="text"
												inputMode="decimal"
												required
												value={interestPerDayInput}
												onChange={(e) =>
													setInterestPerDayInput(
														formatIndianNumber(sanitizeDecimalInput(e.target.value))
													)
												}
												placeholder="100"
												className="w-full h-10 pl-7 pr-20 rounded-xl text-[13px] font-extrabold bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 text-orange-700 shadow-2xs"
											/>
											<span className="absolute right-3 top-2.5 text-[11px] font-bold text-slate-400 pointer-events-none">
												/ 1L / day
											</span>
										</div>
									</div>

									<div>
										<label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
											Tenure Days
										</label>
										<div className="relative">
											<input
												type="number"
												min="1"
												step="1"
												value={tenureDaysInput}
												onChange={(e) => setTenureDaysInput(e.target.value.replace(/[^0-9]/g, ''))}
												placeholder="30"
												className="w-full h-10 pl-3 pr-14 rounded-xl text-[13px] font-extrabold bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 text-slate-900 shadow-2xs"
											/>
											<span className="absolute right-3 top-2.5 text-[11px] font-bold text-slate-400 pointer-events-none">
												Days
											</span>
										</div>
									</div>
								</div>

								{/* Primary Lender Allocation */}
								<div className="p-3.5 rounded-2xl bg-emerald-50/40 border border-emerald-200/80 space-y-2.5">
									<div className="flex items-center justify-between">
										<span className="text-[11.5px] font-extrabold text-emerald-900 uppercase tracking-wider">
											Primary Lender Allocation
										</span>
										{formAllocation.priIntDay > 0 && (
											<span className="text-[11px] font-bold text-emerald-700 bg-white px-2 py-0.5 rounded-md border border-emerald-200">
												{formatCurrency(formAllocation.priIntDay)}/day
											</span>
										)}
									</div>

									<div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
										<div className="flex-1">
											<label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
												Primary Lender <span className="text-rose-500">*</span>
											</label>
											<ModernAccountSelect
												value={primaryLenderInput}
												onChange={(val) => setPrimaryLenderInput(val)}
												options={primaryLenderOptions.filter((opt) => {
													if (primaryLenderInput && isAccountMatch(opt, primaryLenderInput, availableAccountObjects)) {
														return true;
													}
													return !secondaryAccounts.some(
														(sec) => sec.accountName && isAccountMatch(sec.accountName, opt, availableAccountObjects)
													);
												})}
												placeholder="Select primary lender"
												accountObjects={availableAccountObjects}
											/>
										</div>

										<div className="w-full sm:w-44 flex-shrink-0">
											<label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
												Primary Principal (₹) <span className="text-rose-500">*</span>
											</label>
											<div className="relative">
												<span className="absolute left-3 top-2.5 text-[13px] font-bold text-slate-400">₹</span>
												<input
													type="text"
													inputMode="decimal"
													required
													value={primaryPrincipalInput}
													onChange={(e) => handlePrimaryPrincipalChange(e.target.value)}
													placeholder="7,00,000"
													className="w-full h-10 pl-7 pr-3 rounded-xl text-[13px] bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 font-semibold text-slate-800 shadow-xs"
												/>
											</div>
										</div>

										<div className="w-full sm:w-32 flex-shrink-0">
											<label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 whitespace-nowrap">
												Primary Share %
											</label>
											<div className="relative">
												<input
													type="text"
													inputMode="decimal"
													value={primaryShareInput}
													onChange={(e) => handlePrimaryShareChange(e.target.value)}
													placeholder="0"
													className="w-full h-10 pl-3 pr-7 rounded-xl text-[13px] bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 font-semibold text-slate-800 shadow-xs"
												/>
												<span className="absolute right-3 top-2.5 text-[13px] font-bold text-slate-400 pointer-events-none">
													%
												</span>
											</div>
										</div>
									</div>
								</div>

								{/* Secondary Lender(s) Allocation */}
								<div>
									<div className="flex items-center justify-between pb-2 mb-1">
										<div>
											<label className="block text-[12px] font-bold text-slate-700 uppercase tracking-wider">
												Secondary Lender(s) Allocation
											</label>
											<span className="text-[11px] text-slate-400">
												Share % updates automatically when principal amount is filled
											</span>
										</div>
										<button
											type="button"
											onClick={handleAddSecondaryRow}
											className="inline-flex items-center gap-1 text-[12px] font-bold px-3 py-1.5 rounded-xl text-primary hover:text-primary-container bg-primary/10 hover:bg-primary/20 active:scale-95 cursor-pointer transition-all"
										>
											<span className="material-symbols-outlined text-[16px]">add</span>
											<span>Add New</span>
										</button>
									</div>

									<div className="space-y-2.5">
										{secondaryAccounts.map((row, index) => {
											const secOptions = availableAccountNames
												.filter((opt) => {
													if (primaryLenderInput && isAccountMatch(opt, primaryLenderInput, availableAccountObjects)) {
														return false;
													}
													if (row.accountName && isAccountMatch(opt, row.accountName, availableAccountObjects)) {
														return true;
													}
													return !secondaryAccounts.some(
														(other) =>
															other.id !== row.id &&
															other.accountName &&
															isAccountMatch(other.accountName, opt, availableAccountObjects)
													);
												})
												.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

											return (
												<div
													key={row.id}
													className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80"
												>
													<span className="text-[11px] font-bold text-slate-400 w-5 text-center self-center flex-shrink-0">
														#{index + 1}
													</span>

													<div className="flex-1">
														<label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
															Secondary Lender <span className="text-rose-500">*</span>
														</label>
														<ModernAccountSelect
															value={row.accountName}
															onChange={(val) => handleUpdateSecondaryRow(row.id, 'accountName', val)}
															options={secOptions}
															placeholder="Select secondary lender"
															accountObjects={availableAccountObjects}
														/>
													</div>

													<div className="w-full sm:w-44 flex-shrink-0">
														<label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
															Secondary Principal (₹) <span className="text-rose-500">*</span>
														</label>
														<div className="relative">
															<span className="absolute left-3 top-2.5 text-[13px] font-bold text-slate-400">
																₹
															</span>
															<input
																type="text"
																inputMode="decimal"
																required
																value={row.amount}
																onChange={(e) => handleUpdateSecondaryRow(row.id, 'amount', e.target.value)}
																placeholder="3,00,000"
																className="w-full h-10 pl-7 pr-3 rounded-xl text-[13px] bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 font-semibold text-slate-800 shadow-xs"
															/>
														</div>
													</div>

													<div className="w-full sm:w-32 flex-shrink-0">
														<label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 whitespace-nowrap">
															Secondary Share %
														</label>
														<div className="relative">
															<input
																type="text"
																inputMode="decimal"
																value={row.sharePercent}
																onChange={(e) =>
																	handleUpdateSecondaryRow(row.id, 'sharePercent', e.target.value)
																}
																placeholder="0"
																className="w-full h-10 pl-3 pr-7 rounded-xl text-[13px] bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-primary/20 font-semibold text-slate-800 shadow-xs"
															/>
															<span className="absolute right-3 top-2.5 text-[13px] font-bold text-slate-400 pointer-events-none">
																%
															</span>
														</div>
													</div>

													{secondaryAccounts.length > 1 && (
														<button
															type="button"
															onClick={() => handleRemoveSecondaryRow(row.id)}
															className="h-10 w-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer flex-shrink-0"
															title="Remove secondary lender"
														>
															<span className="material-symbols-outlined text-[18px]">delete</span>
														</button>
													)}
												</div>
											);
										})}
									</div>
								</div>

								{/* Allocation & Per-Day Interest Preview Strip */}
								{formAllocation.total > 0 && (
									<div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs font-semibold">
										<div>
											{formAllocation.isBalanced ? (
												<span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-md ring-1 ring-emerald-200 font-bold">
													<span className="material-symbols-outlined text-[14px]">check_circle</span>
													100% Principal Allocated ({formatCurrency(formAllocation.total)})
												</span>
											) : (
												<span className="text-amber-700 font-bold">
													{formAllocation.remaining > 0
														? `Remaining to allocate: ${formatCurrency(formAllocation.remaining)}`
														: `Over-allocated by: ${formatCurrency(Math.abs(formAllocation.remaining))}`}
												</span>
											)}
										</div>
										{formAllocation.intDay > 0 && (
											<div className="text-slate-600 flex items-center gap-2">
												<span>Total Daily Interest:</span>
												<span className="font-extrabold text-orange-700">
													{formatCurrency(formAllocation.intDay)}/day
												</span>
											</div>
										)}
									</div>
								)}

								{formError && (
									<div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2.5 text-[12.5px]">
										<span className="material-symbols-outlined text-[20px] text-rose-500 shrink-0">error</span>
										<span>{formError}</span>
									</div>
								)}
							</div>

							<div className="flex items-center justify-end gap-3 px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex-shrink-0">
								<button
									type="button"
									onClick={() => !isSubmittingLoan && setIsCreateOpen(false)}
									className="px-4 py-2 rounded-xl text-[13px] font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={isSubmittingLoan}
									className="px-5 py-2 rounded-xl text-[13px] font-bold shadow-sm transition-all bg-primary-container hover:bg-primary text-on-primary active:scale-95 cursor-pointer disabled:opacity-60"
								>
									{isSubmittingLoan ? 'Saving...' : 'Submit Loan'}
								</button>
							</div>
						</form>
					</div>
				</div>
			)}

			{/* Delete Loan Modal */}
			{loanToDelete && (
				<DeleteSTLoanModal
					loan={loanToDelete}
					isDeleting={isDeletingLoan}
					onCancel={() => !isDeletingLoan && setLoanToDelete(null)}
					onConfirm={handleConfirmDelete}
				/>
			)}

			{/* Access Restricted Modal */}
			{accessRestrictedModal.isOpen && accessRestrictedModal.loan && (
				<div
					className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm font-sans overscroll-contain"
					onClick={() => setAccessRestrictedModal({ isOpen: false, loan: null })}
				>
					<div
						className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl ring-1 ring-slate-200 text-center"
						onClick={(e) => e.stopPropagation()}
					>
						<div className="w-12 h-12 mx-auto mb-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
							<span className="material-symbols-outlined text-[20px]">lock</span>
						</div>
						<h3 className="font-extrabold text-[18px] text-slate-900">Loan Locked (Pending Approval)</h3>
						<p className="text-[13px] text-slate-600 mt-2">
							Before final approval, this Joint Loan (ST) facility can only be opened by designated approval authorities.
						</p>
						<div className="mt-5 flex justify-end">
							<button
								type="button"
								onClick={() => setAccessRestrictedModal({ isOpen: false, loan: null })}
								className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-[13px] cursor-pointer"
							>
								Understood
							</button>
						</div>
					</div>
				</div>
			)}

			{/* Bottom-right Toast Alert */}
			{bottomAlert && (
				<div
					role="alert"
					className="fixed bottom-6 right-6 z-[100] max-w-lg flex items-center justify-between gap-3 px-5 py-3.5 bg-slate-900/95 text-white text-[13px] font-semibold rounded-2xl shadow-2xl border border-slate-700/80"
				>
					<div className="flex items-center gap-2.5">
						<span className="material-symbols-outlined text-emerald-400 text-[22px]">check_circle</span>
						<span>{bottomAlert}</span>
					</div>
					<button
						type="button"
						onClick={() => setBottomAlert(null)}
						className="p-1 text-slate-400 hover:text-white cursor-pointer"
					>
						<span className="material-symbols-outlined text-[18px]">close</span>
					</button>
				</div>
			)}
		</div>
	);
}

function DeleteSTLoanModal({ loan, isDeleting, onCancel, onConfirm }) {
	const badge = getStatusBadge(loan.status || 'Active');
	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm font-sans overscroll-contain"
			onClick={onCancel}
		>
			<div
				className="bg-white rounded-2xl max-w-lg w-full shadow-2xl ring-1 ring-slate-200 overflow-hidden"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="p-6 pb-4">
					<div className="flex items-start gap-4">
						<div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
							<span className="material-symbols-outlined text-[26px]">delete_forever</span>
						</div>
						<div>
							<h3 className="text-[17px] font-extrabold text-slate-900">Delete Loan Record?</h3>
							<p className="text-[12.5px] text-slate-500">
								Are you sure you want to delete this Joint Loan (ST)?
							</p>
						</div>
					</div>
					<div className="mt-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5 text-[12px]">
						<div className="flex items-center justify-between">
							<span className=" font-bold text-slate-800">{loan.loan_ref_id || loan.id}</span>
							<span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${badge.color}`}>
								<span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
								{loan.status}
							</span>
						</div>
						<div className="flex justify-between">
							<span className="text-slate-400">Client Name:</span>
							<span className="font-bold text-slate-800">{loan.client_account_name}</span>
						</div>
						<div className="flex justify-between">
							<span className="text-slate-400">Principal:</span>
							<span className="font-extrabold text-slate-900">{formatCurrency(loan.amount)}</span>
						</div>
					</div>
				</div>
				<div className="flex items-center justify-end gap-2.5 px-6 py-4 bg-slate-50 border-t border-slate-100">
					<button
						type="button"
						onClick={onCancel}
						disabled={isDeleting}
						className="px-4 py-2 rounded-xl text-[13px] font-semibold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
					>
						Cancel
					</button>
					<button
						type="button"
						onClick={onConfirm}
						disabled={isDeleting}
						className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-bold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer disabled:opacity-60"
					>
						<span className="material-symbols-outlined text-[16px]">delete</span>
						<span>{isDeleting ? 'Deleting...' : 'Delete Loan'}</span>
					</button>
				</div>
			</div>
		</div>
	);
}
