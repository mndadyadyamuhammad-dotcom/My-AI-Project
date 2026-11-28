export class ApiError extends Error {
  constructor(message, { code, status, details, retryable } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.retryable = retryable;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError('We could not reach the server. Check your connection and try again.', {
      code: 'network_error',
      status: 0
    });
  }

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const error = data?.error || {};
    throw new ApiError(error.message || 'Something went wrong. Please try again.', {
      code: error.code,
      status: response.status,
      details: error.details,
      retryable: error.retryable
    });
  }
  return data;
}

export const api = {
  config: () => request('/config'),
  me: () => request('/auth/me'),
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  signup: (email, password, displayName) =>
    request('/auth/signup', { method: 'POST', body: { email, password, displayName } }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  updateProfile: (displayName) => request('/auth/profile', { method: 'PATCH', body: { displayName } }),
  generate: (prompt, duration) => request('/generate', { method: 'POST', body: { prompt, duration } }),
  generations: (limit = 60) => request(`/generations?limit=${limit}`),
  generation: (id) => request(`/generations/${id}`),
  deleteGeneration: (id) => request(`/generations/${id}`, { method: 'DELETE' }),
  adminOverview: () => request('/admin/overview'),
  adminUpdateUser: (id, patch) => request(`/admin/users/${id}`, { method: 'PATCH', body: patch })
};

export const STATUS_LABELS = {
  queued: 'Queued',
  rendering: 'Rendering',
  downloading: 'Finishing up',
  ready: 'Ready',
  failed: 'Failed'
};

export function formatRelative(value) {
  if (!value) return '';
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatClock(value) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
