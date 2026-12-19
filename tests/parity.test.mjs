import assert from "node:assert/strict";
import test from "node:test";
import { checkFrame, selectProfiles } from "./parity.mjs";

test("comparisons do not silently skip unknown profiles or empty catalogs", () => {
    assert.throws(() => selectProfiles([], []), /No profiles/);
    assert.throws(() => selectProfiles(["Denia"], ["Denia", "missing"]), /Unknown/);
    assert.deepEqual(selectProfiles(["Iuno", "Denia"], ["denia", "DENIA"]), ["Denia"]);
});

test("blank or mismatched frames cannot pass on mean colour alone", () => {
    const metrics = { overlap: 0.3, iou: 0.99, meanDiff: 2 };
    const check = changes => checkFrame({ ...metrics, ...changes }, 7, 0.95);
    assert.match(check({ overlap: 0, iou: 0, meanDiff: 0 }), /overlapping/);
    assert.match(check({ iou: 0.4, meanDiff: 0 }), /IoU/);
    assert.match(check({ meanDiff: 7.01 }), /difference/);
    assert.equal(check({ iou: 0.95, meanDiff: 7 }), undefined);
});
