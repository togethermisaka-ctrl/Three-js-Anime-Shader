import assert from "node:assert/strict";
import test from "node:test";
import { checkFrame, comparisonLimits, selectProfiles } from "./parity.mjs";

test("CI enforces silhouette parity by default and local captures can opt in", () => {
    const ci = { CI: "true", COMPARE_MAX_DIFF: "7" };
    assert.deepEqual(comparisonLimits(ci), { maxDiff: 7, minIoU: 0.95 });
    assert.deepEqual(comparisonLimits({}), { maxDiff: 255, minIoU: 0 });
    assert.equal(comparisonLimits({ COMPARE_MIN_IOU: "0.97" }).minIoU, 0.97);
    assert.throws(() => comparisonLimits({ ...ci, COMPARE_MIN_IOU: "1.1" }), /Invalid/);
    assert.throws(() => comparisonLimits({ COMPARE_MAX_DIFF: "nan" }), /Invalid/);
});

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
