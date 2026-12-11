/** An error whose message is safe to show to the API caller. */
export class HttpError extends Error {
  readonly status: number;
  /** Extra response headers, such as retry-after on a 429. */
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}
