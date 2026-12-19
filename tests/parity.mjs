export function selectProfiles(ids, wanted) {
    if (!ids.length) throw new Error("No profiles available for comparison");
    if (!wanted.length) return ids;
    const known = new Map(ids.map(id => [id.toLowerCase(), id]));
    const matched = wanted.map(name => {
        const id = known.get(name.toLowerCase());
        if (!id) throw new Error("Unknown comparison profile: " + name);
        return id;
    });
    return [...new Set(matched)];
}

// Colour error is calculated only on the intersection. Fail empty captures
// independently, even if no threshold was supplied for a local comparison.
export function checkFrame({ overlap, iou, meanDiff }, maxDiff, minIoU) {
    if (!(overlap > 0)) return "No overlapping foreground pixels";
    if (!(iou >= minIoU)) return `Silhouette IoU ${iou} is below ${minIoU}`;
    if (!(meanDiff <= maxDiff)) return `Mean pixel difference ${meanDiff} exceeds ${maxDiff}`;
}
