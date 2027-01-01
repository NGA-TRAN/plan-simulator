import assert from "node:assert/strict";
import test from "node:test";
import { flightPositions } from "../../src/presentation/batchFlow.ts";

const flight = (at: number, until: number) => ({ batch: { at }, until });

test("neighbor arrivals and departures never reposition an ordinary transfer", () => {
  const a = flight(1, 2.5),
    b = flight(2, 3.5);
  for (const time of [2, 2.25, 2.499]) {
    const pair = flightPositions([a, b], time, 90, false);
    assert.deepEqual(pair[0], flightPositions([a], time, 90, false)[0]);
    assert.deepEqual(pair[1], flightPositions([b], time, 90, false)[0]);
  }
  assert.ok(flightPositions([a], 2.499, 90, false)[0].opacity < 0.01);
  assert.deepEqual(
    flightPositions([a], 1, 90, true),
    flightPositions([a], 2.49, 90, true),
  );
});

test("simultaneous returns remain separated through a common or serialized handoff", () => {
  for (const end of [2.5, 3.25]) {
    const pair = [flight(1, 2.5), flight(1, end)];
    let previous = Infinity;
    for (let tick = 0; tick < 150; tick++) {
      const [first, second] = flightPositions(pair, 1 + tick / 100, 90, false);
      assert.ok(second.y >= first.y + first.height);
      assert.ok(second.y <= previous);
      previous = second.y;
    }
    if (end === 2.5) assert.ok(previous < -32);
    else
      assert.ok(
        Math.abs(previous - flightPositions([pair[1]], 2.5, 90, false)[0].y) <
          1,
      );
  }
});
