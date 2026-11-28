export class AppError extends Error {
  constructor(code, message, { status = 400, details = null, retryable = false } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.retryable = retryable;
  }
}

export function toPublicError(error) {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      status: error.status,
      details: error.details,
      retryable: error.retryable
    };
  }
  return {
    code: 'internal_error',
    message: 'Something went wrong on our side. Please try again in a moment.',
    status: 500,
    details: null,
    retryable: true
  };
}

export function friendlyProviderMessage(rawMessage) {
  const message = String(rawMessage || '').toLowerCase();
  if (!message) return 'The video service returned an unexpected error. Please try again.';
  if (message.includes('api key') || message.includes('permission') || message.includes('unauthenticated')) {
    return 'The video service rejected our API key. Please check GEMINI_API_KEY and that Veo access is enabled.';
  }
  if (message.includes('quota') || message.includes('resource_exhausted') || message.includes('rate limit')) {
    return 'The video service is busy or the API quota is exhausted. Please try again shortly.';
  }
  if (message.includes('safety') || message.includes('policy') || message.includes('blocked')) {
    return 'That prompt was blocked by the safety filter. Try describing the scene with different wording.';
  }
  if (message.includes('not found') || message.includes('unsupported')) {
    return 'This Veo model is not available for your API key yet. Please try again later or set VEO_MODEL.';
  }
  if (message.includes('timeout') || message.includes('deadline')) {
    return 'The video took too long to render. Please try again with a shorter duration.';
  }
  return 'The video could not be generated right now. Please try again.';
}
