const paths: Record<string, string> = {
    download: "M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
    external: "M7 17 18 6M7 6h11v11",
    layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
    chevron: "m6 9 6 6 6-6",
    shirt: "m8 3-6 3 2 5 3-1v11h10V10l3 1 2-5-6-3c0 5-8 5-8 0Z",
    pause: "M8.5 5v14m7-14v14",
    play: "M7 4v16l12-8Z",
    minus: "M5 12h14", plus: "M5 12h14M12 5v14",
    focus: "M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    expand: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
    shrink: "M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5",
    reset: "M3 11a9 9 0 1 1 2 7M3 4v7h7",
    mouse: "M5 9a7 7 0 0 1 14 0v6a7 7 0 0 1-14 0zM12 6v4",
};

export function icon(el: HTMLElement, name: string) {
    el.dataset.icon = name;
    el.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"
        stroke="currentColor" stroke-width="${name === "pause" ? 4 : 1.8}" stroke-linecap="round"
        stroke-linejoin="round"><path d="${paths[name]}" /></svg>`;
}

export function initIcons() {
    for (const item of document.querySelectorAll<HTMLElement>("[data-icon]")) icon(item, item.dataset.icon!);
}
