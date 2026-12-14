const inputErrors = new Set([
  'INVALID_BATCH',
  'INVALID_EVENT',
  'INVALID_NOTIFICATION',
  'NOT_MONTH_END',
  'INACTIVE_NOTIFICATION',
  'MISSING_OPERATIONAL_KEY',
  'WATCHDOG_FAILED',
  'OPERATIONAL_ALERT_FAILED',
  'CLEANUP_FAILED',
]);
const serviceErrors = new Set([
  'AccessDenied',
  'AccessDeniedException',
  'AbortError',
  'TimeoutError',
  'ParameterNotFound',
  'InvalidKeyId',
  'ResourceNotFoundException',
  'ValidationException',
  'ProvisionedThroughputExceededException',
  'Throttling',
  'ThrottlingException',
  'InternalServiceFault',
  'InternalServiceError',
  'InternalServerError',
  'ServiceUnavailable',
  'RequestLimitExceeded',
  'TransactionCanceledException',
  'QueueDoesNotExist',
  'KMSAccessDeniedException',
]);

const networkErrors = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
]);

/** 例外の本文や任意の名前をログへ渡さない。 */
export function failureCode(error: unknown): string {
  if (!(error instanceof Error)) return 'UNKNOWN';
  if (inputErrors.has(error.message)) return error.message;
  if (serviceErrors.has(error.name)) return error.name;
  if ('code' in error && typeof error.code === 'string' && networkErrors.has(error.code))
    return error.code;
  if (/^環境変数 [A-Z_]+ が設定されていません$/.test(error.message))
    return 'MISSING_ENVIRONMENT_VARIABLE';
  return 'UNKNOWN';
}
