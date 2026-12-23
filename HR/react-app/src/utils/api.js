/**
 * API Service
 * Centralized API calls with authentication
 * Performance Optimization: Caching and Request Deduplication
 */

import axios from 'axios';
import { getCurrentApiUrl } from '../config/api.js';
import { reportApiError } from './errorTracking.js';
import { MAX_API_UPLOAD_BYTES } from './uploadLimits.js';

// API Response Cache - stores successful GET requests
// Key: cache key (URL + params), Value: { data, timestamp, expiry }
const apiCache = new Map();

// Request Deduplication - prevents duplicate concurrent requests
// Key: request key, Value: Promise
const _pendingRequests = new Map();

// Cache configuration - Aggressive reduction for maximum freshness
const CACHE_TTL = {
  // Short cache (5 seconds) - for frequently changing data
  SHORT: 5 * 1000,
  // Medium cache (10 seconds) - for moderately changing data
  MEDIUM: 10 * 1000,
  // Long cache (30 seconds) - for rarely changing data
  LONG: 30 * 1000,
  // Very long cache (1 minute) - for static data
  VERY_LONG: 60 * 1000,
  // No cache (0) - for real-time data that must always be fresh
  NONE: 0,
};

// Generate cache key from request config
const getCacheKey = (config) => {
  const url = config.url || '';
  const params = config.params ? JSON.stringify(config.params) : '';
  const method = config.method || 'get';
  return `${method.toUpperCase()}:${url}:${params}`;
};

// Generate request deduplication key
const getRequestKey = (config) => {
  return getCacheKey(config);
};

/**
 * Detect if an error is a backend/database connection error
 * @param {Error} error - The error object
 * @returns {boolean} - True if this is a backend/database error
 */
const detectBackendError = (error) => {
  // Check error code and errno for connection errors
  const code = error.code || '';
  const errno = error.errno || '';
  const message = (error.message || '').toLowerCase();

  // Connection closed errors (CONNECTION_CLOSED)
  if (
    code === 'CONNECTION_CLOSED' ||
    errno === 'CONNECTION_CLOSED' ||
    message.includes('connection_closed') ||
    message.includes('connection closed')
  ) {
    return true;
  }

  // Network errors (no response from server)
  if (!error.response) {
    // Connection refused, timeout, or network errors
    if (
      code === 'ECONNREFUSED' ||
      code === 'ETIMEDOUT' ||
      code === 'ENOTFOUND' ||
      code === 'ECONNRESET' ||
      message.includes('network error') ||
      message.includes('connection') ||
      message.includes('timeout')
    ) {
      return true;
    }
  }

  // HTTP 500 errors with database-related messages
  if (error.response?.status === 500) {
    const errorMessage = (
      error.response?.data?.message ||
      error.response?.data?.error ||
      error.message ||
      ''
    ).toLowerCase();

    // Database connection errors
    if (
      errorMessage.includes('remaining connection slots') ||
      errorMessage.includes('connection slots') ||
      errorMessage.includes('database') ||
      errorMessage.includes('postgres') ||
      errorMessage.includes('connection') ||
      errorMessage.includes('connection_closed') ||
      errorMessage.includes('connection closed') ||
      errorMessage.includes('53300') || // PostgreSQL error code for connection limit
      errorMessage.includes('too many connections')
    ) {
      return true;
    }
  }

  // HTTP 503 Service Unavailable
  if (error.response?.status === 503) {
    return true;
  }

  return false;
};

// Check if cache entry is still valid
const isCacheValid = (cacheEntry) => {
  if (!cacheEntry) return false;
  return Date.now() < cacheEntry.timestamp + cacheEntry.expiry;
};

// Get cache TTL based on endpoint
// Dashboard and notification endpoints have NO CACHE for maximum freshness
const getCacheTTL = (url) => {
  // Families can send a request at any moment
  if (url.includes('/api/referrals')) {
    return CACHE_TTL.NONE;
  }

  if (url.includes('/api/experience-letters')) {
    return CACHE_TTL.NONE;
  }

  // Bus Transportation - NO CACHE (uploads/saves must reflect immediately)
  if (url.includes('/api/bus-transportation')) {
    return CACHE_TTL.NONE;
  }

  // Dashboard-related endpoints - NO CACHE (must always be fresh)
  if (url.includes('/api/branch-statistics')) {
    return CACHE_TTL.NONE; // Statistics must be real-time
  }
  if (url.includes('/api/notifications')) {
    return CACHE_TTL.NONE; // Notifications must be real-time
  }

  // Attendance period status endpoints - NO CACHE (must reflect manual-open immediately)
  if (url.includes('/api/attendance-periods/check') || url.includes('/api/attendance-periods/check-current')) {
    return CACHE_TTL.NONE; // Status must be real-time to reflect manual-open changes
  }

  // Payroll absences - must always reflect manual open/close immediately
  if (url.includes('/api/payroll-absences')) {
    return CACHE_TTL.NONE;
  }

  // Beneficiary rollover / employee year review - workflow state read straight
  // back after every decision. Any caching here makes a click look like it did
  // nothing until the TTL expires (this bit us once already on the rollover).
  if (url.includes('/api/beneficiaries/rollover') || url.includes('/api/employees/year-review')) {
    return CACHE_TTL.NONE;
  }

  // Branch achievements / partnerships - lists are re-read right after every save or delete
  if (url.includes('/api/branch-achievements') || url.includes('/api/branch-partnerships')) {
    return CACHE_TTL.NONE;
  }

  // Employee data - short cache (changes frequently, but allow minimal caching)
  if (url.includes('/api/employees')) {
    return CACHE_TTL.SHORT; // 5 seconds
  }

  // Documents - short cache
  if (url.includes('/api/documents') || url.includes('/api/branch-documents')) {
    return CACHE_TTL.SHORT; // 5 seconds
  }

  // Branches - medium cache (reduced from very long)
  if (url.includes('/api/branches')) {
    return CACHE_TTL.MEDIUM; // 10 seconds
  }

  // User data - medium cache
  if (url.includes('/api/users')) {
    return CACHE_TTL.MEDIUM; // 10 seconds
  }

  // Default - short cache for maximum freshness
  return CACHE_TTL.SHORT;
};

// Clear cache for specific endpoint pattern
export const clearCache = (pattern) => {
  if (!pattern) {
    // Clear all cache
    apiCache.clear();
    return;
  }
  // Clear cache entries matching pattern
  for (const [key] of apiCache) {
    if (key.includes(pattern)) {
      apiCache.delete(key);
    }
  }
};

// Clear cache on mutations (POST, PUT, DELETE)
// Aggressively clear dashboard-related cache to ensure data freshness
const clearRelatedCache = (url) => {
  // Always clear dashboard-related endpoints after any mutation
  const dashboardEndpoints = [
    '/api/branch-statistics',
    '/api/notifications',
    '/api/employees', // Dashboard shows employee data
  ];

  // Clear related cache entries when data is modified
  if (url.includes('/api/bus-transportation')) {
    clearCache('/api/bus-transportation');
    // bus cards can depend on branches/terms display too
    clearCache('/api/branches');
    clearCache('/api/terms');
    return;
  }

  // A beneficiary mutation changes the list, the stats and the rollover state.
  // Without this the follow-up GET is served from cache and the UI looks frozen.
  if (url.includes('/api/beneficiaries')) {
    clearCache('/api/beneficiaries');
    clearCache('/api/bus-transportation');
    dashboardEndpoints.forEach(endpoint => clearCache(endpoint));
    return;
  }

  if (url.includes('/api/employees')) {
    clearCache('/api/employees');
    // Clear all dashboard endpoints
    dashboardEndpoints.forEach(endpoint => clearCache(endpoint));
  } else if (url.includes('/api/branches')) {
    clearCache('/api/branches');
    // Branch changes affect statistics and dashboard
    clearCache('/api/branch-statistics');
    clearCache('/api/employees'); // Employee completion status may change
  } else if (url.includes('/api/documents')) {
    clearCache('/api/documents');
    clearCache('/api/employees'); // Employee completion status may change
    clearCache('/api/branch-statistics'); // Statistics depend on documents
  } else if (url.includes('/api/branch-documents')) {
    clearCache('/api/branch-documents');
    clearCache('/api/branch-statistics'); // Statistics may depend on branch documents
  } else if (url.includes('/api/notifications')) {
    clearCache('/api/notifications');
    // Notifications are already no-cache, but clear anyway
  } else if (url.includes('/api/users')) {
    clearCache('/api/users');
  } else {
    // For any other mutation, clear dashboard endpoints to be safe
    dashboardEndpoints.forEach(endpoint => clearCache(endpoint));
  }
};

// Document-to-branch mapping (metadata only, not sensitive)
const documentBranchMapping = new Map();

// Functions to manage document-to-branch mapping
export const setDocumentBranchMapping = (documentId, branchId) => {
  documentBranchMapping.set(documentId, branchId);
};

export const getDocumentBranchMapping = (documentId) => {
  return documentBranchMapping.get(documentId);
};

// Create axios instance with dynamic baseURL
const api = axios.create({
  baseURL: getCurrentApiUrl(),
  headers: {
    'Content-Type': 'application/json',
  },
});

// Update baseURL when it changes (for localhost fallback)
const _updateApiBaseUrl = () => {
  api.defaults.baseURL = getCurrentApiUrl();
};

// Add token to requests if available; block protected requests if no token
api.interceptors.request.use(
  async (config) => {
    const requestStartTime = performance.now();
    const url = config.url || '';
    const method = (config.method || 'get').toUpperCase();


    const token = localStorage.getItem('token');
    const publicPaths = ['/api/auth/login', '/api/auth/me', '/api/auth/verify-otp', '/api/auth/resend-otp', '/api/auth/request-email-update'];

    if (!token && !publicPaths.some(p => url.includes(p))) {
      return Promise.reject(new axios.Cancel('No token available'));
    }

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // Request Deduplication and Caching for GET requests
    const methodLower = method.toLowerCase();
    if (methodLower === 'get') {
      const _requestKey = getRequestKey(config);
      const cacheTTL = getCacheTTL(url);

      // Skip caching entirely for endpoints with CACHE_TTL.NONE (dashboard/notifications)
      const shouldCache = cacheTTL !== CACHE_TTL.NONE;

      // Check cache only if caching is enabled for this endpoint
      if (shouldCache) {
        const cacheKey = getCacheKey(config);
        const cacheEntry = apiCache.get(cacheKey);
        if (cacheEntry && isCacheValid(cacheEntry)) {
          // Attach cached response to config
          config.__isCached = true;
          config.__cachedResponse = cacheEntry.data;
          config.__requestStartTime = requestStartTime;
          return config;
        }
      }

      // Store start time for timing
      config.__requestStartTime = requestStartTime;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// ============================================================================
// Large files: direct browser <-> R2 transfers
//
// Vercel caps API request and response bodies at ~4.5 MB. Files up to
// MAX_API_UPLOAD_BYTES keep going through the API exactly as before; larger
// ones are PUT straight to R2 with a signed URL, then the normal upload route
// is called with `direct_upload_key` instead of the file. Downloads of large
// files (and large generated PDFs) come back as { direct_url }, which the
// interceptor below turns into the same Blob callers always received.
// ============================================================================

/** An error shaped like an axios 400, so callers show `message` and the global
 *  handlers do not mistake it for the backend being down. */
const directTransferError = (message) => {
  const error = new Error(message);
  error.response = { status: 400, data: { success: false, message } };
  return error;
};

const sendFormData = (method, url, formData) =>
  api.request({ method, url, data: formData, headers: { 'Content-Type': 'multipart/form-data' } });

/**
 * Sends a FormData that may carry a `file` field. Large files go to R2 first.
 * @param {object} uploadUrlBody - fields the /upload-url route needs to authorize the file
 */
const sendWithLargeFile = async (method, url, formData, uploadUrlEndpoint, uploadUrlBody) => {
  const file = formData.get('file');
  if (!(file instanceof Blob) || file.size <= MAX_API_UPLOAD_BYTES) {
    return sendFormData(method, url, formData);
  }

  const { data } = await api.post(uploadUrlEndpoint, {
    ...uploadUrlBody,
    file_name: file.name,
    content_type: file.type,
    size: file.size,
  });
  const { upload_url: uploadUrl, key } = data?.data || {};
  if (!uploadUrl || !key) throw directTransferError('تعذر تجهيز رفع الملف. الرجاء المحاولة مرة أخرى.');

  let put;
  try {
    put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  } catch {
    put = null;
  }
  if (!put || !put.ok) {
    throw directTransferError('تعذر رفع الملف إلى التخزين. تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.');
  }

  const next = new FormData();
  for (const [name, value] of formData.entries()) {
    if (name !== 'file') next.append(name, value);
  }
  next.append('direct_upload_key', key);
  next.append('file_name', file.name);
  return sendFormData(method, url, next);
};

// Runs before the caching/error interceptor below (axios runs response
// interceptors in registration order).
api.interceptors.response.use(async (response) => {
  const body = response.data;
  if (response.config?.responseType !== 'blob' || !(body instanceof Blob) || !body.type?.includes('application/json')) {
    return response;
  }
  let json;
  try {
    json = JSON.parse(await body.text());
  } catch {
    return response;
  }
  if (!json?.direct_url) return response;

  let fileResponse;
  try {
    fileResponse = await fetch(json.direct_url);
  } catch {
    fileResponse = null;
  }
  if (!fileResponse || !fileResponse.ok) {
    throw directTransferError('تعذر تحميل الملف من التخزين. الرجاء المحاولة مرة أخرى.');
  }
  response.data = await fileResponse.blob();
  return response;
});

// Handle 401 errors (unauthorized) and cache successful responses
api.interceptors.response.use(
  (response) => {
    const config = response.config;
    const url = config?.url || '';
    const method = (config?.method || 'get').toUpperCase();

    // Handle cached response
    if (config?.__isCached) {
      return config.__cachedResponse;
    }

    // Cache successful GET requests (only if caching is enabled for this endpoint)
    const methodLower = method.toLowerCase();

    if (methodLower === 'get' && response.status === 200) {
      const cacheTTL = getCacheTTL(url);

      // Only cache if TTL is not NONE (dashboard/notifications should never be cached)
      if (cacheTTL !== CACHE_TTL.NONE) {
        const cacheKey = getCacheKey(config);

        apiCache.set(cacheKey, {
          data: response,
          timestamp: Date.now(),
          expiry: cacheTTL,
        });

        // Clean up old cache entries periodically (keep cache size manageable)
        if (apiCache.size > 100) {
          // Remove expired entries
          for (const [key, entry] of apiCache.entries()) {
            if (!isCacheValid(entry)) {
              apiCache.delete(key);
            }
          }
        }
      }
    }

    // Clear related cache on successful mutations
    if (config && ['post', 'put', 'delete', 'patch'].includes(methodLower)) {
      clearRelatedCache(url);
    }

    return response;
  },
  (error) => {
    const config = error.config;
    const _url = config?.url || '';
    const _method = (config?.method || 'get').toUpperCase();

    // No auto-switching - if connection fails, show the error
    // To switch environments, change API_CONFIG.CURRENT in config/api.js

    // Detect backend/database connection errors
    const isBackendError = detectBackendError(error);

    if (isBackendError) {
      // Report critical error via email notification
      reportApiError(error, config);

      // Set backend error state via global function (set by BackendErrorProvider)
      if (window.setBackendError) {
        window.setBackendError(error);
      }

      // Don't show individual error notifications for backend errors (prevent spam)
      // The maintenance page will be shown instead
      return Promise.reject(error);
    }

    // Report server errors (500+) that aren't backend connection issues
    if (error.response?.status >= 500) {
      reportApiError(error, config);

      // Show friendly server error notification to user
      if (window.__showServerError) {
        window.__showServerError(error.message);
      }
    }

    // Only redirect to login for authentication-related 401 errors
    if (error.response?.status === 401) {
      const errorMessage = error.response?.data?.message || '';

      // Check if this is an authentication error (the API sends code AUTH_*; the message checks keep old servers working)
      const errorCode = error.response?.data?.code || '';
      const isAuthError =
        String(errorCode).startsWith('AUTH_') ||
        errorMessage.includes('token') ||
        errorMessage.includes('Token') ||
        errorMessage.includes('Authentication required') ||
        errorMessage.includes('Authentication failed') ||
        errorMessage.includes('Invalid token') ||
        errorMessage.includes('Token has expired') ||
        errorMessage.includes('Please login');

      // Only redirect if it's an authentication error
      if (isAuthError) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// Auth API
export const authAPI = {
  login: (username, password) =>
    api.post('/api/auth/login', { username, password }),

  // The OTP steps are authorised by the otp_session returned from login (proof that the password step passed).
  verifyOTP: (otpSession, otp) =>
    api.post('/api/auth/verify-otp', { otp_session: otpSession, otp }),

  resendOTP: (otpSession) =>
    api.post('/api/auth/resend-otp', { otp_session: otpSession }),

  changePassword: (currentPassword, newPassword) =>
    api.put('/api/auth/change-password', { current_password: currentPassword, new_password: newPassword }),

  requestEmailUpdate: (username, newEmail) =>
    api.post('/api/auth/request-email-update', { username, newEmail }),

  logout: () =>
    api.post('/api/auth/logout'),

  getMe: () =>
    api.get('/api/auth/me'),
};

// Users API
export const usersAPI = {
  getAll: (filters = {}) =>
    api.get('/api/users', { params: filters }),

  getById: (id) =>
    api.get(`/api/users/${id}`),

  create: (data) =>
    api.post('/api/users', data),

  update: (id, data) =>
    api.put(`/api/users/${id}`, data),

  delete: (id) =>
    api.delete(`/api/users/${id}`),

  getAssignedBranches: (id) =>
    api.get(`/api/users/${id}/assigned-branches`),

  assignBranch: (id, branch_id) =>
    api.post(`/api/users/${id}/assign-branch`, { branch_id }),

  unassignBranch: (id, branch_id) =>
    api.post(`/api/users/${id}/unassign-branch`, { branch_id }),

  getBranchOpsList: (params = {}) =>
    api.get('/api/users/branch-ops/list', { params }),

  reactivate: (id) =>
    api.put(`/api/users/${id}/reactivate`),

  unlock: (id) =>
    api.post(`/api/users/${id}/unlock`),

  // Sets a temporary password (generated unless one is given); returned once in data.temporary_password
  resetPassword: (id, password) =>
    api.post(`/api/users/${id}/reset-password`, password ? { password } : {}),

  getActivity: (id) =>
    api.get(`/api/users/${id}/activity`),

  setAssignedBranches: (id, branch_ids) =>
    api.put(`/api/users/${id}/assigned-branches`, { branch_ids }),
};

// Branches API
export const branchesAPI = {
  getAll: (filters = {}) =>
    api.get('/api/branches', { params: filters }),

  getById: (id) =>
    api.get(`/api/branches/${id}`),

  create: (data) =>
    api.post('/api/branches', data),

  update: (id, data) =>
    api.put(`/api/branches/${id}`, data),

  updateMyBranch: (data) =>
    api.put('/api/branches/my-branch', data),

  delete: (id) =>
    api.delete(`/api/branches/${id}`),

  reactivate: (id, restoreEmployees = true) =>
    api.post(`/api/branches/${id}/reactivate`, { restore_employees: restoreEmployees }),

  unlock: (id) =>
    api.post(`/api/branches/${id}/unlock`),

  resetPassword: (id, password) =>
    api.post(`/api/branches/${id}/reset-password`, password ? { password } : {}),

  getActivity: (id) =>
    api.get(`/api/branches/${id}/activity`),

  changePassword: (currentPassword, newPassword) =>
    api.put('/api/auth/change-password', { current_password: currentPassword, new_password: newPassword }),
};

// Employees API
export const employeesAPI = {
  getAll: (filters = {}) =>
    api.get('/api/employees', { params: filters }),

  // Server-side pagination - optimized for large datasets
  getPaginated: (params = {}) =>
    api.get('/api/employees/paginated', { params }),

  getById: (id) =>
    api.get(`/api/employees/${id}`),

  checkDuplicate: (data) =>
    api.post('/api/employees/check-duplicate', data),

  linkToBranch: (data) =>
    api.post('/api/employees/link-to-branch', data),

  transfer: (id, data) =>
    api.put(`/api/employees/${id}/transfer`, data),

  getLinkedBranches: (id) =>
    api.get(`/api/employees/${id}/branches`),

  unlinkFromBranch: (employeeId, branchId) =>
    api.delete(`/api/employees/${employeeId}/branches/${branchId}`),

  create: (data) =>
    api.post('/api/employees', data),

  update: (id, data) =>
    api.put(`/api/employees/${id}`, data),

  delete: (id, data = {}) =>
    api.delete(`/api/employees/${id}`, { data }),

  getDocuments: (id, filters = {}) =>
    api.get(`/api/employees/${id}/documents`, { params: filters }),

  getMissingData: (id) =>
    api.get(`/api/employees/${id}/missing-data`),

  updateCompletionStatus: (id) =>
    api.post(`/api/employees/${id}/update-completion-status`),

  generateEmployeeFile: (data, config = {}) =>
    api.post('/api/employee-file/generate', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),

  generateSingleEmployeeFile: (employeeId, config = {}) => {
    const { branch_id, ...restConfig } = config;
    const params = branch_id ? { branch_id } : {};
    return api.post(`/api/employee-file/generate-single/${employeeId}`, {}, {
      ...restConfig,
      params,
      responseType: config.responseType || 'blob',
    });
  },

  updateStatus: (id, data) =>
    api.put(`/api/employees/${id}/status`, data),

  // End of service: { status, reason?, last_working_day?, exit_notes?, rehire_eligible? }
  offboard: (id, data) =>
    api.post(`/api/employees/${id}/offboard`, data),

  bulkArchive: (data) =>
    api.post('/api/employees/bulk/archive', data),

  bulkTransfer: (data) =>
    api.post('/api/employees/bulk/transfer', data),

  // Employees of the caller's branch(es) who left (read-only list)
  getLeft: (params = {}) =>
    api.get('/api/employees/left', { params }),

  getHistory: (id) =>
    api.get(`/api/employees/${id}/history`),

  getNotes: (id) =>
    api.get(`/api/employees/${id}/notes`),

  addNote: (id, note) =>
    api.post(`/api/employees/${id}/notes`, { note }),

  renew: (id) =>
    api.post(`/api/employees/${id}/renew`),

  nonRenewal: (id, data) =>
    api.post(`/api/employees/${id}/non-renewal`, data),

  getDuplicates: () =>
    api.get('/api/employees/duplicates'),

  mergeDuplicates: (canonicalId, duplicateIds = []) =>
    api.post('/api/employees/merge-duplicates', {
      canonical_id: canonicalId,
      duplicate_ids: duplicateIds
    }),

  getDuplicateDocuments: (params = {}) =>
    api.get('/api/employees/duplicate-documents', { params }),

  mergeDuplicateDocuments: (employeeId, documentType, keepId) =>
    api.post('/api/employees/merge-duplicate-documents', {
      employee_id: employeeId,
      document_type: documentType,
      keep_id: keepId
    }),

  getPaperContractInsurance: (docType = 'تأمين طبي') =>
    api.get('/api/employees/paper-contract-insurance', { params: { doc_type: docType } }),

  deletePaperContractInsurance: (employeeIds = [], docType = 'تأمين طبي') =>
    api.post('/api/employees/paper-contract-insurance/delete', {
      employee_ids: employeeIds,
      doc_type: docType
    }),

  getMissingRequiredData: (params = {}) =>
    api.get('/api/employees/missing-required-data', { params }),

  saveMissingRequiredData: (data, config = {}) =>
    api.post('/api/employees/missing-required-data', data, config),

  // --- New-year employee review (مراجعة الموظفين للسنة الجديدة) ---
  getYearReviewStatus: (params = {}) =>
    api.get('/api/employees/year-review/status', { params }),

  getYearReviewCandidates: (params = {}) =>
    api.get('/api/employees/year-review/candidates', { params }),

  getYearReviewOverview: (params = {}) =>
    api.get('/api/employees/year-review/overview', { params }),

  decideYearReview: (data) =>
    api.post('/api/employees/year-review/decide', data),

  markYearReviewReviewed: (data) =>
    api.post('/api/employees/year-review/mark-reviewed', data),

  confirmYearReview: (data = {}) =>
    api.post('/api/employees/year-review/confirm', data),

  unconfirmYearReview: (params = {}) =>
    api.delete('/api/employees/year-review/confirm', { params }),

  getStatistics: (filters = {}) =>
    api.get('/api/employees/statistics', { params: filters }),

  generateStatisticsPDF: (data, config = {}) =>
    api.post('/api/employees/statistics/generate-pdf', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),

  generateCertificate: (data, config = {}) =>
    api.post('/api/employees/certificates/generate', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),
};

// Experience letters (branch writes, main manager approves)
export const experienceLettersAPI = {
  list: () => api.get('/api/experience-letters'),
  pendingCount: () => api.get('/api/experience-letters/pending-count'),
  jobs: (title) => api.get('/api/experience-letters/jobs', { params: title ? { title } : {} }),
  create: (employeeId, data) => api.post('/api/experience-letters', { employee_id: employeeId, data }),
  update: (id, data) => api.put(`/api/experience-letters/${id}`, { data }),
  approve: (id, version) => api.post(`/api/experience-letters/${id}/approve`, { version }),
  reject: (id, note) => api.post(`/api/experience-letters/${id}/reject`, { note }),
  remove: (id) => api.delete(`/api/experience-letters/${id}`),
  pdf: (id) => api.get(`/api/experience-letters/${id}/pdf`, { responseType: 'blob' }),
};

// Referral cards (head office only; the public card pages use utils/publicApi.js)
export const referralsAPI = {
  leads: () => api.get('/api/referrals/leads'),
  newCount: () => api.get('/api/referrals/new-count'),
  update: (id, data) => api.patch(`/api/referrals/leads/${id}`, data),
  leaderboard: () => api.get('/api/referrals/leaderboard'),
  cards: () => api.get('/api/referrals/cards'),
  markSent: (employeeId) => api.post(`/api/referrals/cards/${employeeId}/sent`),
  emailCard: (employeeId, image) => api.post(`/api/referrals/cards/${employeeId}/email`, { image }),
  exportSheet: () => api.get('/api/referrals/export', { responseType: 'blob' }),
};

// Students API
export const studentsAPI = {
  generatePDF: (data, config = {}) =>
    api.post('/api/students/generate-pdf', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),

  getByBranch: (branchId, filters = {}) =>
    api.get(`/api/students/branch/${branchId}`, { params: filters }),
};

// Documents API
export const documentsAPI = {
  getAll: (filters = {}) => {
    // Remove null/undefined values from filters
    const cleanFilters = Object.entries(filters).reduce((acc, [key, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        acc[key] = value;
      }
      return acc;
    }, {});
    return api.get('/api/documents', { params: cleanFilters });
  },

  getById: (id) =>
    api.get(`/api/documents/${id}`),

  upload: (formData) =>
    sendWithLargeFile('post', '/api/documents', formData, '/api/documents/upload-url', {
      employee_id: formData.get('employee_id'),
      document_type: formData.get('document_type'),
    }),

  download: (id) =>
    api.get(`/api/documents/${id}/download`, { responseType: 'blob' }),

  preview: (id) =>
    api.get(`/api/documents/${id}/preview`),

  update: (id, data) =>
    api.put(`/api/documents/${id}`, data),

  verify: (id) =>
    api.post(`/api/documents/${id}/verify`),

  delete: (id, deleteFile = false) =>
    api.delete(`/api/documents/${id}`, { params: { deleteFile } }),

  search: (searchTerm, employeeId = null) =>
    api.get('/api/documents', {
      params: { search: searchTerm, employee_id: employeeId }
    }),

  getExpiring: (days = 30) =>
    api.get('/api/documents', { params: { expiring: true, days } }),

  getUnverified: (employeeId = null) =>
    api.get('/api/documents', {
      params: { unverified: true, employee_id: employeeId }
    }),

  getByEmployeeId: (employeeId) =>
    api.get(`/api/employees/${employeeId}/documents`),
};

// Branch Documents API
export const branchDocumentsAPI = {
  getAll: (filters = {}) => {
    const cleanFilters = Object.entries(filters).reduce((acc, [key, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        acc[key] = value;
      }
      return acc;
    }, {});
    return api.get('/api/branch-documents', { params: cleanFilters });
  },

  getById: (id) =>
    api.get(`/api/branch-documents/${id}`),

  upload: (formData) =>
    sendWithLargeFile('post', '/api/branch-documents', formData, '/api/branch-documents/upload-url', {
      branch_id: formData.get('branch_id'),
      document_type: formData.get('document_type'),
    }),

  download: (id) =>
    api.get(`/api/branch-documents/${id}/download`, { responseType: 'blob' }),

  preview: (id) =>
    api.get(`/api/branch-documents/${id}/preview`),

  update: (id, data) =>
    api.put(`/api/branch-documents/${id}`, data),

  updateWithFile: (id, formData) =>
    sendWithLargeFile('put', `/api/branch-documents/${id}`, formData, '/api/branch-documents/upload-url', {
      document_id: id,
    }),

  verify: (id) =>
    api.post(`/api/branch-documents/${id}/verify`),

  delete: (id) =>
    api.delete(`/api/branch-documents/${id}`),

  generatePayrollReport: (data) =>
    api.post('/api/branch-documents/generate-payroll-report', data, {
      responseType: 'blob'
    }),
};

// Branch records of healthcare centres: achievements (thank-you certificates) and partnerships.
// Same contract for both; the optional file can go straight to R2 when it is larger than the API limit.
const createBranchRecordAPI = (base) => ({
  getAll: (filters = {}) => {
    const cleanFilters = Object.entries(filters).reduce((acc, [key, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        acc[key] = value;
      }
      return acc;
    }, {});
    return api.get(base, { params: cleanFilters });
  },

  upload: (formData) =>
    sendWithLargeFile('post', base, formData, `${base}/upload-url`, {
      branch_id: formData.get('branch_id'),
    }),

  // JSON update, no file involved (fields not sent are kept; send '' to clear one)
  update: (id, data) =>
    api.put(`${base}/${id}`, data),

  // multipart update: replace the file and/or remove_file='true'
  updateWithFile: (id, formData) =>
    sendWithLargeFile('put', `${base}/${id}`, formData, `${base}/upload-url`, {
      record_id: id,
    }),

  download: (id) =>
    api.get(`${base}/${id}/download`, { responseType: 'blob' }),

  delete: (id) =>
    api.delete(`${base}/${id}`),
});

export const branchAchievementsAPI = createBranchRecordAPI('/api/branch-achievements');
export const branchPartnershipsAPI = createBranchRecordAPI('/api/branch-partnerships');

// Reports API
export const reportsAPI = {
  generate: (data, config = {}) =>
    api.post('/api/reports/generate', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),

  preview: (filename) =>
    api.get(`/api/reports/preview/${filename}`, { responseType: 'blob' }),
};

// Notifications API
export const notificationsAPI = {
  // Main Manager APIs
  getAll: (filters = {}) =>
    api.get('/api/notifications', { params: filters }),

  getById: (id) =>
    api.get(`/api/notifications/${id}`),

  create: (data) => {
    // If data is FormData, set proper headers
    if (data instanceof FormData) {
      return api.post('/api/notifications', data, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
    }
    return api.post('/api/notifications', data);
  },

  update: (id, data) =>
    api.put(`/api/notifications/${id}`, data),

  delete: (id) =>
    api.delete(`/api/notifications/${id}`),

  toggleActive: (id) =>
    api.patch(`/api/notifications/${id}/toggle-active`),

  markViewed: (id) =>
    api.post(`/api/notifications/${id}/mark-viewed`),

  // Branch Manager APIs
  getMyBranchNotifications: (filters = {}) =>
    api.get('/api/notifications/my-branch/notifications', { params: filters }),

  getBranchNotifications: (branchId, filters = {}) =>
    api.get(`/api/notifications/branch/${branchId}`, { params: filters }),

  respond: (notificationId, data) =>
    api.post(`/api/notifications/${notificationId}/respond`, data),
};

// Terms API
export const termsAPI = {
  getAll: (filters = {}) =>
    api.get('/api/terms', { params: filters }),

  getById: (id) =>
    api.get(`/api/terms/${id}`),

  create: (data) =>
    api.post('/api/terms', data),

  createAcademicYear: (data) =>
    api.post('/api/terms/create-academic-year', data),

  update: (id, data) =>
    api.put(`/api/terms/${id}`, data),

  delete: (id) =>
    api.delete(`/api/terms/${id}`),

  getCurrent: (branchType) =>
    api.get(`/api/terms/current/${branchType}`),
};

// Academic Years API
export const academicYearsAPI = {
  getAll: (filters = {}) =>
    api.get('/api/academic-years', { params: filters }),

  getById: (id) =>
    api.get(`/api/academic-years/${id}`),

  getCurrent: (branchType) =>
    api.get(`/api/academic-years/current/${branchType}`),

  create: (data) =>
    api.post('/api/academic-years', data),

  update: (id, data) =>
    api.put(`/api/academic-years/${id}`, data),

  endYear: (yearId, branchType) =>
    api.post(`/api/academic-years/${yearId}/end-year`, { branch_type: branchType }),

  completeYear: (id) =>
    api.post(`/api/academic-years/${id}/complete`),
};

// Archive API
export const archiveAPI = {
  getAll: (filters = {}) =>
    api.get('/api/archive', { params: filters }),

  getById: (id) =>
    api.get(`/api/archive/${id}`),

  getStatistics: (filters = {}) =>
    api.get('/api/archive/statistics', { params: filters }),

  updateStatus: (id, data) =>
    api.put(`/api/archive/${id}/status`, data),

  restore: (id, data) =>
    api.post(`/api/archive/${id}/restore`, data),

  permanentDelete: (id) =>
    api.delete(`/api/archive/${id}`),

  getArchivedBranchDocuments: (filters = {}) =>
    api.get('/api/archive/branch-documents/all', { params: filters }),

  getArchivedBranchDocumentById: (id) =>
    api.get(`/api/archive/branch-documents/${id}`),

  getArchivedEmployeeDocuments: (filters = {}) =>
    api.get('/api/archive/employee-documents/all', { params: filters }),

  permanentDeleteEmployeeDocument: (id) =>
    api.delete(`/api/archive/employee-documents/${id}`),

  export: (filters = {}, format = 'excel') =>
    api.get('/api/archive/export', {
      params: { ...filters, format },
      responseType: format === 'csv' ? 'blob' : 'arraybuffer'
    }),
};

// Branch Statistics API
export const branchStatisticsAPI = {
  getAll: () =>
    api.get('/api/branch-statistics'),

  generatePerformanceReport: async (data) => {
    try {
      return await api.post('/api/branch-statistics/performance-report', data, {
        responseType: 'blob'
      });
    } catch (error) {
      // When responseType is 'blob', axios converts error responses to blobs too
      // We need to check if the error response is actually JSON wrapped in a blob
      if (error.response && error.response.data instanceof Blob) {
        try {
          const text = await error.response.data.text();
          const jsonError = JSON.parse(text);
          // Replace blob with parsed JSON
          error.response.data = jsonError;
        } catch (parseError) {
          // If parsing fails, it's a real blob error, keep it as is
          console.error('Failed to parse error blob:', parseError);
        }
      }
      throw error;
    }
  },
};

// Dashboard API (lightweight cached summary)
export const dashboardAPI = {
  getSummary: (params = {}) =>
    api.get('/api/dashboard/summary', { params }),

  // Head office: headcount, incomplete data, open requests, account alerts, recent departures
  getMainOverview: () =>
    api.get('/api/dashboard/main-overview'),
};

// Employee import from Excel (template, preview without writing, commit)
export const employeeImportAPI = {
  template: () =>
    api.get('/api/employee-import/template', { responseType: 'blob' }),

  preview: (file, branchId) => {
    const form = new FormData();
    form.append('file', file);
    if (branchId) form.append('branch_id', branchId);
    return api.post('/api/employee-import/preview', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },

  // rows = the `raw` values of the rows the preview accepted; the server validates them again
  commit: (branchId, rows) =>
    api.post('/api/employee-import/commit', { branch_id: branchId, rows }),
};

// Tasks: computed on the server (see services/taskEngine.js)
export const tasksAPI = {
  getMy: (branchId) =>
    api.get('/api/tasks/my', { params: branchId ? { branch_id: branchId } : {} }),

  listManual: (params = {}) =>
    api.get('/api/tasks/manual', { params }),

  // { branch_ids | branch_type: 'school'|'healthcare_center'|'all', title, description?, due_date?, deep_link? }
  assignManual: (data) =>
    api.post('/api/tasks/manual', data),

  completeManual: (id) =>
    api.put(`/api/tasks/manual/${id}/done`),

  withdrawManual: (id) =>
    api.delete(`/api/tasks/manual/${id}`),
};

// Year cycle (head office): which branches finished the new-year update
export const yearCycleAPI = {
  getCompliance: (params = {}) =>
    api.get('/api/year-cycle/compliance', { params }),

  getEndYearPreview: (branchType) =>
    api.get('/api/year-cycle/end-year-preview', { params: { branch_type: branchType } }),

  setDeadline: (yearId, reviewDeadline) =>
    api.put('/api/year-cycle/deadline', { year_id: yearId, review_deadline: reviewDeadline || null }),

  remind: (branchIds, message) =>
    api.post('/api/year-cycle/remind', { branch_ids: branchIds, message }),
};

// Utils API
export const utilsAPI = {
  convertDate: (date, calendarType, dateType = 'general') =>
    api.post('/api/utils/convert-date', {
      date,
      calendar_type: calendarType,
      date_type: dateType
    }),
};

// Admin API
export const adminAPI = {
  getEmployeesWithMissingDates: (limit = 100, offset = 0) =>
    api.get('/api/admin/employees-missing-dates', {
      params: { limit, offset }
    }),

  getEmployeesWithInvalidData: (limit = 100, offset = 0) =>
    api.get('/api/admin/employees-invalid-data', {
      params: { limit, offset }
    }),

  fixEmployeeDate: (employeeId, action) =>
    api.post('/api/admin/fix-employee-date', {
      employee_id: employeeId,
      action
    }),

  notifyBranchInvalidData: (employeeId) =>
    api.post('/api/admin/notify-branch-invalid-data', {
      employee_id: employeeId
    }),

  recalculateBranch: (data) =>
    api.post('/api/admin/recalculate-branch', data),

  batchFixAllEmployeeDates: (options = {}) =>
    api.post('/api/admin/fix-all-employee-dates', options),

  getBranchDocumentsDateStatus: () =>
    api.get('/api/admin/branch-documents/date-status'),

  getBranchDocumentsAbnormalDates: () =>
    api.get('/api/admin/branch-documents/abnormal-dates'),

  convertBranchDocumentDates: (docId, options = {}) =>
    api.post(`/api/admin/branch-documents/${docId}/convert-dates`, options),

  updateBranchDocumentDates: (docId, dates) =>
    api.put(`/api/admin/branch-documents/${docId}/dates`, dates),

  testEmail: () =>
    api.post('/api/admin/test-email'),
};

// Requests API

export const requestsAPI = {
  getAll: (filters = {}) => {
    const cleanFilters = Object.entries(filters).reduce((acc, [key, value]) => {
      if (value !== null && value !== undefined && value !== '') {
        acc[key] = value;
      }
      return acc;
    }, {});
    return api.get('/api/requests', { params: cleanFilters });
  },

  getById: (id) =>
    api.get(`/api/requests/${id}`),

  getMainManagers: () =>
    api.get('/api/requests/main-managers'),

  create: (formData) =>
    api.post('/api/requests', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),


  respond: (id, formData) =>
    api.put(`/api/requests/${id}/respond`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  delete: (id) =>
    api.delete(`/api/requests/${id}`),
};

// Payroll Absence API
export const payrollAbsenceAPI = {
  getBranchState: (params = {}) =>
    api.get('/api/payroll-absences/branch/state', { params }),

  submitBranch: (data) =>
    api.post('/api/payroll-absences/branch/submit', data),

  getCycles: () =>
    api.get('/api/payroll-absences/admin/cycles'),

  getBranches: (cycleId) =>
    api.get(`/api/payroll-absences/admin/cycles/${cycleId}/branches`),

  getBranchEntries: (cycleId, branchId) =>
    api.get(`/api/payroll-absences/admin/cycles/${cycleId}/branches/${branchId}/entries`),

  reopenBranches: (data) =>
    api.post('/api/payroll-absences/admin/reopen', data),

  closeBranches: (data) =>
    api.post('/api/payroll-absences/admin/close', data),

  resetCycle: (data) =>
    api.post('/api/payroll-absences/admin/reset', data),

  exportBranches: (data) =>
    api.post('/api/payroll-absences/admin/export', data, { responseType: 'blob' }),
};

// Bus Transportation API
export const busTransportationAPI = {
  generatePDF: (data, config = {}) =>
    api.post('/api/bus-transportation/generate-pdf', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),

  getAll: (params = {}) =>
    api.get('/api/bus-transportation', { params }),

  getById: (id) =>
    api.get(`/api/bus-transportation/${id}`),

  create: (data) =>
    api.post('/api/bus-transportation', data),

  update: (id, data) =>
    api.put(`/api/bus-transportation/${id}`, data),

  delete: (id) =>
    api.delete(`/api/bus-transportation/${id}`),

  // Copy a branch's buses into a new term (documents are not carried over)
  carryOverTerm: (data) =>
    api.post('/api/bus-transportation/carry-over', data),

  // Registration
  saveRegistration: (id, data) =>
    api.post(`/api/bus-transportation/${id}/registration`, data),

  uploadRegistrationDocument: (id, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/api/bus-transportation/${id}/registration/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  // Driver License
  saveDriverLicense: (id, data) =>
    api.post(`/api/bus-transportation/${id}/driver-license`, data),

  uploadDriverLicenseDocument: (id, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/api/bus-transportation/${id}/driver-license/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  // Lease Contract (for leased buses)
  uploadLeaseContractDocument: (id, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/api/bus-transportation/${id}/lease-contract/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },

  // License Plates
  addLicensePlate: (id, data) =>
    api.post(`/api/bus-transportation/${id}/license-plates`, data),

  updateLicensePlate: (id, plateId, data) =>
    api.put(`/api/bus-transportation/${id}/license-plates/${plateId}`, data),

  deleteLicensePlate: (id, plateId) =>
    api.delete(`/api/bus-transportation/${id}/license-plates/${plateId}`),

  // Bus Details
  saveDetails: (id, data) =>
    api.post(`/api/bus-transportation/${id}/details`, data),

  // Students
  getStudents: (id, params = {}) =>
    api.get(`/api/bus-transportation/${id}/students`, { params }),

  addStudent: (id, data) =>
    api.post(`/api/bus-transportation/${id}/students`, data),

  updateStudent: (id, studentId, data) =>
    api.put(`/api/bus-transportation/${id}/students/${studentId}`, data),

  deleteStudent: (id, studentId) =>
    api.delete(`/api/bus-transportation/${id}/students/${studentId}`),
};

export const busTransportationReportAPI = {
  generatePDF: (data, config = {}) =>
    api.post('/api/bus-transportation-report/generate-pdf', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),

  // Driver-licenses report: drivers' info + license data with each uploaded
  // license document (image/PDF) embedded as page(s).
  generateDriverLicenses: (data, config = {}) =>
    api.post('/api/bus-transportation-report/driver-licenses', data, {
      ...config,
      responseType: config.responseType || 'blob',
    }),
};

// Beneficiaries API (المستفيدين)
export const beneficiariesAPI = {
  getAll: (params = {}) =>
    api.get('/api/beneficiaries', { params }),

  getById: (id) =>
    api.get(`/api/beneficiaries/${id}`),

  create: (data) =>
    api.post('/api/beneficiaries', data),

  update: (id, data) =>
    api.put(`/api/beneficiaries/${id}`, data),

  delete: (id) =>
    api.delete(`/api/beneficiaries/${id}`),

  getStats: (params = {}) =>
    api.get('/api/beneficiaries/stats', { params }),

  getBranchStats: (params = {}) =>
    api.get('/api/beneficiaries/stats/branch', { params }),

  getSubmissionStatus: (params = {}) =>
    api.get('/api/beneficiaries/submission-status', { params }),

  getActiveTerm: () =>
    api.get('/api/beneficiaries/active-term'),

  getTermsWithData: () =>
    api.get('/api/beneficiaries/terms'),

  exportExcel: (params = {}) =>
    api.get('/api/beneficiaries/export', { params, responseType: 'blob' }),

  getArchive: (params = {}) =>
    api.get('/api/beneficiaries/archive', { params }),

  archiveTerm: (termId) =>
    api.post(`/api/beneficiaries/archive/${termId}`),

  copyFromTerm: (data) =>
    api.post('/api/beneficiaries/copy-from-term', data),

  getBusStudents: (params = {}) =>
    api.get('/api/beneficiaries/bus-students', { params }),

  getAvailableBuses: (params = {}) =>
    api.get('/api/beneficiaries/available-buses', { params }),

  assignToBus: (id, data) =>
    api.post(`/api/beneficiaries/${id}/assign-bus`, data),

  getStaffingRequirements: (params = {}) =>
    api.get('/api/beneficiaries/staffing-requirements', { params }),

  getBranchCount: () =>
    api.get('/api/beneficiaries/branch-count'),

  // --- New-year rollover (مراجعة المستفيدين للسنة الجديدة) ---
  getRolloverStatus: (params = {}) =>
    api.get('/api/beneficiaries/rollover/status', { params }),

  getRolloverCandidates: (params = {}) =>
    api.get('/api/beneficiaries/rollover/candidates', { params }),

  getRolloverOverview: (params = {}) =>
    api.get('/api/beneficiaries/rollover/overview', { params }),

  // New-term rows awaiting review that the step-by-step review does not list
  getRolloverUnreviewed: (params = {}) =>
    api.get('/api/beneficiaries/rollover/unreviewed', { params }),

  startRollover: (data = {}) =>
    api.post('/api/beneficiaries/rollover/start', data),

  decideRollover: (data) =>
    api.post('/api/beneficiaries/rollover/decide', data),

  markRolloverReviewed: (data) =>
    api.post('/api/beneficiaries/rollover/mark-reviewed', data),

  assignRolloverBus: (data) =>
    api.post('/api/beneficiaries/rollover/assign-bus', data),

  confirmRollover: (data = {}) =>
    api.post('/api/beneficiaries/rollover/confirm', data),

  unconfirmRollover: (params = {}) =>
    api.delete('/api/beneficiaries/rollover/confirm', { params }),
};

// Suggestions API
export const suggestionsAPI = {
  // Get options (importance levels, status options)
  getOptions: () =>
    api.get('/api/suggestions/options'),

  // Get statistics (Main Manager only)
  getStats: () =>
    api.get('/api/suggestions/stats'),

  // Get all suggestions with optional filters
  getAll: (params = {}) =>
    api.get('/api/suggestions', { params }),

  // Get suggestion by ID
  getById: (id) =>
    api.get(`/api/suggestions/${id}`),

  // Create new suggestion
  create: (data) =>
    api.post('/api/suggestions', data),

  // Update suggestion
  update: (id, data) =>
    api.put(`/api/suggestions/${id}`, data),

  // Delete suggestion
  delete: (id) =>
    api.delete(`/api/suggestions/${id}`),
};

// Employee Expiry API
export const employeeExpiryAPI = {
  getSummary: (params = {}) =>
    api.get('/api/employee-expiry/summary', { params }),

  getList: (params = {}) =>
    api.get('/api/employee-expiry/list', { params }),

  exportExcel: (params = {}) =>
    api.get('/api/employee-expiry/export', { params, responseType: 'blob' }),

  notifyBranches: (data) =>
    api.post('/api/employee-expiry/notify-branches', data),

  requestUpdateTask: (data) =>
    api.post('/api/employee-expiry/request-update-task', data),

  updateDate: (data) =>
    api.put('/api/employee-expiry/update-date', data),
};


export default api;

