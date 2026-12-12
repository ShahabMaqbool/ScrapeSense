import axios from 'axios';

const API = axios.create({
  baseURL:         process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api',
  headers:         { 'Content-Type': 'application/json' },
  withCredentials: true,
});

API.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && typeof window !== 'undefined') {
      const isAuthCheck = err.config?.url?.includes('/auth/me');
      const isAuthPage =
        window.location.pathname.startsWith('/login') ||
        window.location.pathname.startsWith('/register') ||
        window.location.pathname.startsWith('/auth/google/success');

      if (!isAuthCheck && !isAuthPage) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(err);
  }
);

// ─── Auth ────────────────────────────────────────────────
export const authAPI = {
  register:            (d) => API.post('/auth/register', d),
  login:               (d) => API.post('/auth/login', d),
  logout:              ()  => API.post('/auth/logout'),
  getMe:               ()  => API.get('/auth/me'),
  verifyEmail:         (d) => API.post('/auth/verify-email', d),
  resendVerification:  (d) => API.post('/auth/resend-verification', d),
  forgotPassword:      (d) => API.post('/auth/forgot-password', d),
  verifyOtp:           (d) => API.post('/auth/verify-otp', d),
  verifyRecoveryOTP:   (d) => API.post('/auth/verify-otp', d),
  resetPassword:       (d) => API.post('/auth/reset-password', d),
};

// ─── Profile ─────────────────────────────────────────────
export const profileAPI = {
  update:       (d) => API.put('/profile/update', d),
  getGmailUrl:  ()  => API.get('/profile/gmail/auth-url'),
  unbindGmail:  ()  => API.delete('/profile/gmail/unbind'),
};

// ─── Subscription ────────────────────────────────────────
export const subscriptionAPI = {
  getStatus: ()  => API.get('/subscription/status'),
  getPlans:  ()  => API.get('/subscription/plans'),
  upgrade:   (d) => API.post('/subscription/upgrade', d),
};

// ─── Scraping (Module 2) ──────────────────────────────────
export const scrapingAPI = {
  createJob:     (d)         => API.post('/scraping/jobs', d),
  listJobs:      (params)    => API.get('/scraping/jobs', { params }),
  getJob:        (id)        => API.get(`/scraping/jobs/${id}`),
  getJobResults: (id, params)=> API.get(`/scraping/jobs/${id}/results`, { params }),
  cancelJob:     (id)        => API.delete(`/scraping/jobs/${id}`),
  getStats:      ()          => API.get('/scraping/stats'),
};

// ─── Lead Pipeline (Module 3) ────────────────────────────
export const leadsAPI = {
  list:          (params)    => API.get('/leads', { params }),
  create:        (data)      => API.post('/leads', data),
  updateStage:   (id, stage) => API.patch(`/leads/${id}/stage`, { stage }),
  updateMeta:    (id, data)  => API.patch(`/leads/${id}/meta`, data),
  deduplicate:   ()          => API.post('/leads/deduplicate'),
  export:        (params)    => API.get('/leads/export', { params, responseType: 'blob' }),
};

export default API;