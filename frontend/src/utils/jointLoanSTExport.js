import _XLSX from 'xlsx-js-style';
import {
	getAccountAcronym,
	formatDisplayDate,
	resolveLoanPrimaryAccount,
	isAccountTagOrNameMatch,
	loanHasSecondaryAccount,
	getLoanSecondaryAccounts,
} from './jointLoanExport';

const XLSX = _XLSX?.default || _XLSX;

const BORDER_1PX = {
	top: { style: 'thin', color: { rgb: '000000' } },
	bottom: { style: 'thin', color: { rgb: '000000' } },
	left: { style: 'thin', color: { rgb: '000000' } },
	right: { style: 'thin', color: { rgb: '000000' } },
};

const getUniqueSheetName = (usedSheetNames, desired) => {
	let clean = String(desired || 'Sheet')
		.replace(/[\\/?*[\]:]/g, ' ')
		.trim()
		.slice(0, 31);
	if (!clean) clean = 'Sheet';
	let result = clean;
	let counter = 1;
	while (usedSheetNames.has(result.toLowerCase())) {
		result = `${clean.slice(0, 27)}_${counter++}`;
	}
	usedSheetNames.add(result.toLowerCase());
	return result;
};

const styleStatusColor = (statusStr) => {
	const st = String(statusStr || '').toUpperCase();
	if (st === 'CLOSED') return '047857';
	if (st.includes('OVERDUE')) return 'DC2626';
	if (st.includes('PENDING')) return 'EA580C';
	if (st === 'REJECTED') return '9F1239';
	if (st === 'ACTIVE') return '16A34A';
	return '0F172A';
};

const computeSTLoanMetrics = (loan, availableAccounts = []) => {
	const loanAmount = Number(loan.loan_amount ?? loan.amount ?? 0);
	const ratePerLakh = Number(loan.interest_per_lakh_per_day ?? loan.interest_per_day ?? 0);
	const daysElapsed = Number(loan.days_elapsed ?? 0);
	const accruedInt = Number(loan.accrued_interest ?? 0);

	const allPayments = Array.isArray(loan.payments) ? loan.payments : [];
	const cashPayments = allPayments.filter((p) => !p?.isWriteOff);
	const writeOffPayments = allPayments.filter((p) => Boolean(p?.isWriteOff));

	const prinPaid = Number(
		loan.total_principal_paid ??
			cashPayments.reduce((s, p) => s + Number(p.principalPaid || 0), 0)
	);
	const intPaid = Number(
		loan.total_interest_paid ??
			cashPayments.reduce((s, p) => s + Number(p.interestAmount || 0), 0)
	);
	const prinOS = Math.max(0, Number((loanAmount - prinPaid).toFixed(2)));
	const intOS = ratePerLakh > 0 ? Math.max(0, Number((accruedInt - intPaid).toFixed(2))) : 0;
	const totalOS = Number((prinOS + intOS).toFixed(2));
	const overallRecd = Number((prinPaid + intPaid).toFixed(2));
	const writeOffTotal = Number(
		writeOffPayments
			.reduce((s, p) => s + Number(p.principalPaid || 0) + Number(p.interestAmount || 0), 0)
			.toFixed(2)
	);

	const pri = resolveLoanPrimaryAccount(loan, availableAccounts);
	const priShare = Number(loan.primary_account_share ?? loan.primaryShare ?? 0);
	const priLoan = Number(
		loan.primary_account_amount ?? ((loanAmount * priShare) / 100)
	);
	const priAccDetail = Array.isArray(loan.accountDetails)
		? loan.accountDetails.find((a) => a && a.isPrimary)
		: null;
	const priAccruedInt = Number(
		priAccDetail?.accruedInterest ?? ((accruedInt * priShare) / 100)
	);

	let priPrinRecd = 0;
	let priIntRecd = 0;
	cashPayments.forEach((p) => {
		const pPrin = Number(p.principalPaid || 0);
		const pInt = Number(p.interestAmount || 0);
		if (p.primaryPrincipalPaid != null) {
			priPrinRecd += Number(p.primaryPrincipalPaid || 0);
		} else {
			priPrinRecd += (pPrin * priShare) / 100;
		}
		if (p.primaryInterestPaid != null) {
			priIntRecd += Number(p.primaryInterestPaid || 0);
		} else {
			const bd = Array.isArray(p.secondaryBreakdown) ? p.secondaryBreakdown : [];
			if (bd.length > 0) {
				const secIntSum = bd.reduce((s, b) => s + Number(b.interestShare || 0), 0);
				priIntRecd += Math.max(0, pInt - secIntSum);
			} else {
				priIntRecd += (pInt * priShare) / 100;
			}
		}
	});
	priPrinRecd = Number(priPrinRecd.toFixed(2));
	priIntRecd = Number(priIntRecd.toFixed(2));
	const priRecd = Number((priPrinRecd + priIntRecd).toFixed(2));
	const priPrinOS = Math.max(0, Number((priLoan - priPrinRecd).toFixed(2)));
	const priIntOS = ratePerLakh > 0 ? Math.max(0, Number((priAccruedInt - priIntRecd).toFixed(2))) : 0;
	const priOS = Number((priPrinOS + priIntOS).toFixed(2));

	const secs = getLoanSecondaryAccounts(loan, availableAccounts);
	const secMetrics = secs.map((s) => {
		const rawSec = (loan.secondaryAccounts || []).find((sa) =>
			isAccountTagOrNameMatch(sa.accountName || sa.account_name, s.tag, s.name, availableAccounts)
		);
		const sLoan = Number(rawSec?.principal ?? rawSec?.amount ?? s.principal ?? 0);
		const sPct = Number(rawSec?.percentage ?? rawSec?.share ?? s.sharePct ?? 0);
		const sAccruedInt = Number(rawSec?.accruedInterest ?? ((accruedInt * sPct) / 100));

		let sPrinRecd = 0;
		let sIntRecd = 0;
		cashPayments.forEach((p) => {
			const bd = (p.secondaryBreakdown || []).find((b) =>
				isAccountTagOrNameMatch(b.accountName || b.accountTag, s.tag, s.name, availableAccounts)
			);
			if (bd) {
				sPrinRecd += Number(bd.principalShare || 0);
				sIntRecd += Number(bd.interestShare || 0);
			} else {
				sPrinRecd += (Number(p.principalPaid || 0) * sPct) / 100;
				sIntRecd += (Number(p.interestAmount || 0) * sPct) / 100;
			}
		});
		sPrinRecd = Number(sPrinRecd.toFixed(2));
		sIntRecd = Number(sIntRecd.toFixed(2));
		const sRecd = Number((sPrinRecd + sIntRecd).toFixed(2));
		const sPrinOS = Math.max(0, Number((sLoan - sPrinRecd).toFixed(2)));
		const sIntOS = ratePerLakh > 0 ? Math.max(0, Number((sAccruedInt - sIntRecd).toFixed(2))) : 0;
		const sOS = Number((sPrinOS + sIntOS).toFixed(2));

		const poSum = (loan.secondaryPayoutSummary || []).find((ps) =>
			isAccountTagOrNameMatch(ps.accountName || ps.accountTag, s.tag, s.name, availableAccounts)
		);
		const sPayoutPending = Number(poSum?.pendingTotal || 0);

		return {
			tag: s.tag,
			name: s.name,
			sharePct: sPct,
			loan: sLoan,
			accruedInt: Number(sAccruedInt.toFixed(2)),
			prinRecd: sPrinRecd,
			intRecd: sIntRecd,
			recd: sRecd,
			prinOS,
			intOS,
			os: sOS,
			payoutPending: Number(sPayoutPending.toFixed(2)),
		};
	});

	const totalPayoutPending = Number(
		(
			loan.total_payout_pending ??
			secMetrics.reduce((sum, sm) => sum + sm.payoutPending, 0)
		).toFixed(2)
	);

	return {
		loanDate: formatDisplayDate(loan.loan_date || loan.appliedDate),
		loanNo: loan.loan_ref_id || loan.id || '—',
		clientName: loan.client_account_name || loan.primaryBorrower?.name || 'Client',
		follower: loan.follower || loan.follower_name || '-',
		priTag: pri.tag || 'PRI',
		priName: pri.name || '',
		loanAmount,
		ratePerLakh,
		daysElapsed,
		accruedInt: Number(accruedInt.toFixed(2)),
		prinPaid: Number(prinPaid.toFixed(2)),
		intPaid: Number(intPaid.toFixed(2)),
		prinOS,
		intOS,
		totalOS,
		overallRecd,
		writeOffTotal,
		priLoan,
		priRecd,
		priOS,
		secMetrics,
		totalPayoutPending,
		status: loan.status || 'Active',
	};
};

const styleWorksheet = (ws, rows, rowStyles, headers, colWidths, centerColsSet, statusColIdx) => {
	for (let r = 0; r < rows.length; r++) {
		const rowData = rows[r];
		if (!rowData || rowData.length === 0) continue;
		const rowType = rowStyles[r];

		for (let c = 0; c < rowData.length; c++) {
			const cellAddr = XLSX.utils.encode_cell({ r, c });
			if (!ws[cellAddr]) ws[cellAddr] = { t: 's', v: '' };
			const cell = ws[cellAddr];
			const isNumeric = cell.t === 'n' || typeof cell.v === 'number';

			if (rowType === 'tblHeader') {
				cell.s = {
					font: { bold: true, color: { rgb: '0F172A' }, sz: 10 },
					fill: { fgColor: { rgb: 'B8CCE4' } },
					border: { ...BORDER_1PX },
					alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
				};
			} else if (rowType === 'total') {
				cell.s = {
					font: { bold: true, color: { rgb: '0F172A' }, sz: 10 },
					fill: { fgColor: { rgb: 'E2E8F0' } },
					border: { ...BORDER_1PX },
					alignment: {
						horizontal: centerColsSet.has(c) ? 'center' : isNumeric ? 'right' : 'left',
						vertical: 'center',
					},
				};
				if (isNumeric) cell.z = '#,##0';
			} else if (rowType === 'data') {
				const isStatusCol = c === statusColIdx;
				const fontColor = isStatusCol ? styleStatusColor(cell.v) : '0F172A';
				const horizontalAlign = centerColsSet.has(c)
					? 'center'
					: isNumeric
						? 'right'
						: c === 3
							? 'left'
							: 'center';
				cell.s = {
					font: { color: { rgb: fontColor }, bold: isStatusCol, sz: 10 },
					border: { ...BORDER_1PX },
					alignment: { horizontal: horizontalAlign, vertical: 'center' },
				};
				if (isNumeric) cell.z = '#,##0';
			}
		}
	}
	ws['!cols'] = colWidths;
	ws['!rows'] = [{ hpt: 28 }];
};

function buildSTPrimaryOSWorksheet(loans = [], availableAccounts = []) {
	const headers = [
		'S.No',
		'Loan Date',
		'Loan ID',
		'Client Name',
		'Follower',
		'Rate / 1L',
		'Days',
		'Principal',
		'Prin Recd',
		'Prin O/S',
		'Accrued Int',
		'Int Recd',
		'Int O/S',
		'Total O/S',
		'Payable (Sec)',
		'Status',
	];
	const rows = [headers];
	const rowStyles = ['tblHeader'];

	let count = 0;
	let sumPrin = 0;
	let sumPrinRecd = 0;
	let sumPrinOS = 0;
	let sumAccrued = 0;
	let sumIntRecd = 0;
	let sumIntOS = 0;
	let sumTotalOS = 0;
	let sumPayable = 0;

	loans.forEach((loan) => {
		const m = computeSTLoanMetrics(loan, availableAccounts);
		const stUpper = String(m.status || '').toUpperCase();
		if (stUpper === 'CLOSED' || stUpper === 'REJECTED') return;
		if (m.totalOS <= 0.5 && m.totalPayoutPending <= 0.5) return;

		count += 1;
		sumPrin += m.loanAmount;
		sumPrinRecd += m.prinPaid;
		sumPrinOS += m.prinOS;
		sumAccrued += m.accruedInt;
		sumIntRecd += m.intPaid;
		sumIntOS += m.intOS;
		sumTotalOS += m.totalOS;
		sumPayable += m.totalPayoutPending;

		rows.push([
			count,
			m.loanDate,
			m.loanNo,
			m.clientName,
			m.follower,
			m.ratePerLakh,
			m.daysElapsed,
			m.loanAmount,
			m.prinPaid,
			m.prinOS,
			m.accruedInt,
			m.intPaid,
			m.intOS,
			m.totalOS,
			m.totalPayoutPending,
			m.status,
		]);
		rowStyles.push('data');
	});

	if (count > 0) {
		rows.push([
			'',
			'',
			'',
			'Total',
			'',
			'',
			'',
			sumPrin,
			sumPrinRecd,
			sumPrinOS,
			sumAccrued,
			sumIntRecd,
			sumIntOS,
			sumTotalOS,
			sumPayable,
			'',
		]);
		rowStyles.push('total');
	}

	const ws = XLSX.utils.aoa_to_sheet(rows);
	const colWidths = [
		{ wch: 6 },
		{ wch: 12 },
		{ wch: 14 },
		{ wch: 28 },
		{ wch: 16 },
		{ wch: 11 },
		{ wch: 8 },
		{ wch: 15 },
		{ wch: 14 },
		{ wch: 14 },
		{ wch: 14 },
		{ wch: 14 },
		{ wch: 14 },
		{ wch: 15 },
		{ wch: 15 },
		{ wch: 13 },
	];
	styleWorksheet(ws, rows, rowStyles, headers, colWidths, new Set([0, 1, 2, 6, 15]), 15);
	return { ws, count };
}

function buildSTSecondaryOSWorksheet(targetTag, targetName, loans = [], availableAccounts = []) {
	const headers = [
		'S.No',
		'Loan Date',
		'Loan ID',
		'Client Name',
		'Primary',
		'Share %',
		'Days',
		'Sec Principal',
		'Sec Prin Recd',
		'Sec Prin O/S',
		'Sec Accrued Int',
		'Sec Int Recd',
		'Sec Int O/S',
		'Sec Total O/S',
		'Payout Pending',
		'Status',
	];
	const rows = [headers];
	const rowStyles = ['tblHeader'];

	let count = 0;
	let sumPrin = 0;
	let sumPrinRecd = 0;
	let sumPrinOS = 0;
	let sumAccrued = 0;
	let sumIntRecd = 0;
	let sumIntOS = 0;
	let sumTotalOS = 0;
	let sumPending = 0;

	loans.forEach((loan) => {
		const m = computeSTLoanMetrics(loan, availableAccounts);
		const stUpper = String(m.status || '').toUpperCase();
		if (stUpper === 'CLOSED' || stUpper === 'REJECTED') return;

		const sm = m.secMetrics.find((x) =>
			isAccountTagOrNameMatch(x.name || x.tag, targetTag, targetName, availableAccounts)
		);
		if (!sm) return;
		if (sm.os <= 0.5 && sm.payoutPending <= 0.5) return;

		count += 1;
		sumPrin += sm.loan;
		sumPrinRecd += sm.prinRecd;
		sumPrinOS += sm.prinOS;
		sumAccrued += sm.accruedInt;
		sumIntRecd += sm.intRecd;
		sumIntOS += sm.intOS;
		sumTotalOS += sm.os;
		sumPending += sm.payoutPending;

		rows.push([
			count,
			m.loanDate,
			m.loanNo,
			m.clientName,
			m.priTag,
			`${Number(sm.sharePct || 0).toFixed(2)}%`,
			m.daysElapsed,
			sm.loan,
			sm.prinRecd,
			sm.prinOS,
			sm.accruedInt,
			sm.intRecd,
			sm.intOS,
			sm.os,
			sm.payoutPending,
			m.status,
		]);
		rowStyles.push('data');
	});

	if (count > 0) {
		rows.push([
			'',
			'',
			'',
			'Total',
			'',
			'',
			'',
			sumPrin,
			sumPrinRecd,
			sumPrinOS,
			sumAccrued,
			sumIntRecd,
			sumIntOS,
			sumTotalOS,
			sumPending,
			'',
		]);
		rowStyles.push('total');
	}

	const ws = XLSX.utils.aoa_to_sheet(rows);
	const colWidths = [
		{ wch: 6 },
		{ wch: 12 },
		{ wch: 14 },
		{ wch: 28 },
		{ wch: 10 },
		{ wch: 10 },
		{ wch: 8 },
		{ wch: 15 },
		{ wch: 14 },
		{ wch: 14 },
		{ wch: 15 },
		{ wch: 14 },
		{ wch: 14 },
		{ wch: 15 },
		{ wch: 15 },
		{ wch: 13 },
	];
	styleWorksheet(ws, rows, rowStyles, headers, colWidths, new Set([0, 1, 2, 4, 5, 6, 15]), 15);
	return { ws, count };
}

/**
 * Export ST O/S Report grouped into `{TAG} - Primary` and `{TAG} - Secondary` sheets,
 * matching JointLoan.jsx O/S Report format.
 */
export function exportSTOutstandingReport(loansList = [], availableAccounts = [], options = {}) {
	if (!Array.isArray(loansList) || loansList.length === 0) {
		return { success: false, message: 'No outstanding loans', count: 0 };
	}

	const wb = XLSX.utils.book_new();
	const rawSelected = typeof options === 'string' ? options : options?.selectedAccount || null;
	const selectedAccount =
		rawSelected && String(rawSelected).trim() !== '' && String(rawSelected).trim().toUpperCase() !== 'ALL'
			? String(rawSelected).trim()
			: null;
	const isSingleAccount = Boolean(selectedAccount);

	const accountMap = new Map();
	const addAccountToMap = (tag, name) => {
		if (!tag && !name) return;
		const cleanStr = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
		const tClean = cleanStr(tag);
		const nClean = cleanStr(name);
		for (const existing of accountMap.values()) {
			if (
				(tClean && cleanStr(existing.tag) === tClean) ||
				(nClean && cleanStr(existing.name) === nClean) ||
				isAccountTagOrNameMatch(tag, existing.tag, existing.name, availableAccounts) ||
				isAccountTagOrNameMatch(name, existing.tag, existing.name, availableAccounts)
			) {
				return;
			}
		}
		const resolvedTag = tag || getAccountAcronym(name) || 'ACC';
		accountMap.set(resolvedTag, { tag: resolvedTag, name: name || resolvedTag });
	};

	if (isSingleAccount) {
		const matchedAcc = (availableAccounts || []).find(
			(a) =>
				isAccountTagOrNameMatch(a?.name, selectedAccount, selectedAccount, availableAccounts) ||
				isAccountTagOrNameMatch(a?.acronym || a?.tag, selectedAccount, selectedAccount, availableAccounts)
		);
		const tag = matchedAcc
			? getAccountAcronym(matchedAcc) || matchedAcc.acronym || matchedAcc.tag
			: getAccountAcronym(selectedAccount);
		const name = matchedAcc ? matchedAcc.name || matchedAcc.accountName || tag : selectedAccount;
		accountMap.set(tag, { tag, name });
	} else {
		(availableAccounts || []).forEach((acc) => {
			if (!acc) return;
			const tag = getAccountAcronym(acc);
			addAccountToMap(tag, acc.name || acc.accountName || tag);
		});
		loansList.forEach((loan) => {
			const pri = resolveLoanPrimaryAccount(loan, availableAccounts);
			if (pri.tag) addAccountToMap(pri.tag, pri.name);
			getLoanSecondaryAccounts(loan, availableAccounts).forEach((s) => addAccountToMap(s.tag, s.name));
		});
	}

	const usedSheetNames = new Set();
	let totalEntriesAcrossAll = 0;
	const sheetsToAppend = [];

	accountMap.forEach(({ tag, name }) => {
		const primaryLoans = loansList.filter((loan) => {
			const pri = resolveLoanPrimaryAccount(loan, availableAccounts);
			return (
				isAccountTagOrNameMatch(pri.tag, tag, name, availableAccounts) ||
				isAccountTagOrNameMatch(pri.name, tag, name, availableAccounts)
			);
		});
		const secondaryLoans = loansList.filter((loan) =>
			loanHasSecondaryAccount(loan, tag, name, availableAccounts)
		);

		if (primaryLoans.length === 0 && secondaryLoans.length === 0) return;

		const { ws: priWs, count: priCount } = buildSTPrimaryOSWorksheet(primaryLoans, availableAccounts);
		const { ws: secWs, count: secCount } = buildSTSecondaryOSWorksheet(
			tag,
			name,
			secondaryLoans,
			availableAccounts
		);
		totalEntriesAcrossAll += priCount + secCount;

		if (priCount > 0 || secCount > 0) {
			if (priCount > 0) {
				sheetsToAppend.push({ ws: priWs, sheetName: getUniqueSheetName(usedSheetNames, `${tag} - Primary`), tag });
			}
			if (secCount > 0) {
				sheetsToAppend.push({ ws: secWs, sheetName: getUniqueSheetName(usedSheetNames, `${tag} - Secondary`), tag });
			}
		}
	});

	if (totalEntriesAcrossAll === 0 || sheetsToAppend.length === 0) {
		return { success: false, message: 'No outstanding ST loans to export', count: 0 };
	}

	sheetsToAppend.forEach(({ ws, sheetName }) => {
		XLSX.utils.book_append_sheet(wb, ws, sheetName);
	});

	const datePart = new Date().toISOString().slice(0, 10);
	const tags = [...new Set(sheetsToAppend.map((s) => s.tag))];
	const filename =
		tags.length === 1
			? `ST_OUTSTANDING_REPORT_${tags[0]}_${datePart}.xlsx`
			: `ST_OUTSTANDING_REPORT_${datePart}.xlsx`;

	XLSX.writeFile(wb, filename);
	return { success: true, filename, count: totalEntriesAcrossAll };
}

function buildSTReportWorksheet(primaryTag, loans = [], availableAccounts = []) {
	const maxSec = Math.max(
		1,
		...loans.map((loan) => getLoanSecondaryAccounts(loan, availableAccounts).length)
	);

	const headers = ['S.NO', 'DATE', 'LOAN NO', 'CLIENT NAME', 'PRIMARY'];
	for (let k = 1; k <= maxSec; k++) {
		headers.push(`SEC-${k}`);
	}
	headers.push(
		'LOAN AMOUNT',
		'RATE / 1L',
		'DAYS',
		'ACCRUED\nINT',
		'OVERALL\nRECEIVED',
		'OVERALL\nO/S',
		'PRIMARY\nLOAN',
		'PRIMARY\nRECEIVED',
		'PRIMARY\nO/S'
	);
	for (let k = 1; k <= maxSec; k++) {
		headers.push(`SEC-${k}\nLOAN`);
		headers.push(`SEC-${k}\nRECEIVED`);
		headers.push(`SEC-${k}\nO/S`);
	}
	headers.push('WRITE-OFF', 'Status');

	const rows = [headers];
	const rowStyles = ['tblHeader'];

	const groupMap = new Map();
	loans.forEach((loan) => {
		const secs = getLoanSecondaryAccounts(loan, availableAccounts);
		const sig = secs.map((s) => s.tag || s.name).sort().join('__') || 'NONE';
		if (!groupMap.has(sig)) groupMap.set(sig, []);
		groupMap.get(sig).push(loan);
	});

	let groupIndex = 0;
	let rowIndexSeq = 0;

	for (const [, groupLoans] of groupMap.entries()) {
		if (groupIndex > 0) {
			rows.push([]);
			rowStyles.push('empty');
		}
		groupIndex += 1;

		for (const loan of groupLoans) {
			rowIndexSeq += 1;
			const m = computeSTLoanMetrics(loan, availableAccounts);
			const priTag = primaryTag || m.priTag || 'PRI';

			const row = [rowIndexSeq, m.loanDate, m.loanNo, m.clientName, priTag];
			for (let k = 0; k < maxSec; k++) {
				row.push(m.secMetrics[k] ? m.secMetrics[k].tag : '');
			}

			row.push(
				m.loanAmount,
				m.ratePerLakh,
				m.daysElapsed,
				m.accruedInt,
				m.overallRecd,
				m.totalOS,
				m.priLoan,
				m.priRecd,
				m.priOS
			);

			for (let k = 0; k < maxSec; k++) {
				const sm = m.secMetrics[k];
				if (sm) {
					row.push(sm.loan, sm.recd, sm.os);
				} else {
					row.push('', '', '');
				}
			}

			row.push(m.writeOffTotal, m.status);
			rows.push(row);
			rowStyles.push('data');
		}
	}

	const ws = XLSX.utils.aoa_to_sheet(rows);
	const centerCols = new Set([0, 1, 2, 4, headers.length - 1]);
	for (let k = 0; k < maxSec; k++) centerCols.add(5 + k);
	centerCols.add(5 + maxSec + 2); // DAYS

	const colWidths = headers.map((h, colIdx) => {
		if (colIdx === 0) return { wch: 6 };
		if (colIdx === 1) return { wch: 12 };
		if (colIdx === 2) return { wch: 15 };
		if (colIdx === 3) return { wch: 30 };
		if (h === 'PRIMARY' || (h.startsWith('SEC-') && !h.includes('\n'))) return { wch: 11 };
		if (h === 'DAYS') return { wch: 8 };
		if (h === 'Status') return { wch: 14 };
		return { wch: 15 };
	});
	styleWorksheet(ws, rows, rowStyles, headers, colWidths, centerCols, headers.length - 1);
	return { ws, count: rowIndexSeq };
}

/**
 * Export complete Short Term (JL) portfolio report matching JointLoan.jsx JL Report format,
 * creating one sheet per Primary Account with secondary partner grouping.
 */
export function exportSTPortfolioReport(loansList = [], availableAccounts = [], options = {}) {
	if (!Array.isArray(loansList) || loansList.length === 0) {
		return { success: false, message: 'No loans to export', count: 0 };
	}

	const wb = XLSX.utils.book_new();
	const selectedAccount = options.selectedAccount;
	const isSingleAccount = Boolean(selectedAccount && selectedAccount !== 'ALL');

	const primaryAccountGroups = new Map();
	loansList.forEach((loan) => {
		if (!loan || loan.is_deleted) return;
		const pri = resolveLoanPrimaryAccount(loan, availableAccounts);
		const priTag = (pri.tag || 'OTHER').toUpperCase();

		if (isSingleAccount) {
			const matches =
				isAccountTagOrNameMatch(pri.tag, selectedAccount, selectedAccount, availableAccounts) ||
				isAccountTagOrNameMatch(pri.name, selectedAccount, selectedAccount, availableAccounts);
			if (!matches) return;
		}

		if (!primaryAccountGroups.has(priTag)) {
			primaryAccountGroups.set(priTag, { tag: priTag, name: pri.name, loans: [] });
		}
		primaryAccountGroups.get(priTag).loans.push(loan);
	});

	if (primaryAccountGroups.size === 0) {
		return { success: false, message: 'No loans found for selected account', count: 0 };
	}

	let totalLoansExported = 0;
	const usedSheetNames = new Set();
	const standardOrder = ['SCS', 'AS', 'JE', 'JC', 'ACE', 'FC', 'SS', 'SN', 'SCE', 'ASQ', 'GC'];
	const sortedGroups = Array.from(primaryAccountGroups.values()).sort((a, b) => {
		const idxA = standardOrder.indexOf(a.tag);
		const idxB = standardOrder.indexOf(b.tag);
		if (idxA !== -1 && idxB !== -1) return idxA - idxB;
		if (idxA !== -1) return -1;
		if (idxB !== -1) return 1;
		return a.tag.localeCompare(b.tag);
	});

	sortedGroups.forEach(({ tag, loans }) => {
		const { ws, count } = buildSTReportWorksheet(tag, loans, availableAccounts);
		if (count > 0) {
			XLSX.utils.book_append_sheet(wb, ws, getUniqueSheetName(usedSheetNames, tag));
			totalLoansExported += count;
		}
	});

	if (totalLoansExported === 0) {
		return { success: false, message: 'No loans to export', count: 0 };
	}

	const datePart = new Date().toISOString().slice(0, 10);
	const filename = isSingleAccount
		? `ST_Report_${selectedAccount.toUpperCase()}_${datePart}.xlsx`
		: `ST_Report_All_${datePart}.xlsx`;

	XLSX.writeFile(wb, filename);
	return { success: true, filename, count: totalLoansExported };
}
