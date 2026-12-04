/**
 * Protocol with the card reader.
 *
 * `SimulatedDevice` mimics a real reader: it answers after a latency, declines amounts
 * above a limit and can fail to answer at all, which is what happens in a shop when the
 * connection to the bank drops halfway through a payment.
 */

export interface AuthorizationRequest {
  transactionId: string;
  amountCents: number;
}

export interface AuthorizationResponse {
  approved: boolean;
  authCode?: string;
  reason?: string;
}

export interface PaymentDevice {
  /** Asks the bank for authorisation through the reader. */
  authorize(request: AuthorizationRequest): Promise<AuthorizationResponse>;
  /** Cancels on the reader an operation that will no longer be waited for. */
  cancel(transactionId: string): void;
}

export interface SimulatedDeviceOptions {
  /** Latency of each authorisation, in milliseconds. */
  latencyMs?: number;
  /** Amounts above this limit are declined. */
  declineAboveCents?: number;
}

export class SimulatedDevice implements PaymentDevice {
  /** Cancelled operations, in order. */
  readonly cancelled: string[] = [];

  private readonly latencyMs: number;
  private readonly declineAboveCents: number;
  private readonly inFlight = new Map<string, ReturnType<typeof setTimeout>>();
  private hangs = 0;

  constructor(options: SimulatedDeviceOptions = {}) {
    this.latencyMs = options.latencyMs ?? 800;
    this.declineAboveCents = options.declineAboveCents ?? 50_000;
  }

  /** The next `count` authorisations will get no response. */
  hangNext(count = 1): void {
    this.hangs += count;
  }

  authorize(request: AuthorizationRequest): Promise<AuthorizationResponse> {
    if (this.hangs > 0) {
      this.hangs -= 1;
      return new Promise(() => {});
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.inFlight.delete(request.transactionId);
        if (request.amountCents > this.declineAboveCents) {
          resolve({ approved: false, reason: 'Amount above the authorised limit' });
        } else {
          resolve({ approved: true, authCode: authCodeFor(request.transactionId) });
        }
      }, this.latencyMs);
      this.inFlight.set(request.transactionId, timer);
    });
  }

  cancel(transactionId: string): void {
    const timer = this.inFlight.get(transactionId);
    if (timer) {
      clearTimeout(timer);
      this.inFlight.delete(transactionId);
    }
    this.cancelled.push(transactionId);
  }
}

function authCodeFor(transactionId: string): string {
  let hash = 0;
  for (const char of transactionId) {
    hash = (hash * 31 + char.charCodeAt(0)) % 1_000_000;
  }
  return String(hash).padStart(6, '0');
}
