import type { ApiErrorResponse, ApiErrorStage } from '../src/contract';

/**
 * Structured HTTP error surfaced directly to the client in strict live-only mode.
 */
export class CityHallApiError extends Error {
  public readonly statusCode: number;
  public readonly stage: ApiErrorStage;
  public readonly details?: string;

  constructor(statusCode: number, stage: ApiErrorStage, message: string, details?: string) {
    super(message);
    this.name = 'CityHallApiError';
    this.statusCode = statusCode;
    this.stage = stage;
    this.details = details;
  }

  public toResponse(): ApiErrorResponse {
    return {
      error: this.message,
      stage: this.stage,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}
