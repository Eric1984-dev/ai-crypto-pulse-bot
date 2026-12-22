const test = require("node:test");
const assert = require("node:assert/strict");
const orbit = require("../js/agent-brain-orbit.js");

test("orbit projection: planets in front are larger, planets behind smaller, the orbit is a tilted ellipse", () => {
  const front = orbit.project(Math.PI / 2, 300);
  const back = orbit.project(-Math.PI / 2, 300);
  assert.ok(front.z > 0 && back.z < 0);
  assert.ok(front.scale > 1 && back.scale < 1);
  assert.ok(front.depth > back.depth);
  const side = orbit.project(0, 300);
  assert.equal(Math.round(side.x), 800);
  assert.equal(Math.round(side.y), 500);
  // the vertical radius is the horizontal radius times sin(tilt)
  assert.ok(Math.abs(Math.abs(front.y - 500) - 300 * Math.sin(orbit.TILT) * front.scale) < 1e-6);
});

test("orbit moves only while the agent runs and the emergency state is normal", () => {
  for (const state of ["active", "analyzing", "idle", "error"]) {
    assert.equal(orbit.shouldMove(`agent-circuit-art brain-cortex brain-cortex--${state} brain-emergency--normal`, false), true);
  }
  for (const state of ["stopped", "unknown"]) {
    assert.equal(orbit.shouldMove(`agent-circuit-art brain-cortex brain-cortex--${state} brain-emergency--normal`, false), false);
  }
  assert.equal(orbit.shouldMove("brain-cortex brain-cortex--active brain-emergency--paused", false), false);
  assert.equal(orbit.shouldMove("brain-cortex brain-cortex--active brain-emergency--emergency_stop", false), false);
  assert.equal(orbit.shouldMove("brain-cortex brain-cortex--active brain-emergency--normal", true), false);
});
