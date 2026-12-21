// Einfache Icons (24×24) statt Emoji, damit alles gleich gross und gleich farbig ist.
// "s" = Linie (stroke), "f" = gefüllt.

const P = {
  home: ["s", "M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"],
  homeOn: ["f", "M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"],
  search: ["s", "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20"],
  searchOn: ["s3", "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20"],
  heart: ["s", "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"],
  heartOn: ["f", "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"],
  more: ["f", "M5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"],
  play: ["f", "M8 5v14l11-7z"],
  pause: ["f", "M7 5h3.5v14H7zm6.5 0H17v14h-3.5z"],
  next: ["f", "M6 6v12l8.5-6zM16 6h2v12h-2z"],
  prev: ["f", "M18 6v12L9.5 12zM6 6h2v12H6z"],
  shuffle: ["s", "M3 7h3.5c2 0 3.2 1 4.3 2.6l2.4 4.8C14.3 16 15.5 17 17.5 17H21M3 17h3.5c1.3 0 2.3-.5 3.1-1.3M14.4 8.3C15.2 7.5 16.2 7 17.5 7H21M18 4l3 3-3 3M18 14l3 3-3 3"],
  back: ["s", "M15 5l-7 7 7 7"],
  down: ["s", "M5 9l7 7 7-7"],
  queue: ["s", "M4 6h12M4 11h12M4 16h7M15 14v6l5-3z"],
  mix: ["s", "M4 7h10M18 7h2M16 5v4M4 17h4M12 17h8M10 15v4"],
  mixOn: ["s3", "M4 7h10M18 7h2M16 5v4M4 17h4M12 17h8M10 15v4"],
  note: ["f", "M10 4v10.3A3.5 3.5 0 1 0 12 17.5V8h6V4z"],
  plus: ["s", "M12 5v14M5 12h14"],
  check: ["s", "M5 12.5l4.5 4.5L19 7.5"],
  external: ["s", "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  save: ["s", "M12 5v14M5 12h14M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z"],
  device: ["s", "M7 3h10v18H7zM11 18h2"],
  close: ["s", "M6 6l12 12M18 6 6 18"],
  logout: ["s", "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"],
};

export function icon(name, size = 24) {
  const [kind, d] = P[name];
  const attrs = kind === "f"
    ? 'fill="currentColor"'
    : `fill="none" stroke="currentColor" stroke-width="${kind === "s3" ? 2.6 : 2}" stroke-linecap="round" stroke-linejoin="round"`;
  return `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" ${attrs}><path d="${d}"/></svg>`;
}

// Alle <i data-icon="name"> im Dokument mit dem Icon füllen
export function fillIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 24);
  });
}
