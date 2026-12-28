import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { Outbox } from '../ui/components/outbox.mts';

test('a message is on screen from the press on Send, arrives once and in turn, whatever the connection does', async () => {
  const events = ['send', 'send elsewhere', 'answer', 'lose the answer', 'refuse', 'send again', 'read the page'], paths = [[]];
  for (const path of paths) {
    if (path.length < 5) for (const event of events) paths.push([...path, event]);
    const label = path.join(', '), server = [], asked = [], sent = [], page = new Set(), again = new Set();
    const box = new Outbox(message => new Promise((resolve, reject) => asked.push({ message, resolve, reject })), () => {});
    const arrive = message => {
      if (!server.some(m => m.operation === message.operation)) server.push({ operation: message.operation, room: message.room, id: server.length + 1 });
      return server.find(m => m.operation === message.operation);
    };
    const settle = event => {
      const next = asked.shift();
      if (!next) return;
      if (event === 'refuse') return next.reject(new Error('Refused'));
      const known = arrive(next.message);
      if (event === 'answer') next.resolve(known);
      else next.reject(new Error('Lost'));
    };
    const retry = message => { again.add(message.operation); box.send(message); };
    const read = () => { for (const m of server) page.add(m.operation); box.drop([...page]); };
    const check = () => {
      for (const operation of sent) assert.equal(box.list.filter(m => m.operation === operation).length + (page.has(operation) ? 1 : 0), 1, label + ': ' + operation);
      for (const room of ['a', 'b']) {
        assert.ok(asked.filter(a => a.message.room === room).length <= 1, label + ': two at once');
        // One that was sent again takes its place at the end, the rest stand as they were written.
        const order = server.filter(m => m.room === room && !again.has(m.operation)).map(m => sent.indexOf(m.operation));
        assert.deepEqual(order, order.toSorted((a, b) => a - b), label + ': order');
      }
    };
    for (const [at, event] of path.entries()) {
      if (event === 'read the page') read();
      else if (event === 'send again') {
        const failed = box.list.find(m => m.failed);
        if (failed) retry(failed);
      } else if (event.startsWith('send')) {
        sent.push('m' + at);
        box.send({ operation: 'm' + at, room: event === 'send' ? 'a' : 'b', id: 0 });
      } else settle(event);
      await setImmediate();
      check();
    }
    // Once the connection is back, every message reaches the page and nothing is left waiting.
    for (let i = 0; i < 12 && (box.list.length || asked.length); i++) {
      settle('answer');
      await setImmediate();
      box.list.filter(m => m.failed).forEach(retry);
      read();
      await setImmediate();
      check();
    }
    assert.deepEqual([box.list, page], [[], new Set(sent)], label);
  }
});
