import test from "node:test";
import assert from "node:assert/strict";
import { resolveSlot } from "../../src/domain/resolve-slot.js";

test("短槽位名可直接命中", () => {
  assert.equal(resolveSlot("opus"), "opus");
  assert.equal(resolveSlot("sonnet"), "sonnet");
  assert.equal(resolveSlot("haiku"), "haiku");
});

test("完整 family 模型名可命中对应槽位", () => {
  assert.equal(resolveSlot("claude-opus-4-1"), "opus");
  assert.equal(resolveSlot("claude-sonnet-4-6"), "sonnet");
  assert.equal(resolveSlot("claude-haiku-4-5"), "haiku");
});

test("未知模型返回 null", () => {
  assert.equal(resolveSlot("gpt-4.1"), null);
});
