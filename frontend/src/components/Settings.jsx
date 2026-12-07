/*
Project: LoanDesk
Author: Dhinakaran Sekar
Email: dhinakaran.s@jubilantenterprises.in
Date: 2026-04-30 18:41
Description: System settings and user preferences component for security settings, profile updates, and audit logs.
*/

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import api from '../services/api';
import { TableLoader } from './common/LottieLoader';

// Available color presets with styling tokens
export const COLOR_OPTIONS = [
	{ id: 'purple', label: 'Purple', bg: 'bg-purple-50', text: 'text-purple-700', ring: 'ring-purple-300', dot: 'bg-purple-500' },
	{ id: 'blue', label: 'Blue', bg: 'bg-blue-50', text: 'text-blue-700', ring: 'ring-blue-300', dot: 'bg-blue-500' },
	{ id: 'teal', label: 'Teal', bg: 'bg-teal-50', text: 'text-teal-700', ring: 'ring-teal-300', dot: 'bg-teal-500' },
	{ id: 'emerald', label: 'Emerald', bg: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-300', dot: 'bg-emerald-500' },
	{ id: 'amber', label: 'Amber', bg: 'bg-amber-50', text: 'text-amber-700', ring: 'ring-amber-300', dot: 'bg-amber-500' },
	{ id: 'rose', label: 'Rose', bg: 'bg-rose-50', text: 'text-rose-700', ring: 'ring-rose-300', dot: 'bg-rose-500' },
	{ id: 'indigo', label: 'Indigo', bg: 'bg-indigo-50', text: 'text-indigo-700', ring: 'ring-indigo-300', dot: 'bg-indigo-500' },
	{ id: 'cyan', label: 'Cyan', bg: 'bg-cyan-50', text: 'text-cyan-700', ring: 'ring-cyan-300', dot: 'bg-cyan-500' },
	{ id: 'slate', label: 'Slate', bg: 'bg-slate-100', text: 'text-slate-700', ring: 'ring-slate-300', dot: 'bg-slate-500' },
];

export const getColorToken = (colorName) => {
	const c = (colorName || 'blue').toLowerCase();
	return COLOR_OPTIONS.find((opt) => opt.id === c) || COLOR_OPTIONS[1];
};

export const formatCurrency = (val) => {
	if (val === null || val === undefined || isNaN(val)) return '₹0';
	return '₹' + Number(val).toLocaleString('en-IN');
};

const getPaginationRange = (page, totalPages) => {
	if (totalPages <= 5) {
		return Array.from({ length: totalPages }, (_, i) => i + 1);
	}
	if (page <= 3) {
		return [1, 2, 3, 4, '...', totalPages];
	}
	if (page >= totalPages - 2) {
		return [1, '...', totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
	}
	return [1, '...', page - 1, page, page + 1, '...', totalPages];
};

// Modern Custom Dropdown Component for Accounts Filter in Settings
function ModernAccountDropdown({ value = 'ALL', onChange, options = [] }) {
	const [isOpen, setIsOpen] = useState(false);
	const [searchTerm, setSearchTerm] = useState('');
	const dropdownRef = useRef(null);
	const searchInputRef = useRef(null);

	const selectedOption =
		options.find((o) => o.id === value) ||
		options[0] || { id: 'ALL', label: 'All Accounts' };

	const filteredOptions = useMemo(() => {
		if (!searchTerm.trim()) return options;
		const q = searchTerm.toLowerCase();
		return options.filter((o) => {
			const labelMatch = o.label && o.label.toLowerCase().includes(q);
			const acronymMatch = o.acronym && o.acronym.toLowerCase().includes(q);
			return labelMatch || acronymMatch;
		});
	}, [options, searchTerm]);

	// Close on click outside or Escape
	useEffect(() => {
		if (!isOpen) return;
		const handleClickOutside = (e) => {
			if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
				setIsOpen(false);
				setSearchTerm('');
			}
		};
		const handleKeyDown = (e) => {
			if (e.key === 'Escape') {
				setIsOpen(false);
				setSearchTerm('');
			}
		};
		document.addEventListener('mousedown', handleClickOutside);
		document.addEventListener('keydown', handleKeyDown);
		return () => {
			document.removeEventListener('mousedown', handleClickOutside);
			document.removeEventListener('keydown', handleKeyDown);
		};
	}, [isOpen]);

	// Focus search input when opened
	useEffect(() => {
		if (isOpen && searchInputRef.current) {
			setTimeout(() => searchInputRef.current?.focus(), 50);
		}
	}, [isOpen]);

	const handleToggle = () => {
		setIsOpen((prev) => !prev);
		if (isOpen) setSearchTerm('');
	};

	const handleSelect = (id) => {
		onChange(id);
		setIsOpen(false);
		setSearchTerm('');
	};

	const isFiltered = value !== 'ALL';

	return (
		<div ref={dropdownRef} className="relative inline-block text-left">
			{/* Trigger Button */}
			<button
				type="button"
				onClick={handleToggle}
				aria-haspopup="listbox"
				aria-expanded={isOpen}
				className={`h-9 inline-flex items-center gap-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer select-none ${
					isOpen
						? 'bg-white border-primary ring-2 ring-primary/20 text-slate-900 shadow-xs'
						: isFiltered
						? 'bg-primary/5 hover:bg-primary/10 border-primary/30 text-primary font-bold shadow-2xs'
						: 'bg-slate-50 hover:bg-slate-100/80 border-slate-200 text-slate-700 hover:text-slate-900 shadow-2xs'
				}`}
			>
				{selectedOption.dot ? (
					<span className={`w-2 h-2 rounded-full shrink-0 ${selectedOption.dot}`} />
				) : (
					<span
						className={`material-symbols-outlined text-[17px] shrink-0 ${
							isFiltered ? 'text-primary' : 'text-slate-500'
						}`}
					>
						account_balance
					</span>
				)}

				<span className="max-w-[130px] sm:max-w-[150px] truncate text-left">
					{selectedOption.label}
				</span>

				{selectedOption.count !== undefined && (
					<span
						className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
							isFiltered
								? 'bg-primary text-white'
								: 'bg-slate-200/90 text-slate-700'
						}`}
					>
						{selectedOption.count}
					</span>
				)}

				{isFiltered && (
					<span
						role="button"
						tabIndex={0}
						onClick={(e) => {
							e.stopPropagation();
							onChange('ALL');
							setSearchTerm('');
						}}
						title="Clear account filter"
						className="p-0.5 hover:bg-primary/15 rounded text-primary/70 hover:text-primary transition-colors cursor-pointer"
					>
						<span className="material-symbols-outlined text-[14px]">close</span>
					</span>
				)}

				<span
					className={`material-symbols-outlined text-[17px] text-slate-400 transition-transform duration-200 shrink-0 ${
						isOpen ? 'rotate-180 text-primary' : ''
					}`}
				>
					expand_more
				</span>
			</button>

			{/* Dropdown Menu Popover */}
			{isOpen && (
				<div
					role="listbox"
					className="absolute left-0 top-full mt-1.5 z-50 w-72 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl ring-1 ring-slate-200/90 p-2 flex flex-col gap-1.5 animate-in fade-in zoom-in-95 duration-100"
				>
					{/* Header */}
					<div className="flex items-center justify-between px-2 py-1 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100">
						<span className="flex items-center gap-1.5">
							<span className="material-symbols-outlined text-[14px]">filter_list</span>
							Filter by Account
						</span>
						{isFiltered && (
							<button
								type="button"
								onClick={() => handleSelect('ALL')}
								className="text-[11px] text-primary hover:underline font-bold cursor-pointer"
							>
								Show All
							</button>
						)}
					</div>

					{/* Options List */}
					<div className="overflow-y-auto flex flex-col gap-0.5 p-0.5 max-h-56">
						{filteredOptions.length > 0 ? (
							filteredOptions.map((opt) => {
								const isSelected = opt.id === value;
								return (
									<button
										key={opt.id}
										type="button"
										role="option"
										aria-selected={isSelected}
										onClick={() => handleSelect(opt.id)}
										className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer group text-left ${
											isSelected
												? 'bg-primary/10 text-primary font-bold ring-1 ring-primary/20'
												: 'text-slate-700 hover:text-slate-900 hover:bg-slate-50'
										}`}
									>
										<div className="flex items-center gap-2 min-w-0 pr-2">
											<span className="truncate">{opt.label}</span>
											{opt.acronym && opt.id !== 'ALL' && opt.acronym.toLowerCase() !== opt.label.toLowerCase() && (
												<span className="text-[10px] font-bold text-slate-400 shrink-0">
													({opt.acronym})
												</span>
											)}
										</div>

										<div className="flex items-center gap-1.5 shrink-0">
											{opt.count !== undefined && (
												<span
													className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold ${
														isSelected
															? 'bg-primary text-white'
															: opt.count > 0
															? 'bg-slate-100 text-slate-700 group-hover:bg-slate-200'
															: 'bg-slate-50 text-slate-400'
													}`}
												>
													{opt.count}
												</span>
											)}
											{isSelected && (
												<span className="material-symbols-outlined text-[16px] text-primary">
													check
												</span>
											)}
										</div>
									</button>
								);
							})
						) : (
							<div className="px-3 py-4 text-center text-slate-400 text-xs">
								No accounts found
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

export default function Settings({
	searchQuery: initialSearch = '',
	onNavigateToJointLoan,
	onSwitchToJointLoan,
}) {
	const [accounts, setAccounts] = useState([]);
	const [isLoading, setIsLoading] = useState(true);
	const [searchQuery, setSearchQuery] = useState(initialSearch);
	const [accountFilter, setAccountFilter] = useState('ALL');
	const [typeFilter, setTypeFilter] = useState('ALL');
	const [approvalFilter, setApprovalFilter] = useState('ALL'); // 'ALL' | 'REQUIRED' | 'NOT_REQUIRED'
	const [isApprovalDropdownOpen, setIsApprovalDropdownOpen] = useState(false);
	const approvalDropdownRef = useRef(null);

	// Pagination State
	const [currentPage, setCurrentPage] = useState(1);
	const pageSize = 10;

	// Close approval filter dropdown on outside click
	useEffect(() => {
		const handleClickOutside = (e) => {
			if (approvalDropdownRef.current && !approvalDropdownRef.current.contains(e.target)) {
				setIsApprovalDropdownOpen(false);
			}
		};
		document.addEventListener('mousedown', handleClickOutside);
		return () => document.removeEventListener('mousedown', handleClickOutside);
	}, []);

	// Modal State
	const [isModalOpen, setIsModalOpen] = useState(false);
	const [editingAccount, setEditingAccount] = useState(null); // null = new, object = edit
	const [formData, setFormData] = useState({
		name: '',
		acronym: '',
		color: 'blue',
		type: 'jl_report',
		is_need_approval: true,
	});
	const [modalError, setModalError] = useState('');
	const [isSubmitting, setIsSubmitting] = useState(false);

	// Delete confirmation modal state
	const [deletingAccount, setDeletingAccount] = useState(null);
	const [isDeleting, setIsDeleting] = useState(false);

	// Followers Management State
	const [followers, setFollowers] = useState([]);
	const [isLoadingFollowers, setIsLoadingFollowers] = useState(true);
	const [followerSearchQuery, setFollowerSearchQuery] = useState('');
	const [followerStatusFilter, setFollowerStatusFilter] = useState('ALL'); // 'ALL' | 'active' | 'inactive'
	const [followerCurrentPage, setFollowerCurrentPage] = useState(1);
	const [isFollowerModalOpen, setIsFollowerModalOpen] = useState(false);
	const [editingFollower, setEditingFollower] = useState(null);
	const [followerFormData, setFollowerFormData] = useState({
		name: '',
		phone: '',
		type: 'partner',
		status: 'active',
	});
	const [followerModalError, setFollowerModalError] = useState('');
	const [isSubmittingFollower, setIsSubmittingFollower] = useState(false);
	const [deletingFollower, setDeletingFollower] = useState(null);
	const [isDeletingFollower, setIsDeletingFollower] = useState(false);

	// Toast / Feedback State
	const [toast, setToast] = useState(null); // { message, type: 'success' | 'error' }

	const showToast = (message, type = 'success') => {
		setToast({ message, type });
		setTimeout(() => setToast(null), 3500);
	};

	// Settings Active Tab State: 'accounts' | 'followers' | 'sftp' | 'tally' | 'uncreated-loans'
	const [activeTab, setActiveTab] = useState('accounts');

	// SFTP Auto-Sync State
	const [sftpConfig, setSftpConfig] = useState({
		enabled: false,
		host: '',
		port: 22,
		username: '',
		password: '',
		key_path: '',
		remote_dir: '/',
		daily_sync_time: '09:00',
		last_sync_time: null,
		last_sync_status: null,
		last_sync_details: null,
	});
	const [isSavingSftp, setIsSavingSftp] = useState(false);
	const [isTestingSftp, setIsTestingSftp] = useState(false);
	const [isSyncingSftp, setIsSyncingSftp] = useState(false);
	const [testResult, setTestResult] = useState(null);
	const [syncResult, setSyncResult] = useState(null);

	const loadSftpConfig = async () => {
		try {
			const data = await api.getSftpConfig();
			if (data) {
				setSftpConfig((prev) => ({ ...prev, ...data }));
			}
		} catch (err) {
			console.warn('Could not load SFTP configuration:', err);
		}
	};

	useEffect(() => {
		if (activeTab === 'sftp') {
			loadSftpConfig();
		}
	}, [activeTab]);

	const handleSaveSftp = async (e) => {
		e?.preventDefault();
		setIsSavingSftp(true);
		try {
			const res = await api.saveSftpConfig(sftpConfig);
			if (res.config) {
				setSftpConfig((prev) => ({ ...prev, ...res.config }));
			}
			showToast('SFTP configuration saved successfully!');
		} catch (err) {
			showToast(err.message || 'Failed to save SFTP configuration', 'error');
		} finally {
			setIsSavingSftp(false);
		}
	};

	const handleTestSftp = async () => {
		setIsTestingSftp(true);
		setTestResult(null);
		try {
			const res = await api.testSftpConnection(sftpConfig);
			setTestResult(res);
			if (res.success) {
				showToast('SFTP Connection verified successfully!');
			} else {
				showToast(res.error || 'Connection failed', 'error');
			}
		} catch (err) {
			setTestResult({ success: false, error: err.message || 'Connection test failed' });
			showToast(err.message || 'Connection test failed', 'error');
		} finally {
			setIsTestingSftp(false);
		}
	};

	const handleSyncNow = async () => {
		setIsSyncingSftp(true);
		setSyncResult(null);
		try {
			const res = await api.syncSftpNow();
			setSyncResult(res);
			if (res.success) {
				showToast(res.message || 'SFTP sync completed successfully!');
				loadSftpConfig();
				window.dispatchEvent(new Event('loan_updated'));
			} else {
				showToast(res.error || 'Sync failed', 'error');
			}
		} catch (err) {
			setSyncResult({ success: false, error: err.message || 'Sync failed' });
			showToast(err.message || 'Sync failed', 'error');
		} finally {
			setIsSyncingSftp(false);
		}
	};

	// Tally Cloud Bridge State
	const [tallyConfig, setTallyConfig] = useState({
		render_api_url: 'https://tally-loandesk-bridge.onrender.com',
		enabled: true,
		last_sync_time: null,
		last_sync_status: null,
		last_sync_message: null,
		total_synced_count: 0,
	});
	const [tallyPayouts, setTallyPayouts] = useState([]);
	const [isLoadingPayouts, setIsLoadingPayouts] = useState(false);
	const [isSavingTally, setIsSavingTally] = useState(false);
	const [isTestingTally, setIsTestingTally] = useState(false);
	const [isSyncingTally, setIsSyncingTally] = useState(false);
	const [tallyTestResult, setTallyTestResult] = useState(null);
	const [tallySyncResult, setTallySyncResult] = useState(null);

	const loadTallyConfig = async () => {
		try {
			const data = await api.getTallyConfig();
			if (data) {
				setTallyConfig((prev) => ({ ...prev, ...data }));
			}
		} catch (err) {
			console.warn('Could not load Tally configuration:', err);
		}
	};

	const loadTallyPayouts = async () => {
		setIsLoadingPayouts(true);
		try {
			const res = await api.getTallyPayouts();
			if (res && Array.isArray(res.payouts)) {
				setTallyPayouts(res.payouts);
			}
		} catch (err) {
			console.warn('Could not load Tally payouts:', err);
		} finally {
			setIsLoadingPayouts(false);
		}
	};

	useEffect(() => {
		if (activeTab === 'tally') {
			loadTallyConfig();
			loadTallyPayouts();
		}
	}, [activeTab]);

	const handleSaveTally = async (e) => {
		e?.preventDefault();
		setIsSavingTally(true);
		try {
			const res = await api.saveTallyConfig(tallyConfig);
			if (res.config) {
				setTallyConfig((prev) => ({ ...prev, ...res.config }));
			}
			showToast('Tally Cloud configuration saved successfully!');
		} catch (err) {
			showToast(err.message || 'Failed to save Tally configuration', 'error');
		} finally {
			setIsSavingTally(false);
		}
	};

	const handleTestTally = async () => {
		setIsTestingTally(true);
		setTallyTestResult(null);
		try {
			const res = await api.testTallyConnection(tallyConfig);
			setTallyTestResult(res);
			if (res.success) {
				showToast('Tally Render Bridge verified successfully!');
			} else {
				showToast(res.message || 'Connection failed', 'error');
			}
		} catch (err) {
			setTallyTestResult({ success: false, message: err.message || 'Connection test failed' });
			showToast(err.message || 'Connection test failed', 'error');
		} finally {
			setIsTestingTally(false);
		}
	};

	const handleSyncTallyNow = async () => {
		setIsSyncingTally(true);
		setTallySyncResult(null);
		try {
			const res = await api.syncTallyNow();
			setTallySyncResult(res);
			if (res.success) {
				showToast(res.message || 'Tally payout sync completed successfully!');
				loadTallyConfig();
				loadTallyPayouts();
				window.dispatchEvent(new Event('loan_updated'));
			} else {
				showToast(res.message || 'Sync failed', 'error');
			}
		} catch (err) {
			setTallySyncResult({ success: false, message: err.message || 'Sync failed' });
			showToast(err.message || 'Sync failed', 'error');
		} finally {
			setIsSyncingTally(false);
		}
	};

	// ==========================================
	// Uncreated Joint Loans Excel Audit State
	// ==========================================
	const DEFAULT_AUDIT_PATH =
		"X:\\ASHWITHA EVANGELIN\\ACCOUNT STATEMENTS\\PAYMENT LIST\\NEW PAYMENT LIST\\Payment details - 2024 & 2025\\JAN - DEC - 2026";
	const [auditCustomLocation, setAuditCustomLocation] = useState(() => {
		const saved = localStorage.getItem('loandesk_audit_base_dir');
		if (saved && (saved.toLowerCase().includes('dummy') || !saved.trim())) {
			localStorage.removeItem('loandesk_audit_base_dir');
			return DEFAULT_AUDIT_PATH;
		}
		return saved || DEFAULT_AUDIT_PATH;
	});
	const [locationInput, setLocationInput] = useState(() => {
		const saved = localStorage.getItem('loandesk_audit_base_dir');
		if (saved && (saved.toLowerCase().includes('dummy') || !saved.trim())) {
			localStorage.removeItem('loandesk_audit_base_dir');
			return DEFAULT_AUDIT_PATH;
		}
		return saved || DEFAULT_AUDIT_PATH;
	});
	const [auditData, setAuditData] = useState(null);
	const [isLoadingAudit, setIsLoadingAudit] = useState(false);
	const [isAuditRescanning, setIsAuditRescanning] = useState(false);
	const [auditError, setAuditError] = useState(null);
	const [auditFolderFilter, setAuditFolderFilter] = useState('ALL');
	const [auditAccountFilter, setAuditAccountFilter] = useState('ALL');
	const [auditStatusFilter, setAuditStatusFilter] = useState('NOT_CREATED'); // 'NOT_CREATED' | 'CREATED' | 'ALL'
	const [auditSearchQuery, setAuditSearchQuery] = useState('');
	const [auditCurrentPage, setAuditCurrentPage] = useState(1);
	const [auditPageSize, setAuditPageSize] = useState(15);
	const [copiedKey, setCopiedKey] = useState(null);

	const fetchUncreatedAudit = async (forceRefresh = false, customBaseDir = null, resetDefault = false) => {
		if (forceRefresh) {
			setIsAuditRescanning(true);
		} else {
			setIsLoadingAudit(true);
		}
		setAuditError(null);
		try {
			const activeDir = resetDefault
				? undefined
				: customBaseDir !== null
				? customBaseDir
				: auditCustomLocation || undefined;

			const res = await api.getUncreatedJointLoansAudit({
				force_refresh: forceRefresh,
				base_dir: activeDir,
				reset_default: resetDefault,
			});
			if (res && res.success) {
				setAuditData(res);
				if (res.base_dir) {
					setAuditCustomLocation(res.base_dir);
					setLocationInput(res.base_dir);
					if (res.is_custom_dir) {
						localStorage.setItem('loandesk_audit_base_dir', res.base_dir);
					} else {
						localStorage.removeItem('loandesk_audit_base_dir');
					}
				}
				if (forceRefresh) {
					showToast('Excel payment lists re-scanned successfully!');
				}
			} else {
				setAuditError(res?.error || 'Failed to scan Excel payment lists');
			}
		} catch (err) {
			console.error('Audit scan error:', err);
			setAuditError(err.message || 'Error connecting to scan service');
			showToast(err.message || 'Scan failed', 'error');
		} finally {
			setIsLoadingAudit(false);
			setIsAuditRescanning(false);
		}
	};

	const handleSaveLocationAndScan = (e) => {
		e?.preventDefault?.();
		if (!locationInput || !locationInput.trim()) {
			showToast('Please enter a valid folder path', 'error');
			return;
		}
		const path = locationInput.trim();
		setAuditCustomLocation(path);
		fetchUncreatedAudit(true, path, false);
	};

	const handleResetLocationToDefault = () => {
		localStorage.removeItem('loandesk_audit_base_dir');
		fetchUncreatedAudit(true, null, true);
	};

	useEffect(() => {
		if (activeTab === 'uncreated-loans' && !auditData && !isLoadingAudit) {
			fetchUncreatedAudit(false);
		}
	}, [activeTab]);

	useEffect(() => {
		setAuditCurrentPage(1);
	}, [auditFolderFilter, auditAccountFilter, auditStatusFilter, auditSearchQuery, auditPageSize]);

	const filteredAuditLoans = useMemo(() => {
		if (!auditData?.loans) return [];
		return auditData.loans.filter((loan) => {
			if (auditStatusFilter === 'NOT_CREATED' && loan.is_created) return false;
			if (auditStatusFilter === 'CREATED' && !loan.is_created) return false;

			if (auditFolderFilter !== 'ALL' && loan.folder !== auditFolderFilter) return false;
			if (auditAccountFilter !== 'ALL' && loan.primary_account !== auditAccountFilter) return false;

			if (auditSearchQuery.trim()) {
				const q = auditSearchQuery.toLowerCase().trim();
				const qNoJl = q.replace(/^jl[-_\s]*/i, '');
				const matchClient =
					(loan.client_name || '').toLowerCase().includes(q) ||
					(loan.raw_client_name || '').toLowerCase().includes(q);
				const matchId =
					(loan.loan_id || '').toLowerCase().includes(q) ||
					(loan.loan_id || '').toLowerCase().includes(qNoJl) ||
					(loan.matched_db_loan?.loan_ref_id || '').toLowerCase().includes(q) ||
					(loan.matched_db_loan?.loan_ref_id || '').toLowerCase().includes(qNoJl);
				const matchFolder = (loan.folder || '').toLowerCase().includes(q);
				const matchSec = (loan.secondary_accounts_str || '').toLowerCase().includes(q);
				const matchDate = (loan.loan_date || '').toLowerCase().includes(q);
				if (!matchClient && !matchId && !matchFolder && !matchSec && !matchDate) return false;
			}
			return true;
		});
	}, [auditData, auditStatusFilter, auditFolderFilter, auditAccountFilter, auditSearchQuery]);

	const auditTotalPages = Math.ceil(filteredAuditLoans.length / auditPageSize) || 1;
	const paginatedAuditLoans = useMemo(() => {
		const start = (auditCurrentPage - 1) * auditPageSize;
		return filteredAuditLoans.slice(start, start + auditPageSize);
	}, [filteredAuditLoans, auditCurrentPage, auditPageSize]);

	const exportAuditToCSV = () => {
		if (!filteredAuditLoans.length) {
			showToast('No loans to export', 'error');
			return;
		}
		const headers = [
			'S.No',
			'Loan Date',
			'Loan ID',
			'Client Name',
			'Raw Client Name',
			'Primary Account',
			'Primary Principal',
			'Primary Share %',
			'Secondary Accounts',
			'Total Principal',
			'Total Repayment',
			'Terms',
			'Folder',
			'File Name',
			'Row #',
			'Status',
			'Matched DB Loan ID',
		];

		const rows = filteredAuditLoans.map((l, idx) => [
			idx + 1,
			`"${l.loan_date || ''}"`,
			`"${l.loan_id || ''}"`,
			`"${(l.client_name || '').replace(/"/g, '""')}"`,
			`"${(l.raw_client_name || '').replace(/"/g, '""')}"`,
			`"${l.primary_account || ''}"`,
			l.primary_principal || 0,
			`"${l.primary_share_pct || 0}%"`,
			`"${(l.secondary_accounts || []).map((s) => `${s.account}: ${s.principal} (${s.share_pct}%)`).join('; ')}"`,
			l.total_principal || 0,
			l.total_repayment || 0,
			`"${l.terms || ''}"`,
			`"${l.folder || ''}"`,
			`"${l.file || ''}"`,
			l.row || '',
			l.is_created ? 'Created' : 'Not Created',
			`"${l.matched_db_loan?.loan_ref_id || ''}"`,
		]);

		const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.setAttribute('download', `uncreated_joint_loans_audit_${new Date().toISOString().slice(0, 10)}.csv`);
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		showToast(`Exported ${filteredAuditLoans.length} loans to CSV`);
	};

	const handleCopyLoanDetails = (loan) => {
		const secStr = (loan.secondary_accounts || [])
			.map((s) => `${s.account}: ${formatCurrency(s.principal)} (${s.share_pct}%)`)
			.join(', ');
		const text = `Loan ID: ${loan.loan_id || 'N/A'}\nDate: ${loan.loan_date}\nClient: ${loan.client_name}\nPrimary: ${loan.primary_account} (${formatCurrency(loan.primary_principal)}) [${loan.primary_share_pct}%]\nSecondary: ${secStr}\nTotal Principal: ${formatCurrency(loan.total_principal)}\nTotal Repay: ${formatCurrency(loan.total_repayment)}\nTerms: ${loan.terms || 'N/A'}\nSource: ${loan.folder} / ${loan.file} (Row ${loan.row})`;
		navigator.clipboard.writeText(text);
		setCopiedKey(loan.unique_key || loan.id);
		showToast('Loan details copied to clipboard!');
		setTimeout(() => setCopiedKey(null), 2500);
	};

	const handleCreateLoanClick = (loan) => {
		handleCopyLoanDetails(loan);
		if (onSwitchToJointLoan) {
			onSwitchToJointLoan();
		} else {
			window.location.href = '/joint-loan';
		}
	};

	// Fetch account names from PostgreSQL
	const loadAccounts = async () => {
		setIsLoading(true);
		try {
			const data = await api.getAccountNames();
			if (Array.isArray(data)) {
				setAccounts(data);
			}
		} catch (err) {
			console.error('Failed to load account names:', err);
			showToast('Failed to load account names from database', 'error');
		} finally {
			setIsLoading(false);
		}
	};

	// Fetch followers from PostgreSQL
	const loadFollowers = async () => {
		setIsLoadingFollowers(true);
		try {
			const data = await api.getFollowers();
			if (Array.isArray(data)) {
				setFollowers(data);
			}
		} catch (err) {
			console.error('Failed to load followers:', err);
			showToast('Failed to load followers from database', 'error');
		} finally {
			setIsLoadingFollowers(false);
		}
	};

	useEffect(() => {
		loadAccounts();
		loadFollowers();
		document.body.style.overflow = '';
		return () => {
			document.body.style.overflow = '';
		};
	}, []);

	// Lock background body scrolling when modals are open and always release on close
	useEffect(() => {
		if (isModalOpen || deletingAccount || isFollowerModalOpen || deletingFollower) {
			document.body.style.overflow = 'hidden';
			const onEsc = (e) => {
				if (e.key === 'Escape') {
					if (deletingFollower && !isDeletingFollower) setDeletingFollower(null);
					else if (isFollowerModalOpen && !isSubmittingFollower) setIsFollowerModalOpen(false);
					else if (deletingAccount && !isDeleting) setDeletingAccount(null);
					else if (isModalOpen && !isSubmitting) setIsModalOpen(false);
				}
			};
			window.addEventListener('keydown', onEsc);
			return () => {
				document.body.style.overflow = '';
				window.removeEventListener('keydown', onEsc);
			};
		} else {
			document.body.style.overflow = '';
		}
	}, [
		isModalOpen,
		deletingAccount,
		isFollowerModalOpen,
		deletingFollower,
		isSubmitting,
		isDeleting,
		isSubmittingFollower,
		isDeletingFollower,
	]);

	// Follower Modal & CRUD Handlers
	const notifyFollowersUpdated = () => {
		try {
			window.dispatchEvent(new CustomEvent('loanDesk_followers_updated'));
		} catch (e) {}
	};

	const handleOpenCreateFollower = () => {
		setEditingFollower(null);
		setFollowerFormData({
			name: '',
			phone: '',
			type: 'partner',
			status: 'active',
		});
		setFollowerModalError('');
		setIsFollowerModalOpen(true);
	};

	const handleOpenEditFollower = (follower) => {
		setEditingFollower(follower);
		const fType = (follower.type || follower.follower_type || 'partner').toLowerCase();
		setFollowerFormData({
			name: follower.name || '',
			phone: follower.phone || '',
			type: fType === 'credit_manager' ? 'credit_manager' : 'partner',
			status: (follower.status || 'active').toLowerCase(),
		});
		setFollowerModalError('');
		setIsFollowerModalOpen(true);
	};

	const handleSubmitFollower = async (e) => {
		e.preventDefault();
		const trimmedName = followerFormData.name.trim();
		const trimmedPhone = followerFormData.phone.trim();

		if (!trimmedName) {
			setFollowerModalError('Follower name is required.');
			return;
		}

		setIsSubmittingFollower(true);
		setFollowerModalError('');
		try {
			if (editingFollower) {
				const res = await api.updateFollower(editingFollower.id, {
					name: trimmedName,
					phone: trimmedPhone,
					type: followerFormData.type,
					status: followerFormData.status,
				});
				if (res?.follower) {
					setFollowers((prev) =>
						prev
							.map((f) => (f.id === editingFollower.id ? res.follower : f))
							.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
					);
					showToast(`Follower '${res.follower.name}' updated successfully!`);
					setIsFollowerModalOpen(false);
					notifyFollowersUpdated();
				}
			} else {
				const res = await api.createFollower({
					name: trimmedName,
					phone: trimmedPhone,
					type: followerFormData.type,
					status: followerFormData.status,
				});
				if (res?.follower) {
					setFollowers((prev) =>
						[...prev, res.follower].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
					);
					showToast(`Follower '${res.follower.name}' created successfully!`);
					setIsFollowerModalOpen(false);
					notifyFollowersUpdated();
				}
			}
		} catch (err) {
			setFollowerModalError(err.message || 'Operation failed. Please verify input.');
		} finally {
			setIsSubmittingFollower(false);
		}
	};

	const handleConfirmDeleteFollower = async () => {
		if (!deletingFollower) return;
		setIsDeletingFollower(true);
		try {
			await api.deleteFollower(deletingFollower.id);
			setFollowers((prev) => prev.filter((f) => f.id !== deletingFollower.id));
			showToast(`Follower '${deletingFollower.name}' deleted successfully!`);
			setDeletingFollower(null);
			notifyFollowersUpdated();
		} catch (err) {
			showToast(err.message || 'Failed to delete follower', 'error');
		} finally {
			setIsDeletingFollower(false);
		}
	};

	const handleNameChange = (val) => {
		setFormData((prev) => ({ ...prev, name: val }));
	};

	// Open Create Modal
	const handleOpenCreate = () => {
		setEditingAccount(null);
		setFormData({
			name: '',
			acronym: '',
			color: 'blue',
			type: 'jl_report',
			is_need_approval: true,
		});
		setModalError('');
		setIsModalOpen(true);
	};

	// Open Edit Modal
	const handleOpenEdit = (acc) => {
		setEditingAccount(acc);
		setFormData({
			name: acc.name,
			acronym: acc.acronym,
			color: acc.color || 'blue',
			type: acc.type || 'jl_report',
			is_need_approval: acc.is_need_approval !== false,
		});
		setModalError('');
		setIsModalOpen(true);
	};

	// Save or Update Account Name
	const handleSubmit = async (e) => {
		e.preventDefault();
		const trimmedName = formData.name.trim();
		const trimmedAcronym = formData.acronym.trim().toUpperCase();

		if (!trimmedName) {
			setModalError('Account name is required.');
			return;
		}
		if (!trimmedAcronym) {
			setModalError('Acronym is required.');
			return;
		}

		setIsSubmitting(true);
		setModalError('');

		try {
			if (editingAccount) {
				const res = await api.updateAccountName(editingAccount.id, {
					...formData,
					name: trimmedName,
					acronym: trimmedAcronym,
				});
				if (res.account) {
					setAccounts((prev) =>
						prev.map((a) => (a.id === editingAccount.id ? res.account : a))
					);
					showToast(`Account '${res.account.name}' updated successfully!`);
					setIsModalOpen(false);
				}
			} else {
				const res = await api.createAccountName({
					...formData,
					name: trimmedName,
					acronym: trimmedAcronym,
				});
				if (res.account) {
					setAccounts((prev) => [...prev, res.account]);
					showToast(`Account '${res.account.name}' created successfully!`);
					setIsModalOpen(false);
				}
			}
		} catch (err) {
			setModalError(err.message || 'Operation failed. Please verify input.');
		} finally {
			setIsSubmitting(false);
		}
	};

	// Delete Account Name
	const handleConfirmDelete = async () => {
		if (!deletingAccount) return;
		setIsDeleting(true);
		try {
			await api.deleteAccountName(deletingAccount.id);
			setAccounts((prev) => prev.filter((a) => a.id !== deletingAccount.id));
			showToast(`Account '${deletingAccount.name}' deleted successfully!`);
			setDeletingAccount(null);
		} catch (err) {
			showToast(err.message || 'Failed to delete account', 'error');
		} finally {
			setIsDeleting(false);
		}
	};

	// Filter accounts
	const filteredAccounts = useMemo(() => {
		return accounts.filter((acc) => {
			const query = searchQuery.toLowerCase().trim();
			const matchesQuery =
				!query ||
				(acc.name && acc.name.toLowerCase().includes(query)) ||
				(acc.acronym && acc.acronym.toLowerCase().includes(query));

			const matchesType =
				typeFilter === 'ALL' || acc.type === typeFilter;

			const matchesApproval =
				approvalFilter === 'ALL' ||
				(approvalFilter === 'REQUIRED' && acc.is_need_approval) ||
				(approvalFilter === 'NOT_REQUIRED' && !acc.is_need_approval);

			const matchesAccount =
				accountFilter === 'ALL' ||
				(acc.name && acc.name.toLowerCase() === accountFilter.toLowerCase()) ||
				String(acc.id) === String(accountFilter);

			return matchesQuery && matchesType && matchesApproval && matchesAccount;
		});
	}, [accounts, searchQuery, typeFilter, approvalFilter, accountFilter]);

	// Dynamic account name filter options
	const accountFilterOptions = useMemo(() => {
		const opts = [
			{ id: 'ALL', label: 'All Accounts', acronym: '', count: accounts.length, dot: null }
		];
		const sorted = [...accounts].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
		sorted.forEach((acc) => {
			const token = getColorToken(acc.color);
			opts.push({
				id: acc.name,
				label: acc.name,
				acronym: acc.acronym || '',
				dot: token.dot || 'bg-slate-400',
			});
		});
		return opts;
	}, [accounts]);

	// Counts for approval filter
	const approvalCounts = useMemo(() => {
		const all = accounts.length;
		const required = accounts.filter((a) => a.is_need_approval).length;
		const notRequired = accounts.filter((a) => !a.is_need_approval).length;
		return { ALL: all, REQUIRED: required, NOT_REQUIRED: notRequired };
	}, [accounts]);

	// Reset to page 1 on search or filter change
	useEffect(() => {
		setCurrentPage(1);
	}, [searchQuery, approvalFilter, accountFilter]);

	// Pagination calculations
	const totalItems = filteredAccounts.length;
	const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

	useEffect(() => {
		if (currentPage > totalPages) {
			setCurrentPage(totalPages);
		}
	}, [currentPage, totalPages]);

	const startIndex = (currentPage - 1) * pageSize;
	const endIndex = Math.min(startIndex + pageSize, totalItems);

	const paginatedAccounts = useMemo(() => {
		return filteredAccounts.slice(startIndex, endIndex);
	}, [filteredAccounts, startIndex, endIndex]);

	const getPageNumbers = () => getPaginationRange(currentPage, totalPages);

	// Followers filtering, metrics & pagination
	const filteredFollowers = useMemo(() => {
		const query = followerSearchQuery.toLowerCase().trim();
		return followers.filter((f) => {
			const matchesQuery =
				!query ||
				(f.name && f.name.toLowerCase().includes(query)) ||
				(f.phone && f.phone.toLowerCase().includes(query));
			const statusVal = (f.status || 'active').toLowerCase();
			const matchesStatus =
				followerStatusFilter === 'ALL' || statusVal === followerStatusFilter;
			return matchesQuery && matchesStatus;
		});
	}, [followers, followerSearchQuery, followerStatusFilter]);

	const followerStats = useMemo(() => {
		const total = followers.length;
		const active = followers.filter((f) => (f.status || 'active').toLowerCase() === 'active').length;
		const inactive = followers.filter((f) => (f.status || 'active').toLowerCase() === 'inactive').length;
		return { total, active, inactive };
	}, [followers]);

	const followerTotalItems = filteredFollowers.length;
	const followerTotalPages = Math.max(1, Math.ceil(followerTotalItems / pageSize));

	useEffect(() => {
		setFollowerCurrentPage(1);
	}, [followerSearchQuery, followerStatusFilter]);

	useEffect(() => {
		if (followerCurrentPage > followerTotalPages) {
			setFollowerCurrentPage(followerTotalPages);
		}
	}, [followerCurrentPage, followerTotalPages]);

	const followerStartIndex = (followerCurrentPage - 1) * pageSize;
	const followerEndIndex = Math.min(followerStartIndex + pageSize, followerTotalItems);

	const paginatedFollowers = useMemo(
		() => filteredFollowers.slice(followerStartIndex, followerEndIndex),
		[filteredFollowers, followerStartIndex, followerEndIndex]
	);

	const followerPageNumbers = getPaginationRange(followerCurrentPage, followerTotalPages);

	// Metrics
	const stats = useMemo(() => {
		const total = accounts.length;
		const jlCount = accounts.filter((a) => a.type === 'jl_report').length;
		const shortCount = accounts.filter((a) => a.type === 'short_loan').length;
		const approvalCount = accounts.filter((a) => a.is_need_approval).length;
		return { total, jlCount, shortCount, approvalCount };
	}, [accounts]);

	const selectedColorToken = useMemo(() => getColorToken(formData.color), [formData.color]);

	return (
		<div className="w-full space-y-6">
			{/* Toast Notification */}
			{toast && (
				<div
					className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-xl border text-[13px] font-bold animate-in fade-in slide-in-from-bottom-3 duration-200 ${
						toast.type === 'error'
							? 'bg-rose-50 text-rose-800 border-rose-200'
							: 'bg-emerald-50 text-emerald-800 border-emerald-200'
					}`}
				>
					<span className="material-symbols-outlined text-[18px]">
						{toast.type === 'error' ? 'error' : 'check_circle'}
					</span>
					<span>{toast.message}</span>
					<button
						onClick={() => setToast(null)}
						className="ml-2 text-slate-400 hover:text-slate-600 p-0.5"
					>
						<span className="material-symbols-outlined text-[16px]">close</span>
					</button>
				</div>
			)}

			{/* Top Header & Page Title */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<div className="flex items-center gap-3">
						<div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shadow-xs">
							<span className="material-symbols-outlined text-[24px]">tune</span>
						</div>
						<div>
							<h1 className="text-[24px] font-extrabold text-slate-900 tracking-tight leading-tight">
								{activeTab === 'uncreated-loans'
									? 'Uncreated Joint Loans'
									: activeTab === 'followers'
									? 'Followers Management'
									: activeTab === 'sftp'
									? 'SFTP Ingestion Settings'
									: activeTab === 'tally'
									? 'Tally Cloud Bridge'
									: 'Settings & Entities'}
							</h1>
							<p className="text-[12px] text-slate-500 mt-0.5">
								{activeTab === 'uncreated-loans'
									? 'Audit 2026 Excel payment lists (green rows) across month folders to find facilities not yet in system'
									: activeTab === 'followers'
									? 'Create, edit, and manage followers and executives assigned to loan facilities'
									: activeTab === 'sftp'
									? 'Configure automated server file synchronization and schedule settings'
									: activeTab === 'tally'
									? 'Configure Tally Cloud Render Bridge for automated installment payout reconciliations'
									: 'Configure organization co-lending partner accounts, acronyms, and approval workflows'}
							</p>
						</div>
					</div>
				</div>

				<div className="flex items-center gap-3">
					{activeTab === 'accounts' ? (
						<button
							onClick={handleOpenCreate}
							className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-primary-container hover:bg-primary text-on-primary font-bold text-[13.5px] shadow-sm hover:shadow active:scale-98 transition-all shrink-0 cursor-pointer"
						>
							<span className="material-symbols-outlined text-[19px]">add</span>
							<span>Add Account Name</span>
						</button>
					) : activeTab === 'followers' ? (
						<button
							onClick={handleOpenCreateFollower}
							className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-primary-container hover:bg-primary text-on-primary font-bold text-[13.5px] shadow-sm hover:shadow active:scale-98 transition-all shrink-0 cursor-pointer"
						>
							<span className="material-symbols-outlined text-[19px]">person_add</span>
							<span>Add Follower</span>
						</button>
					) : activeTab === 'sftp' ? (
						<button
							onClick={handleSyncNow}
							disabled={isSyncingSftp || !sftpConfig.host}
							className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-[13.5px] shadow-sm hover:shadow active:scale-98 transition-all shrink-0 disabled:opacity-50 cursor-pointer"
						>
							{isSyncingSftp ? (
								<span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
							) : (
								<span className="material-symbols-outlined text-[18px]">sync</span>
							)}
							<span>Sync SFTP Now</span>
						</button>
					) : activeTab === 'tally' ? (
						<button
							onClick={handleSyncTallyNow}
							disabled={isSyncingTally || !tallyConfig.render_api_url}
							className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-[13.5px] shadow-sm hover:shadow active:scale-98 transition-all shrink-0 disabled:opacity-50 cursor-pointer"
						>
							{isSyncingTally ? (
								<span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
							) : (
								<span className="material-symbols-outlined text-[18px]">sync</span>
							)}
							<span>Sync Tally Now</span>
						</button>
					) : activeTab === 'uncreated-loans' ? (
						<button
							onClick={() => fetchUncreatedAudit(true)}
							disabled={isAuditRescanning || isLoadingAudit}
							className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-primary-container hover:bg-primary text-on-primary font-bold text-[13.5px] shadow-sm hover:shadow active:scale-98 transition-all shrink-0 disabled:opacity-60 cursor-pointer"
						>
							<span className={`material-symbols-outlined text-[19px] ${isAuditRescanning ? 'animate-spin' : ''}`}>
								sync
							</span>
							<span>{isAuditRescanning ? 'Scanning Excel Files...' : 'Re-scan Excel Files'}</span>
						</button>
					) : null}
				</div>
			</div>

			{/* Tab Switcher */}
			<div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto">
				<button
					type="button"
					onClick={() => setActiveTab('accounts')}
					className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
						activeTab === 'accounts'
							? 'border-primary text-primary'
							: 'border-transparent text-slate-500 hover:text-slate-800'
					}`}
				>
					<span className="material-symbols-outlined text-[19px]">corporate_fare</span>
					<span>Accounts</span>
				</button>

				<button
					type="button"
					onClick={() => setActiveTab('followers')}
					className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
						activeTab === 'followers'
							? 'border-primary text-primary'
							: 'border-transparent text-slate-500 hover:text-slate-800'
					}`}
				>
					<span className="material-symbols-outlined text-[19px]">groups</span>
					<span>Followers</span>
					{followers.length > 0 && (
						<span
							className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
								activeTab === 'followers'
									? 'bg-primary/15 text-primary'
									: 'bg-slate-100 text-slate-600'
							}`}
						>
							{followers.length}
						</span>
					)}
				</button>

				<button
					type="button"
					onClick={() => setActiveTab('sftp')}
					className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
						activeTab === 'sftp'
							? 'border-primary text-primary'
							: 'border-transparent text-slate-500 hover:text-slate-800'
					}`}
				>
					<span className="material-symbols-outlined text-[19px]">cloud_sync</span>
					<span>SFTP Auto-Sync</span>
				</button>

				<button
					type="button"
					onClick={() => setActiveTab('tally')}
					className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
						activeTab === 'tally'
							? 'border-primary text-primary'
							: 'border-transparent text-slate-500 hover:text-slate-800'
					}`}
				>
					<span className="material-symbols-outlined text-[19px]">account_balance</span>
					<span>Tally Cloud Sync</span>
				</button>

				<button
					type="button"
					onClick={() => setActiveTab('uncreated-loans')}
					className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
						activeTab === 'uncreated-loans'
							? 'border-primary text-primary'
							: 'border-transparent text-slate-500 hover:text-slate-800'
					}`}
				>
					<span className="material-symbols-outlined text-[19px]">rule_folder</span>
					<span>Uncreated Joint Loans</span>
					{auditData?.summary?.not_created_count > 0 && (
						<span
							className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
								activeTab === 'uncreated-loans'
									? 'bg-rose-100 text-rose-700 ring-1 ring-rose-200'
									: 'bg-rose-50 text-rose-600'
							}`}
						>
							{auditData.summary.not_created_count}
						</span>
					)}
				</button>
			</div>

			{activeTab === 'accounts' && (
				<>
					{/* Stat Highlights Row */}
					<div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Total Entities</span>
								<span className="material-symbols-outlined text-primary text-[20px]">corporate_fare</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{stats.total}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Stored in PostgreSQL</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>JL Reports</span>
								<span className="material-symbols-outlined text-purple-600 text-[20px]">handshake</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{stats.jlCount}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Active co-lenders</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Short Loans</span>
								<span className="material-symbols-outlined text-teal-600 text-[20px]">payments</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{stats.shortCount}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Credit line partners</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Approval Req.</span>
								<span className="material-symbols-outlined text-amber-600 text-[20px]">verified</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{stats.approvalCount}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Mandatory secondary check</div>
						</div>
					</div>

					{/* Main Card: Controls, Filters & Accounts Table (Requests.jsx style) */}
					<div className="bg-white rounded-3xl p-5 sm:p-6 shadow-sm ring-1 ring-slate-200/80 flex flex-col gap-5">
						{/* Top Controls: Filter Dropdowns on Left, Search Input on Right */}
						<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
							{/* Filter Dropdowns on Left */}
							<div className="flex items-center flex-wrap gap-2.5">
								{/* Modern Account Name Filter Dropdown */}
								<ModernAccountDropdown
									value={accountFilter}
									onChange={setAccountFilter}
									options={accountFilterOptions}
								/>

								{/* Modern Approval Filter Dropdown */}
								<div className="relative" ref={approvalDropdownRef}>
									<button
										type="button"
										onClick={() => setIsApprovalDropdownOpen((prev) => !prev)}
										className={`h-9 inline-flex items-center gap-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer select-none ${
											isApprovalDropdownOpen
												? 'bg-white border-primary ring-2 ring-primary/20 text-slate-900 shadow-xs'
												: approvalFilter !== 'ALL'
												? 'bg-primary/5 hover:bg-primary/10 border-primary/30 text-primary font-bold shadow-2xs'
												: 'bg-slate-50 hover:bg-slate-100/80 border-slate-200 text-slate-700 hover:text-slate-900 shadow-2xs'
										}`}
									>
										<span className="material-symbols-outlined text-[17px] text-slate-500">
											verified
										</span>
										<span className="text-slate-500 font-medium">Approval:</span>
										<span className="font-bold flex items-center gap-1.5 text-slate-800">
											{approvalFilter === 'REQUIRED' && (
												<span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
											)}
											{approvalFilter === 'NOT_REQUIRED' && (
												<span className="w-2 h-2 rounded-full bg-slate-400 inline-block" />
											)}
											{approvalFilter === 'ALL'
												? 'All'
												: approvalFilter === 'REQUIRED'
												? 'Required'
												: 'Not Required'}
										</span>
										{approvalFilter !== 'ALL' && (
											<span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-primary text-white">
												{approvalCounts[approvalFilter]}
											</span>
										)}
										<span
											className={`material-symbols-outlined text-[17px] text-slate-400 transition-transform duration-200 shrink-0 ${
												isApprovalDropdownOpen ? 'rotate-180 text-primary' : ''
											}`}
										>
											expand_more
										</span>
									</button>

									{/* Floating Dropdown Popover */}
									{isApprovalDropdownOpen && (
										<div className="absolute left-0 top-full mt-1.5 w-52 bg-white rounded-2xl shadow-xl border border-slate-200/90 p-1.5 z-30 animate-in fade-in zoom-in-95 duration-150">
											<div className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 border-b border-slate-100 mb-1">
												Filter by Approval
											</div>
											{[
												{ id: 'ALL', label: 'All', dot: null, count: approvalCounts.ALL },
												{ id: 'REQUIRED', label: 'Required', dot: 'bg-emerald-500', count: approvalCounts.REQUIRED },
												{ id: 'NOT_REQUIRED', label: 'Not Required', dot: 'bg-slate-400', count: approvalCounts.NOT_REQUIRED },
											].map((opt) => {
												const isSelected = approvalFilter === opt.id;
												return (
													<button
														key={opt.id}
														type="button"
														onClick={() => {
															setApprovalFilter(opt.id);
															setIsApprovalDropdownOpen(false);
														}}
														className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
															isSelected
																? 'bg-primary/10 text-primary font-bold ring-1 ring-primary/20'
																: 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
														}`}
													>
														<div className="flex items-center gap-2">
															{opt.dot ? (
																<span className={`w-2 h-2 rounded-full ${opt.dot}`} />
															) : (
																<span className="material-symbols-outlined text-[15px] text-slate-400">
																	apps
																</span>
															)}
															<span>{opt.label}</span>
														</div>
														<div className="flex items-center gap-1.5">
															<span
																className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
																	isSelected
																		? 'bg-primary text-white'
																		: 'bg-slate-100 text-slate-600'
																}`}
															>
																{opt.count}
															</span>
															{isSelected && (
																<span
																	className="material-symbols-outlined text-primary text-[16px]"
																	style={{ fontFamily: 'Material Symbols Outlined' }}
																>
																	check
																</span>
															)}
														</div>
													</button>
												);
											})}
										</div>
									)}
								</div>

								{/* Reset button */}
								{(accountFilter !== 'ALL' || approvalFilter !== 'ALL' || searchQuery) && (
									<button
										type="button"
										onClick={() => {
											setAccountFilter('ALL');
											setApprovalFilter('ALL');
											setSearchQuery('');
										}}
										className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs font-bold transition-all cursor-pointer shadow-2xs"
										title="Reset all filters"
									>
										<span className="material-symbols-outlined text-[15px]">filter_list_off</span>
										<span>Reset All</span>
									</button>
								)}
							</div>

							{/* Search Input on Right */}
							<div className="relative min-w-[200px] sm:w-72">
								<span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
									search
								</span>
								<input
									type="text"
									value={searchQuery}
									onChange={(e) => setSearchQuery(e.target.value)}
									placeholder="Search account name or acronym..."
									className="w-full h-9 pl-8 pr-8 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:bg-white placeholder:text-slate-400 font-medium"
								/>
								{searchQuery && (
									<button
										type="button"
										onClick={() => setSearchQuery('')}
										className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
									>
										<span className="material-symbols-outlined text-[16px]">close</span>
									</button>
								)}
							</div>
						</div>

						{/* Table Container */}
						<div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
							<table className="w-full text-left border-collapse">
								<thead>
									<tr className="bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
										<th className="py-3 px-4 text-center w-14 whitespace-nowrap">S.No</th>
										<th className="py-3 px-4 whitespace-nowrap">Account Name</th>
										<th className="py-3 px-4 whitespace-nowrap">Acronym</th>
										<th className="py-3 px-4 whitespace-nowrap">Approval</th>
										<th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-slate-100 text-[13px] bg-white">
									{isLoading ? (
										<TableLoader colSpan={5} text="Loading account names from database..." size="lg" />
									) : filteredAccounts.length === 0 ? (
										<tr>
											<td colSpan="5" className="py-16 text-center">
												<div className="max-w-sm mx-auto">
													<div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
														<span className="material-symbols-outlined text-[28px]">search_off</span>
													</div>
													<h3 className="text-sm font-bold text-slate-800">No account names match your criteria</h3>
													<p className="text-xs text-slate-500 mt-1">
														Try adjusting your search terms or filters, or add a new co-lending partner account.
													</p>
													<div className="mt-4 flex items-center justify-center gap-2.5">
														{(accountFilter !== 'ALL' || approvalFilter !== 'ALL' || searchQuery) && (
															<button
																type="button"
																onClick={() => {
																	setAccountFilter('ALL');
																	setApprovalFilter('ALL');
																	setSearchQuery('');
																}}
																className="text-xs font-bold text-primary hover:underline cursor-pointer"
															>
																Clear filters
															</button>
														)}
														<button
															type="button"
															onClick={handleOpenCreate}
															className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/10 text-primary font-bold text-xs hover:bg-primary/20 transition-all cursor-pointer"
														>
															<span className="material-symbols-outlined text-[15px]">add</span>
															<span>Create New Account</span>
														</button>
													</div>
												</div>
											</td>
										</tr>
									) : (
										paginatedAccounts.map((acc, index) => {
											const colorToken = getColorToken(acc.color);
											return (
												<tr
													key={acc.id}
													className="hover:bg-slate-50 transition-colors group cursor-pointer"
												>
													<td className="py-3 px-4 text-center font-bold text-xs text-slate-500">
														{startIndex + index + 1}
													</td>

													{/* Account Name */}
													<td className="py-3 px-4">
														<div className="font-bold text-slate-900 group-hover:text-primary transition-colors leading-tight">
															{acc.name}
														</div>
													</td>

													{/* Acronym Tag */}
													<td className="py-3 px-4 whitespace-nowrap">
														<span
															className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-extrabold ring-1 ${colorToken.bg} ${colorToken.text} ${colorToken.ring}`}
														>
															{acc.acronym}
														</span>
													</td>

													{/* Approval Workflow */}
													<td className="py-3 px-4 whitespace-nowrap">
														{acc.is_need_approval ? (
															<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300">
																<span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
																Required
															</span>
														) : (
															<span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 ring-1 ring-slate-300">
																<span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
																Not Required
															</span>
														)}
													</td>

													{/* Actions */}
													<td className="py-3 px-4 text-right whitespace-nowrap">
														<div className="flex items-center justify-end gap-1">
															<button
																type="button"
																onClick={(e) => {
																	e.stopPropagation();
																	handleOpenEdit(acc);
																}}
																title="Edit Account"
																className="p-1.5 flex items-center justify-center rounded-lg text-slate-400 hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
															>
																<span className="material-symbols-outlined" style={{ fontSize: '18px' }}>edit</span>
															</button>
															<button
																type="button"
																onClick={(e) => {
																	e.stopPropagation();
																	setDeletingAccount(acc);
																}}
																title="Delete Account"
																className="p-1.5 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
															>
																<span className="material-symbols-outlined" style={{ fontSize: '18px' }}>delete</span>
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
								{/* Left: Summary Count */}
								<div className="flex items-center gap-2 text-slate-500 font-medium text-center sm:text-left">
									<span>
										Showing{' '}
										<span className="font-bold text-slate-900">
											{totalItems === 0 ? 0 : startIndex + 1}
										</span>{' '}
										to <span className="font-bold text-slate-900">{endIndex}</span> of{' '}
										<span className="font-bold text-slate-900">{totalItems}</span> accounts
									</span>
									{totalItems !== accounts.length && (
										<span className="text-[11px] font-semibold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full ring-1 ring-slate-200/70">
											{accounts.length} total
										</span>
									)}
								</div>

								{/* Right: Page Navigation Buttons */}
								<div className="flex items-center gap-1">
									{/* First Page */}
									<button
										type="button"
										onClick={() => setCurrentPage(1)}
										disabled={currentPage === 1}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="First page"
										aria-label="First page"
									>
										<span className="material-symbols-outlined text-[18px]">first_page</span>
									</button>

									{/* Previous Page */}
									<button
										type="button"
										onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
										disabled={currentPage === 1}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="Previous page"
										aria-label="Previous page"
									>
										<span className="material-symbols-outlined text-[18px]">chevron_left</span>
									</button>

									{/* Numeric Page Buttons */}
									<div className="flex items-center gap-1 mx-0.5">
										{getPageNumbers().map((page, pIdx) => {
											if (page === '...') {
												return (
													<span
														key={`ellipsis-${pIdx}`}
														className="h-8 w-6 flex items-center justify-center text-slate-400 font-bold text-[12px]"
													>
														…
													</span>
												);
											}
											const isCurrent = page === currentPage;
											return (
												<button
													key={page}
													type="button"
													onClick={() => setCurrentPage(page)}
													aria-label={`Page ${page}`}
													aria-current={isCurrent ? 'page' : undefined}
													className={`h-8 min-w-[32px] px-2 flex items-center justify-center rounded-xl text-[12px] font-bold transition-all active:scale-95 cursor-pointer ${
														isCurrent
															? 'bg-primary text-white shadow-xs'
															: 'text-slate-700 hover:text-slate-900 hover:bg-white'
													}`}
												>
													{page}
												</button>
											);
										})}
									</div>

									{/* Next Page */}
									<button
										type="button"
										onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
										disabled={currentPage === totalPages || totalItems === 0}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="Next page"
										aria-label="Next page"
									>
										<span className="material-symbols-outlined text-[18px]">chevron_right</span>
									</button>

									{/* Last Page */}
									<button
										type="button"
										onClick={() => setCurrentPage(totalPages)}
										disabled={currentPage === totalPages || totalItems === 0}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="Last page"
										aria-label="Last page"
									>
										<span className="material-symbols-outlined text-[18px]">last_page</span>
									</button>
								</div>
							</div>
						</div>
					</div>
				</>
			)}

			{/* Followers Management Tab */}
			{activeTab === 'followers' && (
				<>
					{/* Stat Highlights Row */}
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Total Followers</span>
								<span className="material-symbols-outlined text-primary text-[20px]">groups</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{followerStats.total}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Saved in PostgreSQL</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Active Followers</span>
								<span className="material-symbols-outlined text-emerald-600 text-[20px]">check_circle</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{followerStats.active}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Available in loan creation</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Inactive</span>
								<span className="material-symbols-outlined text-slate-400 text-[20px]">pause_circle</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{followerStats.inactive}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Hidden from new selection</div>
						</div>
					</div>

					{/* Main Card: Controls, Status Filters & Followers Table */}
					<div className="bg-white rounded-3xl p-5 sm:p-6 shadow-sm ring-1 ring-slate-200/80 flex flex-col gap-5">
						{/* Top Controls */}
						<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
							{/* Status Filter Pills on Left */}
							<div className="flex items-center flex-wrap gap-2">
								{[
									{ id: 'ALL', label: 'All', count: followerStats.total },
									{ id: 'active', label: 'Active', count: followerStats.active },
									{ id: 'inactive', label: 'Inactive', count: followerStats.inactive },
								].map((opt) => {
									const isSelected = followerStatusFilter === opt.id;
									return (
										<button
											key={opt.id}
											type="button"
											onClick={() => setFollowerStatusFilter(opt.id)}
											className={`h-9 inline-flex items-center gap-2 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer select-none ${
												isSelected
													? 'bg-primary/10 border-primary/30 text-primary font-bold shadow-2xs'
													: 'bg-slate-50 hover:bg-slate-100/80 border-slate-200 text-slate-700 hover:text-slate-900 shadow-2xs'
											}`}
										>
											{opt.id === 'active' && (
												<span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
											)}
											{opt.id === 'inactive' && (
												<span className="w-2 h-2 rounded-full bg-slate-400 inline-block" />
											)}
											<span>{opt.label}</span>
											<span
												className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
													isSelected ? 'bg-primary text-white' : 'bg-slate-200/70 text-slate-600'
												}`}
											>
												{opt.count}
											</span>
										</button>
									);
								})}

								{(followerStatusFilter !== 'ALL' || followerSearchQuery) && (
									<button
										type="button"
										onClick={() => {
											setFollowerStatusFilter('ALL');
											setFollowerSearchQuery('');
										}}
										className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs font-bold transition-all cursor-pointer shadow-2xs"
									>
										<span className="material-symbols-outlined text-[15px]">filter_list_off</span>
										<span>Reset</span>
									</button>
								)}
							</div>

							{/* Search Input on Right */}
							<div className="relative min-w-[200px] sm:w-72">
								<span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
									search
								</span>
								<input
									type="text"
									value={followerSearchQuery}
									onChange={(e) => setFollowerSearchQuery(e.target.value)}
									placeholder="Search follower name or phone..."
									className="w-full h-9 pl-8 pr-8 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-primary/20 focus:bg-white placeholder:text-slate-400 font-medium"
								/>
								{followerSearchQuery && (
									<button
										type="button"
										onClick={() => setFollowerSearchQuery('')}
										className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
									>
										<span className="material-symbols-outlined text-[16px]">close</span>
									</button>
								)}
							</div>
						</div>

						{/* Followers Table */}
						<div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
							<table className="w-full text-left border-collapse">
								<thead>
									<tr className="bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
										<th className="py-3 px-4 text-center w-14 whitespace-nowrap">S.No</th>
										<th className="py-3 px-4 whitespace-nowrap">Follower</th>
										<th className="py-3 px-4 whitespace-nowrap">Type</th>
										<th className="py-3 px-4 whitespace-nowrap">Status</th>
										<th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-slate-100 text-[13px] bg-white">
									{isLoadingFollowers ? (
										<TableLoader colSpan={5} text="Loading followers from database..." size="lg" />
									) : filteredFollowers.length === 0 ? (
										<tr>
											<td colSpan="5" className="py-16 text-center">
												<div className="max-w-sm mx-auto">
													<div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
														<span className="material-symbols-outlined text-[28px]">person_search</span>
													</div>
													<h3 className="text-sm font-bold text-slate-800">
														{followers.length === 0 ? 'No followers added yet' : 'No followers match your criteria'}
													</h3>
													<p className="text-xs text-slate-500 mt-1">
														{followers.length === 0
															? 'Add field followers or executives so they can be assigned to Joint Loans.'
															: 'Try adjusting your search or status filter.'}
													</p>
													<div className="mt-4 flex items-center justify-center gap-2.5">
														{(followerStatusFilter !== 'ALL' || followerSearchQuery) && (
															<button
																type="button"
																onClick={() => {
																	setFollowerStatusFilter('ALL');
																	setFollowerSearchQuery('');
																}}
																className="text-xs font-bold text-primary hover:underline cursor-pointer"
															>
																Clear filters
															</button>
														)}
														<button
															type="button"
															onClick={handleOpenCreateFollower}
															className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/10 text-primary font-bold text-xs hover:bg-primary/20 transition-all cursor-pointer"
														>
															<span className="material-symbols-outlined text-[15px]">person_add</span>
															<span>Add Follower</span>
														</button>
													</div>
												</div>
											</td>
										</tr>
									) : (
										paginatedFollowers.map((follower, index) => {
											const isActive = (follower.status || 'active').toLowerCase() === 'active';
											const initials = (follower.name || '?')
												.trim()
												.split(/\s+/)
												.slice(0, 2)
												.map((part) => part[0]?.toUpperCase() || '')
												.join('');
											return (
												<tr
													key={follower.id}
													className="hover:bg-slate-50 transition-colors group"
												>
													<td className="py-3 px-4 text-center font-bold text-xs text-slate-500">
														{followerStartIndex + index + 1}
													</td>
													<td className="py-3 px-4">
														<div className="flex items-center gap-2.5">
															<span className="font-bold text-slate-900 group-hover:text-primary transition-colors leading-tight">
																{follower.name}
															</span>
														</div>
													</td>
													<td className="py-3 px-4 whitespace-nowrap">
														{(follower.type || follower.follower_type || 'partner').toLowerCase() === 'credit_manager' ? (
															<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 ring-1 ring-purple-200">
																Credit Manager
															</span>
														) : (
															<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 ring-1 ring-blue-200">
																Partner
															</span>
														)}
													</td>
													<td className="py-3 px-4 whitespace-nowrap">
														{isActive ? (
															<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300">
																<span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
																Active
															</span>
														) : (
															<span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 ring-1 ring-slate-300">
																<span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
																Inactive
															</span>
														)}
													</td>
													<td className="py-3 px-4 text-right whitespace-nowrap">
														<div className="flex items-center justify-end gap-1">
															<button
																type="button"
																onClick={() => handleOpenEditFollower(follower)}
																title="Edit Follower"
																className="p-1.5 flex items-center justify-center rounded-lg text-slate-400 hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
															>
																<span className="material-symbols-outlined" style={{ fontSize: '18px' }}>edit</span>
															</button>
															<button
																type="button"
																onClick={() => setDeletingFollower(follower)}
																title="Delete Follower"
																className="p-1.5 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
															>
																<span className="material-symbols-outlined" style={{ fontSize: '18px' }}>delete</span>
															</button>
														</div>
													</td>
												</tr>
											);
										})
									)}
								</tbody>
							</table>

							{/* Followers Pagination Footer */}
							<div className="border-t border-slate-100 px-4 py-3 sm:px-5 sm:py-3.5 bg-slate-50/50 rounded-b-2xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 select-none">
								<div className="flex items-center gap-2 text-slate-500 font-medium text-center sm:text-left">
									<span>
										Showing{' '}
										<span className="font-bold text-slate-900">
											{followerTotalItems === 0 ? 0 : followerStartIndex + 1}
										</span>{' '}
										to <span className="font-bold text-slate-900">{followerEndIndex}</span> of{' '}
										<span className="font-bold text-slate-900">{followerTotalItems}</span> followers
									</span>
									{followerTotalItems !== followers.length && (
										<span className="text-[11px] font-semibold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full ring-1 ring-slate-200/70">
											{followers.length} total
										</span>
									)}
								</div>

								<div className="flex items-center gap-1">
									<button
										type="button"
										onClick={() => setFollowerCurrentPage(1)}
										disabled={followerCurrentPage === 1}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="First page"
										aria-label="First page"
									>
										<span className="material-symbols-outlined text-[18px]">first_page</span>
									</button>
									<button
										type="button"
										onClick={() => setFollowerCurrentPage((p) => Math.max(1, p - 1))}
										disabled={followerCurrentPage === 1}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="Previous page"
										aria-label="Previous page"
									>
										<span className="material-symbols-outlined text-[18px]">chevron_left</span>
									</button>

									<div className="flex items-center gap-1 mx-0.5">
										{followerPageNumbers.map((page, pIdx) => {
											if (page === '...') {
												return (
													<span
														key={`f-ellipsis-${pIdx}`}
														className="h-8 w-6 flex items-center justify-center text-slate-400 font-bold text-[12px]"
													>
														…
													</span>
												);
											}
											const isCurrent = page === followerCurrentPage;
											return (
												<button
													key={page}
													type="button"
													onClick={() => setFollowerCurrentPage(page)}
													aria-label={`Page ${page}`}
													aria-current={isCurrent ? 'page' : undefined}
													className={`h-8 min-w-[32px] px-2 flex items-center justify-center rounded-xl text-[12px] font-bold transition-all active:scale-95 cursor-pointer ${
														isCurrent
															? 'bg-primary text-white shadow-xs'
															: 'text-slate-700 hover:text-slate-900 hover:bg-white'
													}`}
												>
													{page}
												</button>
											);
										})}
									</div>

									<button
										type="button"
										onClick={() => setFollowerCurrentPage((p) => Math.min(followerTotalPages, p + 1))}
										disabled={followerCurrentPage === followerTotalPages || followerTotalItems === 0}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="Next page"
										aria-label="Next page"
									>
										<span className="material-symbols-outlined text-[18px]">chevron_right</span>
									</button>
									<button
										type="button"
										onClick={() => setFollowerCurrentPage(followerTotalPages)}
										disabled={followerCurrentPage === followerTotalPages || followerTotalItems === 0}
										className="h-8 w-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200/80 disabled:opacity-30 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer"
										title="Last page"
										aria-label="Last page"
									>
										<span className="material-symbols-outlined text-[18px]">last_page</span>
									</button>
								</div>
							</div>
						</div>
					</div>
				</>
			)}

			{/* SFTP Auto-Sync & DayBook Sync Tab */}
			{activeTab === 'sftp' && (
				<div className="space-y-6">
					{/* Top Summary / Status Cards */}
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
						<div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Auto-Sync Status</span>
								<span className={`material-symbols-outlined text-[22px] ${sftpConfig.enabled ? 'text-emerald-500' : 'text-slate-400'}`}>
									{sftpConfig.enabled ? 'check_circle' : 'do_not_disturb_on'}
								</span>
							</div>
							<div className="mt-2 flex items-center gap-2">
								<span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-extrabold ${
									sftpConfig.enabled ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-600'
								}`}>
									<span className={`w-2 h-2 rounded-full ${sftpConfig.enabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
									{sftpConfig.enabled ? 'SCHEDULED ACTIVE' : 'DISABLED'}
								</span>
							</div>
							<div className="text-[11px] text-slate-400 mt-2 font-medium">
								{sftpConfig.enabled ? `Triggered daily at ${sftpConfig.daily_sync_time || '09:00'}` : 'Toggle on to activate daily sync'}
							</div>
						</div>

						<div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Last Synchronized</span>
								<span className="material-symbols-outlined text-primary text-[22px]">history</span>
							</div>
							<div className="mt-2 text-[18px] font-extrabold text-slate-900 tracking-tight">
								{sftpConfig.last_sync_time || 'Never run'}
							</div>
							<div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1 font-medium">
								Status:
								<span className={`font-bold ${sftpConfig.last_sync_status === 'SUCCESS' ? 'text-emerald-600' : sftpConfig.last_sync_status === 'FAILED' ? 'text-rose-600' : 'text-slate-500'}`}>
									{sftpConfig.last_sync_status || 'IDLE'}
								</span>
							</div>
						</div>

						<div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Remote Target</span>
								<span className="material-symbols-outlined text-blue-500 text-[22px]">dns</span>
							</div>
							<div className="mt-2 text-[15px] font-extrabold text-slate-900 truncate tracking-tight">
								{sftpConfig.host ? `${sftpConfig.username || 'user'}@${sftpConfig.host}` : 'Not configured'}
							</div>
							<div className="text-[11px] text-slate-400 mt-1 font-medium truncate">
								Directory: <code className="text-slate-700 bg-slate-100 px-1 py-0.5 rounded font-mono">{sftpConfig.remote_dir || '/'}</code>
							</div>
						</div>
					</div>

					{/* SFTP Settings & Credentials Card */}
					<div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
						<div className="px-6 py-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-gradient-to-r from-slate-50/70 via-white to-white">
							<div className="flex items-center gap-3">
								<div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center ring-1 ring-primary/20 shrink-0">
									<span className="material-symbols-outlined text-[22px]">cloud_sync</span>
								</div>
								<div>
									<h3 className="font-extrabold text-[17px] text-slate-900 tracking-tight">
										SFTP Server &amp; Automation Configuration
									</h3>
									<p className="text-[12px] text-slate-500 font-medium">
										Automatically download latest DayBook Excel files and update Joint Loan received dates (`recd_date`).
									</p>
								</div>
							</div>

							{/* Enable/Disable Toggle */}
							<label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
								<input
									type="checkbox"
									checked={sftpConfig.enabled}
									onChange={(e) => setSftpConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
									className="sr-only peer"
								/>
								<div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container" />
								<span className="ml-3 text-[12.5px] font-bold text-slate-800">
									{sftpConfig.enabled ? 'Daily Sync Enabled' : 'Daily Sync Disabled'}
								</span>
							</label>
						</div>

						<form onSubmit={handleSaveSftp} className="p-6 space-y-6">
							<div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
								{/* Host */}
								<div className="sm:col-span-2">
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										SFTP Host / IP Address <span className="text-rose-500">*</span>
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											dns
										</span>
										<input
											type="text"
											value={sftpConfig.host || ''}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, host: e.target.value }))}
											placeholder="e.g. sftp.company.com or 192.168.1.100"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>

								{/* Port */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Port
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											tag
										</span>
										<input
											type="number"
											value={sftpConfig.port || 22}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, port: parseInt(e.target.value) || 22 }))}
											placeholder="22"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>

								{/* Username */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Username <span className="text-rose-500">*</span>
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											person
										</span>
										<input
											type="text"
											value={sftpConfig.username || ''}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, username: e.target.value }))}
											placeholder="sftp_user"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>

								{/* Password */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Password
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											key
										</span>
										<input
											type="password"
											value={sftpConfig.password || ''}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, password: e.target.value }))}
											placeholder="••••••••"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>

								{/* Daily Sync Time */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Daily Trigger Time (24h)
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											schedule
										</span>
										<input
											type="time"
											value={sftpConfig.daily_sync_time || '09:00'}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, daily_sync_time: e.target.value }))}
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>

								{/* Remote Directory */}
								<div className="sm:col-span-2">
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Remote Directory on SFTP Server
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											folder_open
										</span>
										<input
											type="text"
											value={sftpConfig.remote_dir || '/'}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, remote_dir: e.target.value }))}
											placeholder="/"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>

								{/* SSH Key Path (Optional) */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										SSH Key Path <span className="text-slate-400 font-normal">(Optional)</span>
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											vpn_key
										</span>
										<input
											type="text"
											value={sftpConfig.key_path || ''}
											onChange={(e) => setSftpConfig((prev) => ({ ...prev, key_path: e.target.value }))}
											placeholder="C:\keys\id_rsa"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold"
										/>
									</div>
								</div>
							</div>

							{/* Action Buttons */}
							<div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
								<button
									type="button"
									onClick={handleTestSftp}
									disabled={isTestingSftp || !sftpConfig.host}
									className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[13px] font-bold transition-all disabled:opacity-40"
								>
									{isTestingSftp ? (
										<span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
									) : (
										<span className="material-symbols-outlined text-[18px]">network_check</span>
									)}
									<span>Test Connection</span>
								</button>

								<div className="flex items-center gap-2.5">
									<button
										type="button"
										onClick={handleSyncNow}
										disabled={isSyncingSftp || !sftpConfig.host}
										className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 text-[13px] font-bold transition-all disabled:opacity-40"
									>
										{isSyncingSftp ? (
											<span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
										) : (
											<span className="material-symbols-outlined text-[18px]">sync</span>
										)}
										<span>Sync Now</span>
									</button>

									<button
										type="submit"
										disabled={isSavingSftp}
										className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-[13px] font-bold shadow-xs active:scale-98 transition-all disabled:opacity-50"
									>
										{isSavingSftp ? (
											<span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
										) : (
											<span className="material-symbols-outlined text-[18px]">save</span>
										)}
										<span>Save Settings</span>
									</button>
								</div>
							</div>
						</form>
					</div>

					{/* Live Feedback / Test / Sync Result Cards */}
					{testResult && (
						<div className={`p-4 rounded-2xl border text-[13px] ${
							testResult.success
								? 'bg-emerald-50 border-emerald-200 text-emerald-800'
								: 'bg-rose-50 border-rose-200 text-rose-800'
						}`}>
							<div className="flex items-start gap-2.5">
								<span className="material-symbols-outlined text-[20px] shrink-0 mt-0.5">
									{testResult.success ? 'check_circle' : 'error'}
								</span>
								<div className="space-y-1">
									<div className="font-extrabold">{testResult.success ? 'SFTP Connection Verified' : 'SFTP Connection Failed'}</div>
									<div className="text-[12px] opacity-90">{testResult.message || testResult.error}</div>
								</div>
							</div>
						</div>
					)}

					{syncResult && (
						<div className={`p-5 rounded-2xl border text-[13px] ${
							syncResult.success
								? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
								: 'bg-rose-50 border-rose-200 text-rose-800'
						}`}>
							<div className="flex items-start gap-3">
								<span className="material-symbols-outlined text-[24px] shrink-0 text-emerald-600">
									sync_saved_locally
								</span>
								<div className="space-y-2 flex-1">
									<div className="font-extrabold text-[15px]">Sync Summary</div>
									<p className="text-[12.5px] font-medium opacity-90">{syncResult.message || syncResult.error}</p>
									
									{syncResult.updated_details && syncResult.updated_details.length > 0 && (
										<div className="mt-2 space-y-1 bg-white/80 p-3 rounded-xl border border-emerald-200/60 max-h-48 overflow-y-auto">
											<div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Updated Installments:</div>
											{syncResult.updated_details.map((detail, idx) => (
												<div key={idx} className="text-[11.5px] text-slate-800 flex items-center gap-1.5">
													<span className="material-symbols-outlined text-emerald-600 text-[14px]">done</span>
													<span>{detail}</span>
												</div>
											))}
										</div>
									)}
								</div>
							</div>
						</div>
					)}
				</div>
			)}

			{activeTab === 'tally' && (
				<div className="space-y-6 animate-in fade-in duration-200">
					{/* Stat Highlights Row for Tally */}
					<div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Cloud Bridge Status</span>
								<span className="material-symbols-outlined text-primary text-[20px]">cloud_done</span>
							</div>
							<div className="mt-2 flex items-center gap-2">
								<span className={`inline-block w-2.5 h-2.5 rounded-full ${
									tallyConfig.last_sync_status === 'SUCCESS'
										? 'bg-emerald-500 ring-4 ring-emerald-100'
										: tallyConfig.last_sync_status === 'FAILED'
										? 'bg-rose-500 ring-4 ring-rose-100'
										: 'bg-amber-400 ring-4 ring-amber-100'
								}`} />
								<span className="text-[20px] font-extrabold text-slate-900 tracking-tight">
									{tallyConfig.enabled ? (tallyConfig.last_sync_status || 'IDLE') : 'DISABLED'}
								</span>
							</div>
							<div className="text-[11px] text-slate-400 mt-1">Render REST API Ingestion</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Reconciled Installments</span>
								<span className="material-symbols-outlined text-purple-600 text-[20px]">payments</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{tallyConfig.total_synced_count || 0}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">Updated in Joint Loans</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Last Sync Time</span>
								<span className="material-symbols-outlined text-teal-600 text-[20px]">update</span>
							</div>
							<div className="mt-2 text-[14px] font-extrabold text-slate-900 tracking-tight truncate">
								{tallyConfig.last_sync_time || 'Never'}
							</div>
							<div className="text-[11px] text-slate-400 mt-1 truncate">
								{tallyConfig.last_sync_message || 'No sync performed yet'}
							</div>
						</div>

						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Target Host</span>
								<span className="material-symbols-outlined text-sky-600 text-[20px]">language</span>
							</div>
							<div className="mt-2 text-[13px] font-extrabold text-slate-900 tracking-tight truncate">
								{tallyConfig.render_api_url ? tallyConfig.render_api_url.replace(/^https?:\/\//, '') : 'Not configured'}
							</div>
							<div className="text-[11px] text-slate-400 mt-1 font-medium">
								Hosted on Render.com
							</div>
						</div>
					</div>

					{/* Tally Cloud Bridge Settings Card */}
					<div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
						<div className="px-6 py-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-gradient-to-r from-slate-50/70 via-white to-white">
							<div className="flex items-center gap-3">
								<div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center ring-1 ring-primary/20 shrink-0">
									<span className="material-symbols-outlined text-[22px]">account_balance</span>
								</div>
								<div>
									<h3 className="font-extrabold text-[17px] text-slate-900 tracking-tight">
										Tally ERP Payout Date Sync &amp; Bridge Configuration
									</h3>
									<p className="text-[12px] text-slate-500 font-medium">
										Tally ERP team posts payout dates directly without an API key. Data is stored in Neon DB and synced to loans based on Loan ID.
									</p>
								</div>
							</div>

							{/* Enable/Disable Toggle */}
							<label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
								<input
									type="checkbox"
									checked={tallyConfig.enabled}
									onChange={(e) => setTallyConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
									className="sr-only peer"
								/>
								<div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container" />
								<span className="ml-3 text-[12.5px] font-bold text-slate-800">
									{tallyConfig.enabled ? 'Bridge Active' : 'Bridge Disabled'}
								</span>
							</label>
						</div>

						<form onSubmit={handleSaveTally} className="p-6 space-y-6">
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
								{/* Render API URL */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Render Bridge Service URL <span className="text-slate-400 font-normal">(Optional if hosted on Render)</span>
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											link
										</span>
										<input
											type="url"
											value={tallyConfig.render_api_url || ''}
											onChange={(e) => setTallyConfig((prev) => ({ ...prev, render_api_url: e.target.value }))}
											placeholder="https://tally-loandesk-bridge.onrender.com"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold font-mono"
										/>
									</div>
									<p className="text-[11px] text-slate-400 mt-1">
										Base URL where your Tally microservice is deployed on Render.
									</p>
								</div>

								{/* Shared API Key */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Secret API Key (X-API-Key) <span className="text-rose-500">*</span>
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
											key
										</span>
										<input
											type="text"
											value={tallyConfig.api_key || ''}
											onChange={(e) => setTallyConfig((prev) => ({ ...prev, api_key: e.target.value }))}
											placeholder={tallyConfig.api_key_masked || 'tally_live_sec_8f92e4a19b0d4c728391'}
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none transition-all text-slate-900 font-semibold font-mono"
										/>
									</div>
									<p className="text-[11px] text-slate-400 mt-1">
										Share this secret token with the Tally team to include in HTTP headers.
									</p>
								</div>
							</div>

							{/* Action Buttons */}
							<div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
								<button
									type="button"
									onClick={handleTestTally}
									disabled={isTestingTally || !tallyConfig.render_api_url}
									className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[13px] font-bold transition-all disabled:opacity-40"
								>
									{isTestingTally ? (
										<span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
									) : (
										<span className="material-symbols-outlined text-[18px]">network_check</span>
									)}
									<span>Test Cloud Connection</span>
								</button>

								<div className="flex items-center gap-2.5">
									<button
										type="button"
										onClick={handleSyncTallyNow}
										disabled={isSyncingTally}
										className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white shadow-xs text-[13px] font-bold transition-all disabled:opacity-40 cursor-pointer active:scale-98"
									>
										{isSyncingTally ? (
											<span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
										) : (
											<span className="material-symbols-outlined text-[18px]">sync</span>
										)}
										<span>Tally Sync (Reconcile Payouts by Loan ID)</span>
									</button>

									<button
										type="submit"
										disabled={isSavingTally}
										className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-[13px] font-bold shadow-xs active:scale-98 transition-all disabled:opacity-50"
									>
										{isSavingTally ? (
											<span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
										) : (
											<span className="material-symbols-outlined text-[18px]">save</span>
										)}
										<span>Save Settings</span>
									</button>
								</div>
							</div>
						</form>
					</div>

					{/* Live Feedback / Test / Sync Result Cards */}
					{tallyTestResult && (
						<div className={`p-4 rounded-2xl border text-[13px] ${
							tallyTestResult.success
								? 'bg-emerald-50 border-emerald-200 text-emerald-800'
								: 'bg-rose-50 border-rose-200 text-rose-800'
						}`}>
							<div className="flex items-start gap-2.5">
								<span className="material-symbols-outlined text-[20px] shrink-0 mt-0.5">
									{tallyTestResult.success ? 'check_circle' : 'error'}
								</span>
								<div className="space-y-1">
									<div className="font-extrabold">{tallyTestResult.success ? 'Render Bridge Connected' : 'Connection Failed'}</div>
									<div className="text-[12px] opacity-90">{tallyTestResult.message}</div>
								</div>
							</div>
						</div>
					)}

					{tallySyncResult && (
						<div className={`p-5 rounded-2xl border text-[13px] ${
							tallySyncResult.success
								? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
								: 'bg-rose-50 border-rose-200 text-rose-800'
						}`}>
							<div className="flex items-start gap-3">
								<span className="material-symbols-outlined text-[24px] shrink-0 text-emerald-600">
									sync_saved_locally
								</span>
								<div className="space-y-2 flex-1">
									<div className="font-extrabold text-[15px]">Tally Payout Sync Summary</div>
									<p className="text-[12.5px] font-medium opacity-90">{tallySyncResult.message}</p>
									
									{tallySyncResult.synced_items && tallySyncResult.synced_items.length > 0 && (
										<div className="mt-2 space-y-1 bg-white/80 p-3 rounded-xl border border-emerald-200/60 max-h-48 overflow-y-auto">
											<div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Updated Loan Payout Dates:</div>
											{tallySyncResult.synced_items.map((item, idx) => (
												<div key={idx} className="text-[11.5px] text-slate-800 flex items-center justify-between gap-2 py-0.5 border-b border-slate-100 last:border-0">
													<span className="font-semibold">{item.client_name} (Loan #{item.loan_id})</span>
													<span className="text-slate-500 font-mono text-[11px]">EMI {item.installment_no} • Payout: <b className="text-emerald-700">{item.payout_date}</b></span>
												</div>
											))}
										</div>
									)}

									{tallySyncResult.unmatched_items && tallySyncResult.unmatched_items.length > 0 && (
										<div className="mt-2 space-y-1 bg-amber-50/80 p-3 rounded-xl border border-amber-200 max-h-40 overflow-y-auto">
											<div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">Unmatched Records:</div>
											{tallySyncResult.unmatched_items.map((u, idx) => (
												<div key={idx} className="text-[11px] text-amber-900">
													Loan ID: <b>{u.loan_id}</b> — {u.reason}
												</div>
											))}
										</div>
									)}
								</div>
							</div>
						</div>
					)}

					{/* Neon DB Collected Payout Records Table */}
					<div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
						<div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
							<div className="flex items-center gap-2.5">
								<span className="material-symbols-outlined text-primary text-[20px]">database</span>
								<h4 className="font-extrabold text-[14.5px] text-slate-900">
									Collected Payout Records in Neon DB
								</h4>
								<span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 font-bold">
									{tallyPayouts.length} records
								</span>
							</div>
							<button
								type="button"
								onClick={loadTallyPayouts}
								disabled={isLoadingPayouts}
								className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/50 transition-all cursor-pointer"
							>
								<span className={`material-symbols-outlined text-[16px] ${isLoadingPayouts ? 'animate-spin' : ''}`}>
									refresh
								</span>
								<span>Refresh</span>
							</button>
						</div>

						<div className="overflow-x-auto">
							<table className="w-full text-left text-[12px] border-collapse">
								<thead>
									<tr className="bg-slate-50/50 text-slate-500 font-bold text-[11px] uppercase tracking-wider border-b border-slate-100">
										<th className="px-5 py-3">Loan ID</th>
										<th className="px-4 py-3">EMI #</th>
										<th className="px-4 py-3">Payout Date</th>
										<th className="px-4 py-3">Amount</th>
										<th className="px-4 py-3">Voucher</th>
										<th className="px-4 py-3">Status</th>
										<th className="px-5 py-3 text-right">Collected At</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-slate-100 font-medium">
									{isLoadingPayouts ? (
										<TableLoader colSpan={7} text="Loading Tally payout records..." size="md" />
									) : tallyPayouts.length === 0 ? (
										<tr>
											<td colSpan={7} className="px-5 py-8 text-center text-slate-400">
												No payout records in Neon DB yet. Send payout dates to your API endpoint below to test.
											</td>
										</tr>
									) : (
										tallyPayouts.slice(0, 50).map((p) => (
											<tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
												<td className="px-5 py-2.5 font-bold text-slate-900 font-mono">
													#{p.loan_id}
												</td>
												<td className="px-4 py-2.5 text-slate-600">
													{p.installment_no ? `EMI ${p.installment_no}` : 'Auto'}
												</td>
												<td className="px-4 py-2.5 font-bold text-primary font-mono">
													{p.payout_date}
												</td>
												<td className="px-4 py-2.5 text-slate-700 font-mono">
													{p.amount ? `₹${Number(p.amount).toLocaleString('en-IN')}` : '—'}
												</td>
												<td className="px-4 py-2.5 text-slate-500 font-mono text-[11px]">
													{p.voucher_no || '—'}
												</td>
												<td className="px-4 py-2.5">
													<span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${
														p.status === 'synced'
															? 'bg-emerald-100 text-emerald-800'
															: 'bg-amber-100 text-amber-800'
													}`}>
														{p.status === 'synced' ? 'Synced to Loan' : 'Pending Sync'}
													</span>
												</td>
												<td className="px-5 py-2.5 text-right text-slate-400 text-[11px]">
													{p.created_at || '—'}
												</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
					</div>

					{/* Tally Team Quick Integration Guide Card */}
					<div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-3xl p-6 text-white shadow-md">
						<div className="flex items-start justify-between gap-4">
							<div className="space-y-1">
								<div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-bold">
									<span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
									API Key Secured Endpoint
								</div>
								<h4 className="text-[16px] font-bold text-white pt-1">
									Share these Integration Details with the Tally ERP Team
								</h4>
								<p className="text-[12px] text-slate-300">
									The Tally team can post payout dates with the secret API Key. Data is stored in Neon DB and synced by Loan ID.
								</p>
							</div>
						</div>

						<div className="mt-4 p-4 rounded-2xl bg-black/40 border border-white/10 font-mono text-[12px] space-y-2">
							<div className="text-slate-400 font-sans text-[11px] font-semibold uppercase tracking-wider">Target Endpoint:</div>
							<div className="text-emerald-400 select-all font-bold">
								POST {tallyConfig.render_api_url ? `${tallyConfig.render_api_url}/api/v1/tally/payouts` : 'https://your-service.onrender.com/api/v1/tally/payouts'}
							</div>
							<div className="text-slate-400 font-sans text-[11px] font-semibold uppercase tracking-wider pt-2">Required Headers:</div>
							<div className="text-slate-300 text-[11.5px] leading-relaxed">
								Content-Type: application/json<br />
								X-API-Key: <span className="text-amber-300 font-bold select-all">{tallyConfig.api_key || tallyConfig.api_key_masked || 'tally_live_sec_8f92e4a19b0d4c728391'}</span>
							</div>
							<div className="text-slate-400 font-sans text-[11px] font-semibold uppercase tracking-wider pt-2">Sample Payload:</div>
							<pre className="text-amber-300 text-[11px] bg-black/60 p-2 rounded-lg overflow-x-auto">
{JSON.stringify({
  payouts: [
    {
      loan_id: 1042,
      payout_date: "27-10-2026",
      installment_no: 1,
      amount: 25000,
      voucher_no: "PAY-001"
    }
  ]
}, null, 2)}
							</pre>
						</div>

						<div className="mt-4 flex flex-wrap items-center gap-3 text-[12px]">
							<span className="text-slate-400">Documentation:</span>
							<code className="px-2 py-1 rounded-lg bg-white/10 font-mono text-[11px] text-amber-300">
								tally_bridge_api/TALLY_API_DOCUMENTATION.md
							</code>
						</div>
					</div>
				</div>
			)}

			{/* ========================================================= */}
			{/* Tab 4: Uncreated Joint Loans Audit (Green Rows from Excel) */}
			{/* ========================================================= */}
			{activeTab === 'uncreated-loans' && (
				<div className="space-y-6 animate-in fade-in duration-200">
					{/* KPI Summary Row */}
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
						{/* Total Found */}
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Excel Facilities Found</span>
								<span className="material-symbols-outlined text-blue-600 text-[20px]">
									folder_open
								</span>
							</div>
							<div className="mt-2 text-[26px] font-extrabold text-slate-900 tracking-tight">
								{isLoadingAudit && !auditData ? (
									<span className="inline-block w-8 h-6 bg-slate-100 rounded animate-pulse" />
								) : (
									auditData?.summary?.total_found ?? 0
								)}
							</div>
							<div className="text-[11px] text-slate-400 mt-0.5">
								{auditData?.folders ? `Across ${auditData.folders.length} Month Folders` : 'JAN - DEC - 2026'}
							</div>
						</div>

						{/* Not Created */}
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-rose-200/90 shadow-xs bg-gradient-to-br from-rose-50/20 via-white to-white">
							<div className="flex items-center justify-between text-rose-700 text-[12px] font-bold">
								<span>Not Created in System</span>
								<span className="material-symbols-outlined text-rose-600 text-[20px]">
									pending_actions
								</span>
							</div>
							<div className="mt-2 flex items-baseline gap-2">
								<span className="text-[26px] font-extrabold text-rose-700 tracking-tight">
									{isLoadingAudit && !auditData ? (
										<span className="inline-block w-8 h-6 bg-rose-100 rounded animate-pulse" />
									) : (
										auditData?.summary?.not_created_count ?? 0
									)}
								</span>
								{auditData?.summary?.not_created_amount > 0 && (
									<span className="text-[12px] font-extrabold text-slate-600">
										{formatCurrency(auditData.summary.not_created_amount)}
									</span>
								)}
							</div>
							<div className="text-[11px] text-rose-600/80 font-medium mt-0.5 flex items-center gap-1">
								<span className="w-1.5 h-1.5 rounded-full bg-rose-500 inline-block" />
								<span>Identified in Excel green rows</span>
							</div>
						</div>

						{/* Already Created */}
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-emerald-200/90 shadow-xs bg-gradient-to-br from-emerald-50/20 via-white to-white">
							<div className="flex items-center justify-between text-emerald-700 text-[12px] font-bold">
								<span>Already in System</span>
								<span className="material-symbols-outlined text-emerald-600 text-[20px]">
									check_circle
								</span>
							</div>
							<div className="mt-2 flex items-baseline gap-2">
								<span className="text-[26px] font-extrabold text-emerald-700 tracking-tight">
									{isLoadingAudit && !auditData ? (
										<span className="inline-block w-8 h-6 bg-emerald-100 rounded animate-pulse" />
									) : (
										auditData?.summary?.created_count ?? 0
									)}
								</span>
								{auditData?.summary?.created_amount > 0 && (
									<span className="text-[12px] font-extrabold text-slate-600">
										{formatCurrency(auditData.summary.created_amount)}
									</span>
								)}
							</div>
							<div className="text-[11px] text-emerald-600/80 font-medium mt-0.5 flex items-center gap-1">
								<span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
								<span>Matched with active facilities</span>
							</div>
						</div>

						{/* Scan Timestamp & Location */}
						<div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
							<div className="flex items-center justify-between text-slate-500 text-[12px] font-semibold">
								<span>Scan Details</span>
								<span className="material-symbols-outlined text-purple-600 text-[20px]">
									history
								</span>
							</div>
							<div className="mt-2 text-[14px] font-bold text-slate-800 truncate">
								{auditData?.scan_timestamp || (isLoadingAudit ? 'Scanning...' : 'Not scanned')}
							</div>
							<div
								className="text-[11px] text-slate-500 mt-1 truncate font-mono"
								title={auditData?.base_dir || "X:\\ASHWITHA EVANGELIN\\...\\JAN - DEC - 2026"}
							>
								{auditData?.base_dir ? (
									<span className="flex items-center gap-1">
										<span className={`w-1.5 h-1.5 rounded-full shrink-0 ${auditData.is_custom_dir ? 'bg-amber-500' : 'bg-emerald-500'}`} />
										<span className="truncate">{auditData.base_dir}</span>
									</span>
								) : (
									'Folder: 2026 Payment Lists'
								)}
							</div>
						</div>
					</div>

					{/* Editable Location / Source Directory Bar */}
					<form
						onSubmit={handleSaveLocationAndScan}
						className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3.5"
					>
						<div className="flex items-center gap-3 shrink-0">
							<div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
								<span className="material-symbols-outlined text-[22px]">drive_file_move</span>
							</div>
							<div>
								<div className="flex items-center gap-2">
									<h4 className="text-[13px] font-extrabold text-slate-900 tracking-tight">
										Excel Source Folder Location
									</h4>
									{auditData?.is_custom_dir ? (
										<span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 ring-1 ring-amber-300">
											Custom Path
										</span>
									) : (
										<span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-600">
											Default Path
										</span>
									)}
								</div>
								<p className="text-[11px] text-slate-400 mt-0.5">
									Directory scanned for month folders containing payment list Excel workbooks
								</p>
							</div>
						</div>

						{/* Editable Input & Action Buttons */}
						<div className="flex-1 max-w-2xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
							<div className="relative flex-1">
								<span className="material-symbols-outlined text-[17px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
									folder_open
								</span>
								<input
									type="text"
									value={locationInput}
									onChange={(e) => setLocationInput(e.target.value)}
									placeholder="X:\ASHWITHA EVANGELIN\...\JAN - DEC - 2026"
									className="w-full h-10 pl-9 pr-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-primary focus:outline-none transition-all shadow-2xs font-semibold"
								/>
							</div>

							<div className="flex items-center gap-1.5 shrink-0">
								<button
									type="submit"
									disabled={isAuditRescanning || isLoadingAudit || !locationInput.trim()}
									title="Save path and re-scan files"
									className="h-10 px-4 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 active:scale-98"
								>
									{isAuditRescanning ? (
										<span className="material-symbols-outlined text-[16px] animate-spin">
											progress_activity
										</span>
									) : (
										<span className="material-symbols-outlined text-[16px]">sync</span>
									)}
									<span>Update &amp; Scan</span>
								</button>

								{(auditData?.is_custom_dir || (auditData?.default_dir && locationInput.trim() !== auditData.default_dir)) && (
									<button
										type="button"
										onClick={handleResetLocationToDefault}
										disabled={isAuditRescanning || isLoadingAudit}
										title="Reset folder path to default system path"
										className="h-10 px-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
									>
										Reset
									</button>
								)}
							</div>
						</div>
					</form>

					{/* Main Card: Filters Toolbar & Table */}
					<div className="bg-white rounded-3xl p-5 sm:p-6 shadow-sm ring-1 ring-slate-200/80 flex flex-col gap-5">
						{/* Filter Toolbar */}
						<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
							{/* Filter Dropdowns on Left */}
							<div className="flex items-center flex-wrap gap-2.5">
								{/* Status Pills */}
								<div className="inline-flex p-0.5 bg-slate-100 rounded-xl text-xs font-semibold">
									<button
										type="button"
										onClick={() => setAuditStatusFilter('NOT_CREATED')}
										className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
											auditStatusFilter === 'NOT_CREATED'
												? 'bg-rose-600 text-white shadow-xs font-bold'
												: 'text-slate-600 hover:text-slate-900'
										}`}
									>
										<span>Not Created</span>
										{auditData?.summary?.not_created_count !== undefined && (
											<span
												className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
													auditStatusFilter === 'NOT_CREATED'
														? 'bg-white/20 text-white'
														: 'bg-rose-100 text-rose-700'
												}`}
											>
												{auditData.summary.not_created_count}
											</span>
										)}
									</button>

									<button
										type="button"
										onClick={() => setAuditStatusFilter('CREATED')}
										className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
											auditStatusFilter === 'CREATED'
												? 'bg-emerald-600 text-white shadow-xs font-bold'
												: 'text-slate-600 hover:text-slate-900'
										}`}
									>
										<span>Already Created</span>
										{auditData?.summary?.created_count !== undefined && (
											<span
												className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
													auditStatusFilter === 'CREATED'
														? 'bg-white/20 text-white'
														: 'bg-emerald-100 text-emerald-700'
												}`}
											>
												{auditData.summary.created_count}
											</span>
										)}
									</button>

									<button
										type="button"
										onClick={() => setAuditStatusFilter('ALL')}
										className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
											auditStatusFilter === 'ALL'
												? 'bg-slate-800 text-white shadow-xs font-bold'
												: 'text-slate-600 hover:text-slate-900'
										}`}
									>
										<span>All Found</span>
										{auditData?.summary?.total_found !== undefined && (
											<span
												className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
													auditStatusFilter === 'ALL'
														? 'bg-white/20 text-white'
														: 'bg-slate-200 text-slate-700'
												}`}
											>
												{auditData.summary.total_found}
											</span>
										)}
									</button>
								</div>

								{/* Folder / Month Filter */}
								<div className="relative">
									<select
										value={auditFolderFilter}
										onChange={(e) => setAuditFolderFilter(e.target.value)}
										className="h-9 pl-3 pr-8 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100/80 focus:bg-white focus:border-primary focus:outline-none transition-all cursor-pointer appearance-none"
									>
										<option value="ALL">All Folders / Months</option>
										{(auditData?.folders || []).map((folder) => (
											<option key={folder} value={folder}>
												{folder}
											</option>
										))}
									</select>
									<span className="material-symbols-outlined text-[16px] text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
										expand_more
									</span>
								</div>

								{/* Primary Account Filter */}
								<div className="relative">
									<select
										value={auditAccountFilter}
										onChange={(e) => setAuditAccountFilter(e.target.value)}
										className="h-9 pl-3 pr-8 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100/80 focus:border-primary focus:outline-none transition-all cursor-pointer appearance-none"
									>
										<option value="ALL">All Primary Accounts</option>
										{(auditData?.primary_accounts || []).map((acc) => (
											<option key={acc} value={acc}>
												{acc} (Primary)
											</option>
										))}
									</select>
									<span className="material-symbols-outlined text-[16px] text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
										expand_more
									</span>
								</div>

								{/* Reset Filters button if any filter is active */}
								{(auditFolderFilter !== 'ALL' ||
									auditAccountFilter !== 'ALL' ||
									auditStatusFilter !== 'NOT_CREATED' ||
									auditSearchQuery) && (
									<button
										type="button"
										onClick={() => {
											setAuditFolderFilter('ALL');
											setAuditAccountFilter('ALL');
											setAuditStatusFilter('NOT_CREATED');
											setAuditSearchQuery('');
										}}
										className="text-[11.5px] text-slate-500 hover:text-primary font-bold flex items-center gap-1 cursor-pointer transition-colors"
									>
										<span className="material-symbols-outlined text-[15px]">restart_alt</span>
										<span>Reset</span>
									</button>
								)}
							</div>

							{/* Search & Export on Right */}
							<div className="flex items-center gap-2 w-full lg:w-auto">
								<div className="relative flex-1 sm:w-64">
									<span className="material-symbols-outlined text-[18px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2">
										search
									</span>
									<input
										type="text"
										value={auditSearchQuery}
										onChange={(e) => setAuditSearchQuery(e.target.value)}
										placeholder="Search borrower, loan ID..."
										className="w-full h-9 pl-9 pr-8 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-primary focus:outline-none transition-all"
									/>
									{auditSearchQuery && (
										<button
											type="button"
											onClick={() => setAuditSearchQuery('')}
											className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
										>
											<span className="material-symbols-outlined text-[15px]">close</span>
										</button>
									)}
								</div>

								<button
									type="button"
									onClick={exportAuditToCSV}
									disabled={!filteredAuditLoans.length}
									title="Export current list to CSV"
									className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all shadow-2xs disabled:opacity-50 cursor-pointer shrink-0"
								>
									<span className="material-symbols-outlined text-[17px] text-slate-500">
										download
									</span>
									<span className="hidden sm:inline">Export</span>
								</button>
							</div>
						</div>

						{/* Audit Loading State */}
						{isLoadingAudit && !auditData && (
							<div className="py-16 text-center">
								<div className="inline-block p-4 rounded-3xl bg-primary/10 text-primary mb-3">
									<span className="material-symbols-outlined text-[36px] animate-spin">
										progress_activity
									</span>
								</div>
								<h3 className="text-[16px] font-bold text-slate-800">
									Scanning 2026 Excel Payment Lists...
								</h3>
								<p className="text-[12px] text-slate-400 max-w-md mx-auto mt-1">
									Examining green background rows across month folders in Payment details - 2024 &amp; 2025\JAN - DEC - 2026. This takes about 10-15 seconds.
								</p>
							</div>
						)}

						{/* Error State */}
						{auditError && (
							<div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-3">
								<span className="material-symbols-outlined text-[20px] text-rose-600 mt-0.5">
									error
								</span>
								<div className="flex-1">
									<div className="font-bold text-[13px]">Scan Error Encountered</div>
									<div className="text-[12px] text-rose-600 mt-0.5">{auditError}</div>
									<div className="mt-2.5 flex items-center gap-2">
										<button
											type="button"
											onClick={() => fetchUncreatedAudit(true)}
											className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-2xs transition-all inline-flex items-center gap-1.5 cursor-pointer"
										>
											<span className="material-symbols-outlined text-[14px]">refresh</span>
											<span>Retry Scan</span>
										</button>
										<button
											type="button"
											onClick={handleResetLocationToDefault}
											className="px-3 py-1.5 rounded-lg border border-rose-300 hover:bg-rose-100 text-rose-700 text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer"
										>
											<span className="material-symbols-outlined text-[14px]">settings_backup_restore</span>
											<span>Reset to Default Location</span>
										</button>
									</div>
								</div>
							</div>
						)}

						{/* Table Content */}
						{(!isLoadingAudit || auditData) && !auditError && (
							<>
								{filteredAuditLoans.length === 0 ? (
									<div className="py-16 text-center">
										<div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
											<span className="material-symbols-outlined text-[28px]">search_off</span>
										</div>
										<h4 className="text-[15px] font-bold text-slate-800">
											No Joint Loans Found
										</h4>
										<p className="text-[12px] text-slate-400 mt-1 max-w-sm mx-auto">
											No loans match the current status, folder, account, or search criteria.
										</p>
										<button
											type="button"
											onClick={() => {
												setAuditFolderFilter('ALL');
												setAuditAccountFilter('ALL');
												setAuditStatusFilter('ALL');
												setAuditSearchQuery('');
											}}
											className="mt-3 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all inline-flex items-center gap-1.5"
										>
											<span className="material-symbols-outlined text-[15px]">filter_alt_off</span>
											<span>Clear All Filters</span>
										</button>
									</div>
								) : (
									<div className="overflow-x-auto rounded-2xl border border-slate-200/80">
										<table className="w-full text-left border-collapse min-w-[1050px]">
											<thead>
												<tr className="bg-slate-50/80 border-b border-slate-200/90 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
													<th className="py-3 px-3.5 text-center w-12">#</th>
													<th className="py-3 px-3.5">Loan Date</th>
													<th className="py-3 px-3.5">Loan ID</th>
													<th className="py-3 px-3.5">Client / Borrower</th>
													<th className="py-3 px-3.5">Primary Share</th>
													<th className="py-3 px-3.5">Secondary Share(s)</th>
													<th className="py-3 px-3.5 text-right">Total Principal</th>
													<th className="py-3 px-3.5 text-right">Total Repay</th>
													<th className="py-3 px-3.5 text-center">Terms</th>
													<th className="py-3 px-3.5">Folder / File</th>
													<th className="py-3 px-3.5 text-center">Status</th>
													<th className="py-3 px-3.5 text-center w-28">Action</th>
												</tr>
											</thead>
											<tbody className="divide-y divide-slate-100 text-xs">
												{paginatedAuditLoans.map((loan, idx) => {
													const rowNumber =
														(auditCurrentPage - 1) * auditPageSize + idx + 1;
													const isCopied = copiedKey === (loan.unique_key || loan.id);

													return (
														<tr
															key={loan.unique_key || loan.id || idx}
															className="hover:bg-slate-50/70 transition-colors"
														>
															{/* Index */}
															<td className="py-3 px-3.5 text-center font-bold text-slate-400">
																{rowNumber}
															</td>

															{/* Loan Date */}
															<td className="py-3 px-3.5 font-mono text-slate-700 font-semibold whitespace-nowrap">
																{loan.loan_date || '—'}
															</td>

															{/* Loan ID */}
															<td className="py-3 px-3.5 whitespace-nowrap">
																{loan.loan_id ? (
																	<span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-md ring-1 ring-slate-200 text-[11.5px]">
																		{loan.loan_id}
																	</span>
																) : (
																	<span className="text-slate-300 font-mono">—</span>
																)}
															</td>

															{/* Client Name */}
															<td className="py-3 px-3.5 max-w-[240px]">
																<div className="font-bold text-slate-900 truncate">
																	{loan.client_name}
																</div>
																{loan.raw_client_name &&
																	loan.raw_client_name !== loan.client_name && (
																		<div className="text-[10.5px] text-slate-400 truncate mt-0.5 font-mono">
																			{loan.raw_client_name}
																		</div>
																	)}
															</td>

															{/* Primary Share */}
															<td className="py-3 px-3.5 whitespace-nowrap">
																<div className="flex items-center gap-1.5">
																	<span className="font-extrabold text-slate-900 bg-blue-50 text-blue-700 ring-1 ring-blue-200 px-1.5 py-0.5 rounded text-[10.5px]">
																		{loan.primary_account}
																	</span>
																	<span className="font-bold text-slate-800">
																		{formatCurrency(loan.primary_principal)}
																	</span>
																	{loan.primary_share_pct > 0 && (
																		<span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-1 py-0.2 rounded">
																			{loan.primary_share_pct}%
																		</span>
																	)}
																</div>
															</td>

															{/* Secondary Shares */}
															<td className="py-3 px-3.5">
																<div className="flex flex-wrap items-center gap-1.5">
																	{(loan.secondary_accounts || []).map((sec, sIdx) => (
																		<span
																			key={sIdx}
																			className="inline-flex items-center gap-1 bg-purple-50 text-purple-700 ring-1 ring-purple-200 px-2 py-0.5 rounded-lg text-[11px] font-semibold"
																		>
																			<strong className="font-extrabold">
																				{sec.account}:
																			</strong>
																			<span>{formatCurrency(sec.principal)}</span>
																			{sec.share_pct > 0 && (
																				<span className="text-[10px] text-purple-500 font-bold">
																					({sec.share_pct}%)
																				</span>
																			)}
																		</span>
																	))}
																</div>
															</td>

															{/* Total Principal */}
															<td className="py-3 px-3.5 text-right font-extrabold text-slate-900 font-mono whitespace-nowrap">
																{formatCurrency(loan.total_principal)}
															</td>

															{/* Total Repayment */}
															<td className="py-3 px-3.5 text-right font-bold text-slate-700 font-mono whitespace-nowrap">
																{loan.total_repayment
																	? formatCurrency(loan.total_repayment)
																	: '—'}
															</td>

															{/* Terms */}
															<td className="py-3 px-3.5 text-center whitespace-nowrap">
																{loan.terms ? (
																	<span className="text-[11px] font-bold font-mono px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 ring-1 ring-amber-200">
																		{loan.terms}
																	</span>
																) : (
																	<span className="text-slate-300 font-mono">—</span>
																)}
															</td>

															{/* Folder & File */}
															<td className="py-3 px-3.5 max-w-[200px]">
																<div className="text-[11px] font-bold text-slate-800 truncate">
																	{loan.folder}
																</div>
																<div
																	className="text-[10.5px] text-slate-400 font-mono truncate"
																	title={`${loan.file} (Row ${loan.row})`}
																>
																	{loan.file} : Row {loan.row}
																</div>
															</td>

															{/* Status */}
															<td className="py-3 px-3.5 text-center whitespace-nowrap">
																{loan.is_created ? (
																	<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
																		<span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
																		<span>Created</span>
																		{loan.matched_db_loan?.loan_ref_id && (
																			<span className="font-mono text-[10px]">
																				({loan.matched_db_loan.loan_ref_id})
																			</span>
																		)}
																	</span>
																) : (
																	<span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-rose-50 text-rose-700 ring-1 ring-rose-200">
																		<span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
																		<span>Not Created</span>
																	</span>
																)}
															</td>

															{/* Actions */}
															<td className="py-3 px-3.5 text-center whitespace-nowrap">
																{loan.is_created ? (
																	<button
																		type="button"
																		onClick={() =>
																			onNavigateToJointLoan?.(loan.matched_db_loan)
																		}
																		className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all cursor-pointer shadow-2xs"
																	>
																		<span className="material-symbols-outlined text-[15px]">
																			visibility
																		</span>
																		<span>View</span>
																	</button>
																) : (
																	<div className="inline-flex items-center gap-1">
																		<button
																			type="button"
																			onClick={() => handleCopyLoanDetails(loan)}
																			title="Copy loan information to clipboard"
																			className={`p-1.5 rounded-xl transition-all cursor-pointer ${
																				isCopied
																					? 'bg-emerald-100 text-emerald-700 ring-1 ring-emerald-300'
																					: 'bg-slate-100 hover:bg-slate-200 text-slate-700'
																			}`}
																		>
																			<span className="material-symbols-outlined text-[15px]">
																				{isCopied ? 'check' : 'content_copy'}
																			</span>
																		</button>

																		<button
																			type="button"
																			onClick={() => handleCreateLoanClick(loan)}
																			title="Copy info and switch to Joint Loan page to create"
																			className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold transition-all shadow-2xs cursor-pointer active:scale-95"
																		>
																			<span className="material-symbols-outlined text-[15px]">
																				add
																			</span>
																			<span>Create</span>
																		</button>
																	</div>
																)}
															</td>
														</tr>
													);
												})}
											</tbody>
										</table>
									</div>
								)}

								{/* Pagination */}
								{filteredAuditLoans.length > 0 && (
									<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2">
										<div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
											<span>
												Showing{' '}
												<strong className="text-slate-800 font-bold">
													{(auditCurrentPage - 1) * auditPageSize + 1}
												</strong>{' '}
												to{' '}
												<strong className="text-slate-800 font-bold">
													{Math.min(
														auditCurrentPage * auditPageSize,
														filteredAuditLoans.length
													)}
												</strong>{' '}
												of{' '}
												<strong className="text-slate-800 font-bold">
													{filteredAuditLoans.length}
												</strong>{' '}
												loans
											</span>
										</div>

										{/* Page Navigation */}
										<div className="flex items-center gap-1.5 self-center sm:self-auto">
											<button
												type="button"
												onClick={() => setAuditCurrentPage((prev) => Math.max(prev - 1, 1))}
												disabled={auditCurrentPage === 1}
												className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
											>
												<span className="material-symbols-outlined text-[17px]">
													chevron_left
												</span>
											</button>

											<div className="flex items-center gap-1">
												{Array.from({ length: auditTotalPages }, (_, i) => i + 1)
													.filter((page) => {
														return (
															page === 1 ||
															page === auditTotalPages ||
															Math.abs(page - auditCurrentPage) <= 2
														);
													})
													.map((page, pIdx, arr) => {
														const prevPage = arr[pIdx - 1];
														const showEllipsis = prevPage && page - prevPage > 1;

														return (
															<React.Fragment key={page}>
																{showEllipsis && (
																	<span className="px-1 text-slate-400 font-bold text-xs">
																		...
																	</span>
																)}
																<button
																	type="button"
																	onClick={() => setAuditCurrentPage(page)}
																	className={`h-8 min-w-[32px] px-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
																		auditCurrentPage === page
																			? 'bg-primary text-white shadow-xs'
																			: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
																	}`}
																>
																	{page}
																</button>
															</React.Fragment>
														);
													})}
											</div>

											<button
												type="button"
												onClick={() =>
													setAuditCurrentPage((prev) =>
														Math.min(prev + 1, auditTotalPages)
													)
												}
												disabled={auditCurrentPage === auditTotalPages}
												className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
											>
												<span className="material-symbols-outlined text-[17px]">
													chevron_right
												</span>
											</button>
										</div>
									</div>
								)}
							</>
						)}
					</div>
				</div>
			)}

			{/* Create / Edit Account Modal (Portaled to document.body to cover fixed header & sidebar with no top gap) */}
			{isModalOpen && createPortal(
				<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto">
					<div className="relative bg-white rounded-3xl shadow-2xl border border-slate-200/90 w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 my-auto">
						{/* Modal Header (Pinned) */}
						<div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50/80 via-white to-white shrink-0">
							<div className="flex items-center gap-3">
								<div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center ring-1 ring-primary/20 shrink-0">
									<span className="material-symbols-outlined text-[22px]">
										{editingAccount ? 'edit_note' : 'add_business'}
									</span>
								</div>
								<div>
									<h3 className="font-extrabold text-[16.5px] text-slate-900 tracking-tight">
										{editingAccount ? 'Edit Account Name' : 'Create New Account Name'}
									</h3>
									<p className="text-[11px] text-slate-400 font-medium">
										Configure co-lending partner identity, acronym code, and rules.
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={() => setIsModalOpen(false)}
								className="h-8 w-8 flex items-center justify-center text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
							>
								<span className="material-symbols-outlined" style={{fontSize: '18px'}}>close</span>
							</button>
						</div>

						{/* Form with Scrollable Content Body and Pinned Footer */}
						<form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
							<div className="p-6 space-y-4 overflow-y-auto flex-1 overscroll-contain">
								{modalError && (
									<div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[12px] font-semibold flex items-center gap-2">
										<span className="material-symbols-outlined text-[16px]">error</span>
										<span>{modalError}</span>
									</div>
								)}

								{/* Account Name & Acronym Inputs */}
								<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
									<div className="sm:col-span-2">
										<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
											Account Full Name <span className="text-rose-500">*</span>
										</label>
										<div className="relative flex items-center">
											<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" style={{fontSize: '18px'}}>
												account_balance
											</span>
											<input
												type="text"
												required
												value={formData.name}
												onChange={(e) => handleNameChange(e.target.value)}
												placeholder="e.g. Surge Capital Solutions"
												className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none outline-none transition-all text-slate-900 font-semibold placeholder:text-slate-400"
											/>
										</div>
									</div>

									<div>
										<div className="flex items-center justify-between mb-1.5">
											<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider">
												Acronym <span className="text-rose-500">*</span>
											</label>
											<span className="text-[11px] text-slate-400 font-medium">Max 6 letters</span>
										</div>
										<div className="relative">
											<input
												type="text"
												required
												maxLength={6}
												value={formData.acronym}
												onChange={(e) =>
													setFormData({ ...formData, acronym: e.target.value.toUpperCase() })
												}
												placeholder="SCS"
												className="w-full px-3 py-2.5 rounded-xl text-[12px] font-mono font-extrabold uppercase bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none outline-none transition-all text-slate-900 placeholder:text-slate-400 tracking-wider"
											/>
										</div>
									</div>
								</div>

								{/* Approval Workflow Switch */}
								<div>
									<div
										onClick={() => setFormData({ ...formData, is_need_approval: !formData.is_need_approval })}
										className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90 cursor-pointer hover:bg-slate-100/70 transition-colors select-none"
									>
										<div className="flex items-center gap-3">
											<div className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
												formData.is_need_approval ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'
											}`}>
												<span className="material-symbols-outlined text-[20px]">
													{formData.is_need_approval ? 'verified_user' : 'lock_open'}
												</span>
											</div>
											<div>
												<div className="text-[12.5px] font-bold text-slate-800 flex items-center gap-2">
													<span>Require Secondary Verification</span>
													{formData.is_need_approval ? (
														<span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
															Active
														</span>
													) : (
														<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-600">
															Bypassed
														</span>
													)}
												</div>
												<div className="text-[11px] text-slate-500">
													Secondary managers must formally review and verify loan disbursements
												</div>
											</div>
										</div>

										{/* iOS Style Animated Toggle Switch */}
										<div
											className={`w-11 h-6 rounded-full transition-colors relative flex items-center px-0.5 shrink-0 ${
												formData.is_need_approval ? 'bg-emerald-500' : 'bg-slate-300'
											}`}
										>
											<div
												className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
													formData.is_need_approval ? 'translate-x-5' : 'translate-x-0'
												}`}
											/>
										</div>
									</div>
								</div>
							</div>

							{/* Pinned Modal Actions Footer */}
							<div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end shrink-0">
								<div className="flex items-center gap-2">
									<button
										type="button"
										onClick={() => setIsModalOpen(false)}
										disabled={isSubmitting}
										className="px-4 py-2.5 rounded-xl text-[13px] font-bold text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer"
									>
										Cancel
									</button>
									<button
										type="submit"
										disabled={isSubmitting}
										className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-[13px] font-bold shadow-sm hover:shadow active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
									>
										{isSubmitting ? (
											<span className="material-symbols-outlined text-[16px] animate-spin">
												progress_activity
											</span>
										) : (
											<span className="material-symbols-outlined text-[18px]">
												{editingAccount ? 'save' : 'add'}
											</span>
										)}
										<span>{editingAccount ? 'Save Changes' : 'Create Account'}</span>
									</button>
								</div>
							</div>
						</form>
					</div>
				</div>,
				document.body
			)}

			{/* Delete Confirmation Modal (Portaled to document.body) */}
			{deletingAccount && createPortal(
				<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 overflow-y-auto">
					<div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200">
						<div className="flex items-center gap-2">
							<div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
								<span className="material-symbols-outlined text-[28px]">warning</span>
							</div>
							<h3 className="text-slate-900 text-[20px] font-extrabold">Delete Account Name?</h3>	
						</div>
						<div>
							<p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
								Are you sure you want to delete{' '}
								<strong className="text-slate-800 font-bold">{deletingAccount.name}</strong> (
								{deletingAccount.acronym})? This entity will no longer be available for new loan facilities.
							</p>
						</div>
						<div className="pt-2 flex items-center justify-end gap-2.5">
							<button
								type="button"
								onClick={() => setDeletingAccount(null)}
								disabled={isDeleting}
								className="px-4 py-2 rounded-xl text-[13px] font-bold text-slate-600 hover:bg-slate-100 transition-colors"
							>
								Cancel
							</button>
							<button
								type="button"
								onClick={handleConfirmDelete}
								disabled={isDeleting}
								className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[13px] font-bold shadow-xs active:scale-98 transition-all disabled:opacity-50"
							>
								{isDeleting && (
									<span className="material-symbols-outlined text-[15px] animate-spin">
										progress_activity
									</span>
								)}
								<span>Confirm</span>
							</button>
						</div>
					</div>
				</div>,
				document.body
			)}

			{/* Create / Edit Follower Modal (Portaled to document.body) */}
			{isFollowerModalOpen && createPortal(
				<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto">
					<div className="relative bg-white rounded-3xl shadow-2xl border border-slate-200/90 w-full max-w-md max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 my-auto">
						{/* Modal Header */}
						<div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50/80 via-white to-white shrink-0">
							<div className="flex items-center gap-3">
								<div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center ring-1 ring-primary/20 shrink-0">
									<span className="material-symbols-outlined text-[22px]">
										{editingFollower ? 'edit_note' : 'person_add'}
									</span>
								</div>
								<div>
									<h3 className="font-extrabold text-[16.5px] text-slate-900 tracking-tight">
										{editingFollower ? 'Edit Follower' : 'Create New Follower'}
									</h3>
									<p className="text-[11px] text-slate-400 font-medium">
										Manage follower profile and availability for loan tracking.
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={() => !isSubmittingFollower && setIsFollowerModalOpen(false)}
								className="h-8 w-8 flex items-center justify-center text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
							>
								<span className="material-symbols-outlined" style={{ fontSize: '18px' }}>close</span>
							</button>
						</div>

						<form onSubmit={handleSubmitFollower} className="flex flex-col flex-1 min-h-0 overflow-hidden">
							<div className="p-6 space-y-4 overflow-y-auto flex-1 overscroll-contain">
								{followerModalError && (
									<div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[12px] font-semibold flex items-center gap-2">
										<span className="material-symbols-outlined text-[16px]">error</span>
										<span>{followerModalError}</span>
									</div>
								)}

								{/* Follower Name */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Follower <span className="text-rose-500">*</span>
									</label>
									<div className="relative flex items-center">
										<span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" style={{ fontSize: '18px' }}>
											person
										</span>
										<input
											type="text"
											required
											autoFocus
											value={followerFormData.name}
											onChange={(e) => setFollowerFormData({ ...followerFormData, name: e.target.value })}
											placeholder="e.g. Ramesh Kumar"
											className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-[12.5px] bg-slate-50 border border-slate-200/90 focus:bg-white focus:border-[#ff5c00] focus:ring-0 focus:outline-none outline-none transition-all text-slate-900 font-semibold placeholder:text-slate-400"
										/>
									</div>
								</div>

								{/* Type Selector (Partner / Credit Manager) */}
								<div>
									<label className="block text-[11.5px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
										Type <span className="text-rose-500">*</span>
									</label>
									<div className="grid grid-cols-2 gap-2.5">
										{[
											{ id: 'partner', label: 'Partner', icon: 'handshake' },
											{ id: 'credit_manager', label: 'Credit Manager', icon: 'badge' },
										].map((opt) => {
											const isSelected = (followerFormData.type || 'partner') === opt.id;
											return (
												<button
													key={opt.id}
													type="button"
													onClick={() => setFollowerFormData({ ...followerFormData, type: opt.id })}
													className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-[12.5px] font-bold transition-all cursor-pointer ${
														isSelected
															? 'bg-primary text-white border-primary shadow-sm'
															: 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-800'
													}`}
												>
													<span className="material-symbols-outlined text-[17px]">{opt.icon}</span>
													<span>{opt.label}</span>
												</button>
											);
										})}
									</div>
								</div>

								{/* Active Status Switch */}
								<div>
									<div
										onClick={() =>
											setFollowerFormData({
												...followerFormData,
												status: followerFormData.status === 'active' ? 'inactive' : 'active',
											})
										}
										className="flex items-center justify-between p-2.5 rounded-2xl bg-slate-50 border border-slate-200/90 cursor-pointer hover:bg-slate-100/70 transition-colors select-none"
									>
										<div className="flex items-center gap-3">
											<div
												className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors ${
													followerFormData.status === 'active'
														? 'bg-emerald-100 text-emerald-700'
														: 'bg-slate-200 text-slate-500'
												}`}
											>
												<span className="material-symbols-outlined" style={{fontSize: "18px"}}>
													{followerFormData.status === 'active' ? 'check_circle' : 'pause_circle'}
												</span>
											</div>
											<div>
												<div className="text-[12.5px] font-bold text-slate-800 flex items-center gap-2">
													<span>Status</span>
													{followerFormData.status === 'active' ? (
														<span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
															Active
														</span>
													) : (
														<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-600">
															Inactive
														</span>
													)}
												</div>
											</div>
										</div>

										<div
											className={`w-11 h-6 rounded-full transition-colors relative flex items-center px-0.5 shrink-0 ${
												followerFormData.status === 'active' ? 'bg-emerald-500' : 'bg-slate-300'
											}`}
										>
											<div
												className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
													followerFormData.status === 'active' ? 'translate-x-5' : 'translate-x-0'
												}`}
											/>
										</div>
									</div>
								</div>
							</div>

							{/* Modal Footer */}
							<div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end shrink-0">
								<div className="flex items-center gap-2">
									<button
										type="button"
										onClick={() => setIsFollowerModalOpen(false)}
										disabled={isSubmittingFollower}
										className="px-4 py-2.5 rounded-xl text-[13px] font-bold text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer"
									>
										Cancel
									</button>
									<button
										type="submit"
										disabled={isSubmittingFollower}
										className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary-container hover:bg-primary text-on-primary text-[13px] font-bold shadow-sm hover:shadow active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
									>
										{isSubmittingFollower ? (
											<span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
										) : (
											<span className="material-symbols-outlined text-[18px]">
												{editingFollower ? 'save' : 'add'}
											</span>
										)}
										<span>{editingFollower ? 'Save Changes' : 'Create Follower'}</span>
									</button>
								</div>
							</div>
						</form>
					</div>
				</div>,
				document.body
			)}

			{/* Delete Follower Confirmation Modal (Portaled to document.body) */}
			{deletingFollower && createPortal(
				<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 overflow-y-auto">
					<div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md p-6 space-y-4 animate-in fade-in zoom-in-95 duration-200">
						<div className="flex items-center gap-2">
							<div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
								<span className="material-symbols-outlined text-[28px]">warning</span>
							</div>
							<h3 className="text-slate-900 text-[20px] font-extrabold">Delete Follower?</h3>
						</div>
						<div>
							<p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
								Are you sure you want to delete{' '}
								<strong className="text-slate-800 font-bold">{deletingFollower.name}</strong>?
								Existing loan records keeping this name will remain intact, but this follower will no longer appear in new selections.
							</p>
						</div>
						<div className="pt-2 flex items-center justify-end gap-2.5">
							<button
								type="button"
								onClick={() => setDeletingFollower(null)}
								disabled={isDeletingFollower}
								className="px-4 py-2 rounded-xl text-[13px] font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
							>
								Cancel
							</button>
							<button
								type="button"
								onClick={handleConfirmDeleteFollower}
								disabled={isDeletingFollower}
								className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[13px] font-bold shadow-xs active:scale-98 transition-all disabled:opacity-50 cursor-pointer"
							>
								{isDeletingFollower && (
									<span className="material-symbols-outlined text-[15px] animate-spin">progress_activity</span>
								)}
								<span>Confirm</span>
							</button>
						</div>
					</div>
				</div>,
				document.body
			)}

		</div>
	);
}
