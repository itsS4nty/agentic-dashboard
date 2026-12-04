import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentTerminal, TerminalBusyError } from '../src/terminal.ts';
import { SimulatedDevice } from '../src/protocol.ts';

test('takes an approved payment and goes back to idle', async () => {
  const terminal = new PaymentTerminal(new SimulatedDevice({ latencyMs: 5 }), { timeoutMs: 200 });

  const result = await terminal.charge(1250);

  assert.equal(result.status, 'approved');
  assert.equal(terminal.state, 'idle');
  assert.equal(terminal.pendingTransaction, null);
});

test('a declined payment also releases the terminal', async () => {
  const device = new SimulatedDevice({ latencyMs: 5, declineAboveCents: 10_000 });
  const terminal = new PaymentTerminal(device, { timeoutMs: 200 });

  const result = await terminal.charge(25_000);

  assert.equal(result.status, 'declined');
  assert.equal(terminal.state, 'idle');
});

test('rejects a second payment while one is in progress', async () => {
  const terminal = new PaymentTerminal(new SimulatedDevice({ latencyMs: 30 }), { timeoutMs: 200 });

  const first = terminal.charge(900);
  assert.equal(terminal.state, 'processing');
  await assert.rejects(terminal.charge(450), TerminalBusyError);

  assert.equal((await first).status, 'approved');
});

test('rejects invalid amounts without changing state', async () => {
  const terminal = new PaymentTerminal(new SimulatedDevice({ latencyMs: 5 }), { timeoutMs: 200 });

  await assert.rejects(terminal.charge(0), RangeError);
  await assert.rejects(terminal.charge(12.5), RangeError);

  assert.equal(terminal.state, 'idle');
});

test('returns timeout and cancels the operation if the reader does not respond', async () => {
  const device = new SimulatedDevice({ latencyMs: 5 });
  const terminal = new PaymentTerminal(device, { timeoutMs: 20 });
  device.hangNext();

  const result = await terminal.charge(1250);

  assert.equal(result.status, 'timeout');
  assert.deepEqual(device.cancelled, [result.transactionId]);
});

test('after a timeout it goes back to idle and accepts the next payment', async () => {
  const device = new SimulatedDevice({ latencyMs: 5 });
  const terminal = new PaymentTerminal(device, { timeoutMs: 20 });
  device.hangNext();

  const first = await terminal.charge(1250);
  assert.equal(first.status, 'timeout');

  const second = await terminal.charge(480);
  assert.equal(second.status, 'approved');
  assert.equal(terminal.state, 'idle');
  assert.equal(terminal.pendingTransaction, null);
});
