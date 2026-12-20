import { Schema } from 'effect';

/** Access/refresh token is unusable — the user must sign in again. */
export class ReauthRequiredError extends Schema.TaggedError<
  ReauthRequiredError,
  { readonly brand: unique symbol }
>()('ReauthRequiredError', { accountId: Schema.String }) {
  override readonly message = 'This Google account is signed out. Sign in again in Settings.';
}

export class TokenRefreshError extends Schema.TaggedError<
  TokenRefreshError,
  { readonly brand: unique symbol }
>()('TokenRefreshError', {
  accountId: Schema.String,
  /** What happened, for the log: Google's own code when it refused. */
  cause: Schema.String,
  message: Schema.String,
}) {}

/** 403 rateLimitExceeded / 429. Retryable with backoff. */
export class RateLimitedError extends Schema.TaggedError<
  RateLimitedError,
  { readonly brand: unique symbol }
>()('RateLimitedError', {
  retryAfterMs: Schema.optional(Schema.Finite),
}) {
  override readonly message = 'Google asked Solunivo to wait before its next request.';
}

/** 410 GONE on an incremental sync — the sync token is invalid; full resync. */
export class SyncTokenExpiredError extends Schema.TaggedError<
  SyncTokenExpiredError,
  { readonly brand: unique symbol }
>()('SyncTokenExpiredError', { calendarId: Schema.String }) {
  override readonly message = 'Google no longer has what Solunivo asked for.';
}

/** 412 Precondition Failed — the If-Match etag no longer matches. */
export class ConflictError extends Schema.TaggedError<
  ConflictError,
  { readonly brand: unique symbol }
>()('ConflictError', {
  calendarId: Schema.String,
  eventId: Schema.String,
}) {
  override readonly message = 'This was changed on Google in the meantime.';
}

export class NotFoundError extends Schema.TaggedError<
  NotFoundError,
  { readonly brand: unique symbol }
>()('NotFoundError', {
  resource: Schema.String,
}) {
  override readonly message = "Google can't find this item.";
}

/** Transport failure or 5xx. Retryable with backoff. */
export class ApiUnavailableError extends Schema.TaggedError<
  ApiUnavailableError,
  { readonly brand: unique symbol }
>()('ApiUnavailableError', { cause: Schema.String, status: Schema.optional(Schema.Finite) }) {
  override get message(): string {
    return this.status === undefined
      ? "Solunivo couldn't reach Google."
      : `Google isn't working right now (${this.status}).`;
  }
}

/** Unexpected 4xx or undecodable payload — a bug, not a transient condition. */
export class GoogleApiError extends Schema.TaggedError<
  GoogleApiError,
  { readonly brand: unique symbol }
>()('GoogleApiError', {
  message: Schema.String,
  status: Schema.Finite,
}) {}

/**
 * 403 naming an insufficient OAuth scope — the token was granted without a
 * scope this call needs. Refreshing cannot fix it; only re-consent can.
 */
export class InsufficientScopeError extends Schema.TaggedError<
  InsufficientScopeError,
  { readonly brand: unique symbol }
>()('InsufficientScopeError', { message: Schema.String }) {}
