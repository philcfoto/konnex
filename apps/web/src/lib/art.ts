// Product art: simple SVG illustrations tinted per colour variant, ported
// from the prototype. In production these become photos in S3 served by
// CloudFront as WebP/AVIF (product_image.s3_key already points there).

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (x: number) => Math.round(x + (255 - x) * t);
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
  return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

const SHAPES: Record<string, (c: string, d: string) => string> = {
    jacket: (c: string, d: string) => {
      return '<path d="M70 48 Q100 30 130 48 L132 62 Q100 56 68 62 Z" fill="' + d + '"/>' +
        '<path d="M68 60 L48 72 L34 140 L52 144 L60 100 L62 160 L138 160 L140 100 L148 144 L166 140 L152 72 L132 60 Q100 74 68 60 Z" fill="' + c + '"/>' +
        '<path d="M100 66 L100 160" stroke="' + d + '" stroke-width="3"/>' +
        '<rect x="72" y="112" width="18" height="4" rx="2" fill="' + d + '"/><rect x="110" y="112" width="18" height="4" rx="2" fill="' + d + '"/>';
    },
    puffer: (c: string, d: string) => {
      let s = '<path d="M72 52 Q100 44 128 52 L134 64 L66 64 Z" fill="' + d + '"/>' +
        '<path d="M66 62 L46 74 L34 140 L52 144 L60 102 L62 160 L138 160 L140 102 L148 144 L166 140 L154 74 L134 62 Z" fill="' + c + '"/>';
      for (let y = 82; y < 160; y += 16) s += '<path d="M62 ' + y + ' L138 ' + y + '" stroke="' + d + '" stroke-width="2.5"/>';
      return s + '<path d="M100 62 L100 160" stroke="' + d + '" stroke-width="3"/>';
    },
    fleece: (c: string, d: string) => {
      return '<path d="M66 62 L46 74 L36 140 L54 143 L60 102 L62 160 L138 160 L140 102 L146 143 L164 140 L154 74 L134 62 Q100 70 66 62 Z" fill="' + c + '"/>' +
        '<path d="M80 56 L120 56 L126 66 Q100 74 74 66 Z" fill="' + d + '"/>' +
        '<path d="M100 66 L100 104" stroke="' + d + '" stroke-width="3"/>' +
        '<rect x="62" y="150" width="76" height="10" fill="' + d + '"/>';
    },
    boot: (c: string, d: string) => {
      return '<path d="M70 40 L112 40 L116 104 Q150 110 166 128 L168 146 L50 146 L52 112 Z" fill="' + c + '"/>' +
        '<path d="M46 146 L172 146 L170 160 L48 160 Z" fill="#2b2b2b"/>' +
        '<path d="M50 138 L168 138" stroke="' + d + '" stroke-width="6"/>' +
        '<path d="M86 52 L104 52 M86 66 L106 66 M88 80 L108 80 M90 94 L110 94" stroke="' + d + '" stroke-width="4" stroke-linecap="round"/>';
    },
    shoe: (c: string, d: string) => {
      return '<path d="M56 96 Q72 80 100 88 L118 96 Q158 104 168 124 L168 140 L44 140 L46 108 Z" fill="' + c + '"/>' +
        '<path d="M40 140 L172 140 L170 154 L42 154 Z" fill="#2b2b2b"/>' +
        '<path d="M80 98 L98 102 M86 110 L104 112" stroke="' + d + '" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M120 112 Q140 120 160 126" stroke="' + d + '" stroke-width="3" fill="none"/>';
    },
    tent: (c: string, d: string) => {
      return '<path d="M24 150 Q100 30 176 150 Z" fill="' + c + '"/>' +
        '<path d="M100 60 Q70 110 76 150 L124 150 Q130 110 100 60 Z" fill="' + d + '"/>' +
        '<path d="M24 150 Q100 30 176 150" stroke="' + d + '" stroke-width="3" fill="none"/>' +
        '<path d="M14 152 L186 152" stroke="#6b6b6b" stroke-width="3" stroke-linecap="round"/>';
    },
    bag: (c: string, d: string) => {
      return '<path d="M78 34 Q100 22 122 34 Q140 60 136 120 Q132 160 100 168 Q68 160 64 120 Q60 60 78 34 Z" fill="' + c + '"/>' +
        '<ellipse cx="100" cy="56" rx="18" ry="14" fill="' + d + '"/>' +
        '<path d="M70 86 Q100 94 130 86 M68 110 Q100 118 132 110 M68 134 Q100 142 132 134" stroke="' + d + '" stroke-width="2.5" fill="none"/>';
    },
    backpack: (c: string, d: string) => {
      return '<rect x="62" y="40" width="76" height="120" rx="22" fill="' + c + '"/>' +
        '<path d="M80 40 Q100 22 120 40" stroke="' + d + '" stroke-width="6" fill="none"/>' +
        '<rect x="72" y="96" width="56" height="44" rx="10" fill="' + d + '"/>' +
        '<path d="M62 70 L138 70" stroke="' + d + '" stroke-width="4"/>' +
        '<rect x="50" y="104" width="12" height="40" rx="5" fill="' + d + '"/><rect x="138" y="104" width="12" height="40" rx="5" fill="' + d + '"/>';
    },
    stove: (c: string, d: string) => {
      return '<rect x="58" y="62" width="84" height="56" rx="8" fill="' + c + '"/>' +
        '<rect x="50" y="56" width="100" height="10" rx="5" fill="' + d + '"/>' +
        '<path d="M142 78 L170 72" stroke="' + d + '" stroke-width="6" stroke-linecap="round"/>' +
        '<path d="M70 130 L130 130 M78 118 L70 150 M122 118 L130 150" stroke="#6b6b6b" stroke-width="5" stroke-linecap="round"/>' +
        '<ellipse cx="100" cy="158" rx="22" ry="8" fill="#9aa0a6"/>';
    },
    torch: (c: string, d: string) => {
      return '<ellipse cx="100" cy="104" rx="62" ry="44" fill="none" stroke="' + c + '" stroke-width="12"/>' +
        '<rect x="76" y="44" width="48" height="36" rx="10" fill="' + d + '"/>' +
        '<circle cx="100" cy="62" r="11" fill="#fff6c9" stroke="' + c + '" stroke-width="3"/>';
    },
    goggles: (c: string, d: string) => {
      return '<path d="M24 100 L176 100" stroke="' + d + '" stroke-width="14" stroke-linecap="round"/>' +
        '<path d="M44 74 Q100 60 156 74 Q170 100 156 126 Q128 132 112 120 Q100 112 88 120 Q72 132 44 126 Q30 100 44 74 Z" fill="' + c + '"/>' +
        '<path d="M54 82 Q100 72 146 82 Q156 100 146 118 Q126 122 114 112 Q100 104 86 112 Q74 122 54 118 Q46 100 54 82 Z" fill="' + d + '" opacity="0.75"/>' +
        '<path d="M64 88 Q90 80 116 86" stroke="#ffffff" stroke-width="4" opacity="0.5" fill="none" stroke-linecap="round"/>';
    }
  };

/** SVG markup. view: 0 = front, 1 = detail (zoomed), 2 = lifestyle (with hills). */
export function productArt(shape: string, hex: string, view = 0): string {
  const safeHex = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#4a5560";
  const gid = `kg-${shape}-${safeHex.slice(1)}-${view}`;
  const c = safeHex, d = shade(safeHex, -38), bg1 = tint(safeHex, 0.9), bg2 = tint(safeHex, 0.78);
  const draw = (SHAPES[shape] || SHAPES.jacket)(c, d);
  const inner = view === 1 ? `<g transform="translate(-60 -50) scale(1.6)">${draw}</g>` : draw;
  const hills = view === 2
    ? `<path d="M0 170 L40 140 L80 160 L130 120 L200 165 L200 200 L0 200 Z" fill="${tint(safeHex, 0.6)}" opacity="0.7"/>`
    : "";
  return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
    `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs>` +
    `<rect width="200" height="200" fill="url(#${gid})"/>${hills}${inner}</svg>`;
}
