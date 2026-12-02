/*
Project: LoanDesk
Author: Dhinakaran Sekar
Email: dhinakaran.s@jubilantenterprises.in
Date: 2026-04-30 18:41
Description: Centralized HTTP API client managing network requests, endpoints, and backend communication.
*/

/**
 * Frontend API client communicating with backend.
 * In development, Vite proxies requests to the backend server.
 * In production, requests use VITE_API_URL if configured or default to relative '/api'.
 */
const API_BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');

async function request(endpoint, options = {}) {
	const url = `${API_BASE_URL}${endpoint}`;
	const headers = {
		Accept: 'application/json',
		...(options.body ? { 'Content-Type': 'application/json' } : {}),
		...(options.headers || {}),
	};

	try {
		const res = await fetch(url, {
			...options,
			headers,
		});

		if (!res.ok) {
			const errBody = await res.json().catch(() => ({}));
			throw new Error(errBody.error || `Request failed with status ${res.status}`);
		}

		return await res.json();
	} catch (err) {
		console.warn(`[API] ${options.method || 'GET'} ${endpoint} failed:`, err.message);
		throw err;
	}
}

export const api = {
	// Authentication
	login: (credentials) =>
		request('/login', {
			method: 'POST',
			body: JSON.stringify(credentials),
		}),
	initialSetup: (setupData) =>
		request('/initial-setup', {
			method: 'POST',
			body: JSON.stringify(setupData),
		}),
	forgotPasswordGetQuestion: (employeeCode) =>
		request('/forgot-password/get-question', {
			method: 'POST',
			body: JSON.stringify({ employee_code: employeeCode }),
		}),
	forgotPasswordVerify: (data) =>
		request('/forgot-password/verify', {
			method: 'POST',
			body: JSON.stringify(data),
		}),
	forgotPasswordReset: (data) =>
		request('/forgot-password/reset-password', {
			method: 'POST',
			body: JSON.stringify(data),
		}),

	// Health
	getHealth: () => request('/health'),

	// Dashboard
	getMetrics: () => request('/dashboard/metrics'),
	getPipeline: () => request('/dashboard/pipeline'),

	// Joint Loans
	getJointLoans: () => request('/joint-loans'),
	getJointLoan: (id) => request(`/joint-loans/${id}`),
	checkLoanIdExists: (loanId, clientName, loanDate) => {
		const params = new URLSearchParams();
		if (loanId) params.append('loan_id', loanId);
		if (clientName) params.append('client_name', clientName);
		if (loanDate) params.append('loan_date', loanDate);
		return request(`/joint-loans/check-id?${params.toString()}`);
	},
	createJointLoan: (loan) =>
		request('/joint-loans', {
			method: 'POST',
			body: JSON.stringify(loan),
		}),
	updateJointLoan: (id, loan) =>
		request(`/joint-loans/${id}`, {
			method: 'PUT',
			body: JSON.stringify(loan),
		}),
	deleteJointLoan: (id, payload = null) =>
		request(`/joint-loans/${id}`, {
			method: 'DELETE',
			...(payload ? { body: JSON.stringify(payload) } : {}),
		}),

	// Joint Loan Splits & Schedule Overrides
	getLoanSplits: (loanId) => request(`/joint-loans/${loanId}/splits`),
	saveLoanSplit: (loanId, splitData) =>
		request(`/joint-loans/${loanId}/splits`, {
			method: 'POST',
			body: JSON.stringify(splitData),
		}),
	revertLoanSplit: (loanId, sNo) =>
		request(`/joint-loans/${loanId}/splits/${sNo}`, {
			method: 'DELETE',
		}),
	saveScheduleOverride: (loanId, overrideData) =>
		request(`/joint-loans/${loanId}/overrides`, {
			method: 'POST',
			body: JSON.stringify(overrideData),
		}),
	addLoanHistory: (loanId, entry) =>
		request(`/joint-loans/${loanId}/history`, {
			method: 'POST',
			body: JSON.stringify({ entry }),
		}),
	updateLoanHistory: (loanId, history) =>
		request(`/joint-loans/${loanId}`, {
			method: 'PUT',
			body: JSON.stringify({ history: Array.isArray(history) ? history : [] }),
		}),
	deleteLoanHistory: (loanId, payload = {}) => {
		const hist = Array.isArray(payload)
			? payload
			: (Array.isArray(payload?.history) ? payload.history : []);
		return request(`/joint-loans/${loanId}`, {
			method: 'PUT',
			body: JSON.stringify({ history: hist }),
		});
	},
	approveJointLoanSecondary: (loanId, payload) =>
		request(`/joint-loans/${loanId}/approve-secondary`, {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	approveJointLoanAdmin: (loanId, payload) =>
		request(`/joint-loans/${loanId}/approve-admin`, {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	rejectJointLoan: (loanId, payload) =>
		request(`/joint-loans/${loanId}/reject`, {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	approvePayoutDate: (loanId, sNo, payload) =>
		request(`/joint-loans/${loanId}/schedule/${sNo}/payout-approval`, {
			method: 'POST',
			body: JSON.stringify({ action: 'APPROVE', ...(payload || {}) }),
		}),
	rejectPayoutDate: (loanId, sNo, payload) =>
		request(`/joint-loans/${loanId}/schedule/${sNo}/payout-approval`, {
			method: 'POST',
			body: JSON.stringify({ action: 'REJECT', ...(payload || {}) }),
		}),
	getNotifications: (user) =>
		request(`/notifications${user ? `?user=${encodeURIComponent(user)}` : ''}`),
	markNotificationRead: (id) =>
		request(`/notifications/${id}/read`, {
			method: 'POST',
		}),

	// Sync & SFTP
	syncData: async () => {
		let syncRes = {};
		try {
			syncRes = await request('/sync', { method: 'POST' });
		} catch (err) {
			console.warn('[API] /sync failed:', err);
		}
		// Only invoke explicit /sftp/sync-now if /sync did not already run SFTP sync.
		// Avoid running SFTP sync twice, which wipes out newly updated items on the second pass.
		if (!syncRes?.sftp_result) {
			try {
				const sftpRes = await request('/sftp/sync-now', { method: 'POST' });
				syncRes.sftp_result = sftpRes;
			} catch (sftpErr) {
				console.warn('[API] SFTP sync-now warning:', sftpErr);
			}
		}
		try {
			const cfg = await request('/sftp/config');
			if (cfg) {
				syncRes.last_sync_time = cfg?.last_sync_time || syncRes?.last_sync_time;
				syncRes.last_sync_status = cfg?.last_sync_status || syncRes?.last_sync_status;
				if (!syncRes.sftp_result && cfg.last_sync_details) {
					syncRes.sftp_result = cfg.last_sync_details;
				}
			}
		} catch (e) {}
		return syncRes;
	},
	getSyncStatus: async () => {
		try {
			const res = await request('/sync');
			if (res && res.last_sync_time) return res;
		} catch (e) {
			// Fallback if GET /sync is not allowed on running backend instance
		}
		try {
			const sftp = await request('/sftp/config');
			return {
				last_sync_time: sftp?.last_sync_time || null,
				last_sync_status: sftp?.last_sync_status || null,
				daily_sync_time: sftp?.daily_sync_time || '09:00',
				auto_sync_enabled: sftp?.enabled ?? true,
				sftp_result: sftp?.last_sync_details || null,
			};
		} catch (e) {
			return { last_sync_time: null, daily_sync_time: '09:00', auto_sync_enabled: true };
		}
	},
	getSftpConfig: () => request('/sftp/config'),
	syncSftpNow: () => request('/sftp/sync-now', { method: 'POST' }),
	getSyncedLoans: () => request('/synced-loans'),

	// Account Names from DB
	getAccountNames: () => request('/account-names'),
	createAccountName: (data) =>
		request('/account-names', {
			method: 'POST',
			body: JSON.stringify(data),
		}),
	updateAccountName: (id, data) =>
		request(`/account-names/${id}`, {
			method: 'PUT',
			body: JSON.stringify(data),
		}),
	deleteAccountName: (id) =>
		request(`/account-names/${id}`, {
			method: 'DELETE',
		}),

	// Followers Management from DB
	getFollowers: () => request('/followers'),
	createFollower: (data) =>
		request('/followers', {
			method: 'POST',
			body: JSON.stringify(data),
		}),
	updateFollower: (id, data) =>
		request(`/followers/${id}`, {
			method: 'PUT',
			body: JSON.stringify(data),
		}),
	deleteFollower: (id) =>
		request(`/followers/${id}`, {
			method: 'DELETE',
		}),

	// Users Management
	getUsers: () => request('/users'),
	createUser: (data) =>
		request('/users', {
			method: 'POST',
			body: JSON.stringify(data),
		}),
	updateUser: (id, data) =>
		request(`/users/${id}`, {
			method: 'PUT',
			body: JSON.stringify(data),
		}),
	deleteUser: (id) =>
		request(`/users/${id}`, {
			method: 'DELETE',
		}),

	// PDF Upload & Parsing
	uploadPdf: async (file) => {
		const url = `${API_BASE_URL}/upload-pdf`;
		const formData = new FormData();
		formData.append('file', file);
		try {
			const res = await fetch(url, { method: 'POST', body: formData });
			const json = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(json.error || `Upload failed (${res.status})`);
			return json;
		} catch (err) {
			console.warn('[API] POST /upload-pdf failed:', err.message);
			throw err;
		}
	},

	// PDF Upload + Store to DB (with secondary accounts, employee_code, super admin status)
	uploadPdfAndStore: async (file, remainingAccounts, loanRefId, employeeCode, isSuperAdmin, role, userName) => {
		const url = `${API_BASE_URL}/upload-pdf`;
		const formData = new FormData();
		formData.append('file', file);
		formData.append('remaining_accounts', JSON.stringify(remainingAccounts));
		if (loanRefId) formData.append('loan_ref_id', loanRefId);
		if (employeeCode) formData.append('employee_code', employeeCode);
		if (isSuperAdmin !== undefined && isSuperAdmin !== null) {
			formData.append('is_super_admin', isSuperAdmin ? 'true' : 'false');
		}
		if (role) formData.append('role', role);
		if (userName) formData.append('user_name', userName);
		try {
			const res = await fetch(url, { method: 'POST', body: formData });
			const json = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(json.error || `Upload failed (${res.status})`);
			return json;
		} catch (err) {
			console.warn('[API] POST /upload-pdf (store) failed:', err.message);
			throw err;
		}
	},
	// Matchup Reconciliation (File 1 vs File 2 Comparison)
	compareMatchup: async (formData) => {
		const url = `${API_BASE_URL}/matchup/compare`;
		try {
			const res = await fetch(url, { method: 'POST', body: formData });
			if (!res.ok) {
				const errBody = await res.json().catch(() => ({}));
				throw new Error(errBody.error || `Comparison failed (${res.status})`);
			}
			const summaryHeader = res.headers.get('X-Matchup-Summary');
			let summary = null;
			if (summaryHeader) {
				try {
					summary = JSON.parse(summaryHeader);
				} catch (e) {
					console.warn('Could not parse X-Matchup-Summary header:', e);
				}
			}
			const totalEntries = res.headers.get('X-Total-Entries');
			const swCat = res.headers.get('X-SW-Categorized');
			const remaining = res.headers.get('X-Remaining');
			if (!summary && totalEntries !== null) {
				const tot = Number(totalEntries) || 0;
				const matched = Number(swCat) || 0;
				const rem = Number(remaining) || 0;
				summary = {
					total_entries: tot,
					sw_categorized: matched,
					remaining: rem,
					file1_rows: tot,
					matched_count: matched,
					only_file1_count: rem,
					match_rate: tot > 0 ? Math.round((matched / tot) * 100) : 0,
					match_key_used: 'Auto-Classification (Cheque / RTGS / SWEEP)'
				};
			}
			const blob = await res.blob();
			return { blob, summary };
		} catch (err) {
			console.warn('[API] POST /matchup/compare failed:', err.message);
			throw err;
		}
	},

	processMatchup: async (formData) => {
		const url = `${API_BASE_URL}/matchup/process`;
		try {
			const res = await fetch(url, { method: 'POST', body: formData });
			const json = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(json.error || `Matchup processing failed (${res.status})`);
			return json;
		} catch (err) {
			console.warn('[API] POST /matchup/process failed:', err.message);
			throw err;
		}
	},

	downloadMatchupReport: async (reportToken, reportType) => {
		const url = `${API_BASE_URL}/matchup/download/${encodeURIComponent(reportToken)}/${encodeURIComponent(reportType)}`;
		try {
			const res = await fetch(url, { method: 'GET' });
			if (!res.ok) {
				const errBody = await res.json().catch(() => ({}));
				throw new Error(errBody.error || `Download failed (${res.status})`);
			}
			const blob = await res.blob();
			const defaultName = reportType === 'matchup' ? 'Matchup_Report.xlsx' : 'Matched_Cheques.xlsx';
			const disposition = res.headers.get('Content-Disposition') || '';
			const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
			const filename = match ? decodeURIComponent(match[1]) : defaultName;
			return { blob, filename };
		} catch (err) {
			console.warn(`[API] GET /matchup/download/${reportType} failed:`, err.message);
			throw err;
		}
	},

	previewMatchup: async (formData) => {
		const url = `${API_BASE_URL}/matchup/preview`;
		try {
			const res = await fetch(url, { method: 'POST', body: formData });
			const json = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(json.error || `Preview failed (${res.status})`);
			return json;
		} catch (err) {
			console.warn('[API] POST /matchup/preview failed:', err.message);
			throw err;
		}
	},

	// SFTP Auto-Sync & DayBook Management
	getSftpConfig: () => request('/sftp/config'),
	saveSftpConfig: (config) =>
		request('/sftp/config', {
			method: 'POST',
			body: JSON.stringify(config),
		}),
	testSftpConnection: (config) =>
		request('/sftp/test', {
			method: 'POST',
			body: JSON.stringify(config),
		}),
	syncSftpNow: () =>
		request('/sftp/sync-now', {
			method: 'POST',
		}),

	// Tally Cloud Bridge & Auto-Sync
	getTallyConfig: () => request('/tally/config'),
	getTallyPayouts: () => request('/tally/payouts'),
	saveTallyConfig: (config) =>
		request('/tally/config', {
			method: 'POST',
			body: JSON.stringify(config),
		}),
	testTallyConnection: (config) =>
		request('/tally/test', {
			method: 'POST',
			body: JSON.stringify(config),
		}),
	syncTallyNow: () =>
		request('/tally/sync-now', {
			method: 'POST',
		}),

	// Uncreated Joint Loans Excel Audit
	getUncreatedJointLoansAudit: (params = {}) => {
		return request('/joint-loans/uncreated-audit', {
			method: 'POST',
			body: JSON.stringify({
				force_refresh: Boolean(params.force_refresh),
				base_dir: params.base_dir || null,
				reset_default: Boolean(params.reset_default),
			}),
		});
	},

	// Joint Loans (ST) — Daily Interest Facilities
	getJointLoansST: () => request('/joint-loans-st'),
	getJointLoanST: (id) => request(`/joint-loans-st/${encodeURIComponent(id)}`),
	checkLoanSTIdExists: (loanId, clientName, loanDate) => {
		const params = new URLSearchParams();
		if (loanId) params.append('loan_id', loanId);
		if (clientName) params.append('client_name', clientName);
		if (loanDate) params.append('loan_date', loanDate);
		return request(`/joint-loans-st/check-id?${params.toString()}`);
	},
	createJointLoanST: (loan) =>
		request('/joint-loans-st', {
			method: 'POST',
			body: JSON.stringify(loan),
		}),
	updateJointLoanST: (id, loan) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}`, {
			method: 'PUT',
			body: JSON.stringify(loan),
		}),
	deleteJointLoanST: (id, payload = null) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}`, {
			method: 'DELETE',
			...(payload ? { body: JSON.stringify(payload) } : {}),
		}),
	approveJointLoanSTSecondary: (id, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/approve-secondary`, {
			method: 'POST',
			body: JSON.stringify(payload || {}),
		}),
	approveJointLoanSTAdmin: (id, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/approve-admin`, {
			method: 'POST',
			body: JSON.stringify(payload || {}),
		}),
	rejectJointLoanST: (id, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/reject`, {
			method: 'POST',
			body: JSON.stringify(payload || {}),
		}),
	addJointLoanSTPayment: (id, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/payments`, {
			method: 'POST',
			body: JSON.stringify(payload || {}),
		}),
	updateJointLoanSTPayment: (id, paymentId, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/payments/${paymentId}`, {
			method: 'PUT',
			body: JSON.stringify(payload || {}),
		}),
	deleteJointLoanSTPayment: (id, paymentId) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/payments/${paymentId}`, {
			method: 'DELETE',
		}),
	addJointLoanSTPayout: (id, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/payouts`, {
			method: 'POST',
			body: JSON.stringify(payload || {}),
		}),
	updateJointLoanSTPayout: (id, payoutId, payload) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/payouts/${payoutId}`, {
			method: 'PUT',
			body: JSON.stringify(payload || {}),
		}),
	deleteJointLoanSTPayout: (id, payoutId) =>
		request(`/joint-loans-st/${encodeURIComponent(id)}/payouts/${payoutId}`, {
			method: 'DELETE',
		}),
};

export default api;
