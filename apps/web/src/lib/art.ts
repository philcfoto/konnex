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
    },
    gilet: (c, d) =>
      `<path d="M72 50 L62 62 L66 96 L62 160 L138 160 L134 96 L138 62 L128 50 Q100 64 72 50 Z" fill="${c}"/>` +
      `<path d="M66 84 L134 84 M65 106 L135 106 M64 128 L136 128" stroke="${d}" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M100 58 L100 160" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    parka: (c, d) =>
      `<path d="M68 46 Q100 18 132 46 L134 62 Q100 52 66 62 Z" fill="${d}"/>` +
      `<path d="M66 58 L46 72 L34 136 L52 140 L60 100 L56 176 L144 176 L140 100 L148 140 L166 136 L154 72 L134 58 Q100 72 66 58 Z" fill="${c}"/>` +
      `<path d="M100 66 L100 176" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="66" y="122" width="24" height="20" rx="3" fill="${d}"/>` +
      `<rect x="110" y="122" width="24" height="20" rx="3" fill="${d}"/>` +
      `<path d="M60 108 L140 108" stroke="${d}" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    hoody: (c, d) =>
      `<path d="M70 60 Q68 30 100 28 Q132 30 130 60 Q100 84 70 60 Z" fill="${d}"/>` +
      `<path d="M66 62 L46 74 L36 140 L54 143 L60 102 L62 160 L138 160 L140 102 L146 143 L164 140 L154 74 L134 62 Q100 74 66 62 Z" fill="${c}"/>` +
      `<path d="M76 122 L124 122 L132 146 L68 146 Z" fill="${d}"/>` +
      `<path d="M90 72 L88 98 M110 72 L112 98" stroke="#ffffff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    trousers: (c, d) =>
      `<path d="M68 30 L132 30 L142 172 L112 172 L100 76 L88 172 L58 172 Z" fill="${c}"/>` +
      `<rect x="68" y="30" width="64" height="9" rx="2" fill="${d}"/>` +
      `<path d="M74 46 L84 58 M126 46 L116 58 M64 112 L90 112 M110 112 L136 112" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    shorts: (c, d) =>
      `<path d="M60 56 L140 56 L154 138 L108 142 L100 98 L92 142 L46 138 Z" fill="${c}"/>` +
      `<rect x="60" y="56" width="80" height="10" rx="2" fill="${d}"/>` +
      `<path d="M68 74 L80 88 M132 74 L120 88" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M96 66 L94 82 M104 66 L106 82" stroke="#ffffff" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    tights: (c, d) =>
      `<path d="M74 28 L126 28 Q134 90 122 174 L106 174 L100 78 L94 174 L78 174 Q66 90 74 28 Z" fill="${c}"/>` +
      `<rect x="74" y="28" width="52" height="11" rx="3" fill="${d}"/>` +
      `<path d="M76 60 Q82 110 82 166 M124 60 Q118 110 118 166" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    tee: (c, d) =>
      `<path d="M70 52 L38 74 L50 102 L64 94 L64 160 L136 160 L136 94 L150 102 L162 74 L130 52 Q100 72 70 52 Z" fill="${c}"/>` +
      `<path d="M76 54 Q100 76 124 54" stroke="${d}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M88 106 L100 88 L112 106 Z" fill="${d}"/>`,
    shirt: (c, d) =>
      `<path d="M70 52 L38 74 L50 102 L64 94 L64 160 L136 160 L136 94 L150 102 L162 74 L130 52 Q100 72 70 52 Z" fill="${c}"/>` +
      `<path d="M76 48 L100 66 L88 82 L70 54 Z M124 48 L100 66 L112 82 L130 54 Z" fill="${d}"/>` +
      `<path d="M100 70 L100 160" stroke="${d}" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="110" y="96" width="18" height="20" rx="2" fill="${d}"/>`,
    longsleeve: (c, d) =>
      `<path d="M66 62 L46 74 L36 140 L54 143 L60 102 L62 160 L138 160 L140 102 L146 143 L164 140 L154 74 L134 62 Q100 74 66 62 Z" fill="${c}"/>` +
      `<path d="M76 64 Q100 82 124 64" stroke="${d}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M39 126 L56 129 M161 126 L144 129" stroke="${d}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    beanie: (c, d) =>
      `<path d="M50 122 Q50 52 100 50 Q150 52 150 122 Z" fill="${c}"/>` +
      `<rect x="44" y="112" width="112" height="32" rx="10" fill="${d}"/>` +
      `<path d="M76 62 Q66 86 66 110 M100 54 L100 110 M124 62 Q134 86 134 110" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<ellipse cx="100" cy="46" rx="13" ry="13" fill="${d}"/>`,
    glove: (c, d) =>
      `<path d="M66 96 L64 52 Q70 42 77 52 L80 84 L82 38 Q90 28 97 38 L98 84 L102 40 Q110 30 116 42 L115 88 L121 58 Q130 50 134 62 L132 122 Q130 138 122 146 L76 146 Q64 130 40 104 Q40 92 52 94 L66 108 Z" fill="${c}"/>` +
      `<rect x="74" y="144" width="50" height="20" rx="5" fill="${d}"/>`,
    neck: (c, d) =>
      `<path d="M54 58 Q100 40 146 58 L152 142 Q100 164 48 142 Z" fill="${c}"/>` +
      `<ellipse cx="100" cy="58" rx="46" ry="13" fill="${d}"/>` +
      `<path d="M54 88 Q100 106 146 88 M52 114 Q100 132 148 114" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    sock: (c, d) =>
      `<path d="M80 32 L122 32 L122 104 Q126 114 148 126 Q164 140 150 154 Q136 164 112 154 L86 138 Q76 128 78 110 Z" fill="${c}"/>` +
      `<rect x="78" y="32" width="46" height="16" rx="3" fill="${d}"/>` +
      `<path d="M150 128 Q164 142 150 154 Q140 160 128 158 Q132 138 150 128 Z" fill="${d}"/>` +
      `<path d="M78 110 Q92 112 98 132 L92 142 Q76 130 78 110 Z" fill="${d}"/>`,
    sunglasses: (c) =>
      `<path d="M34 84 L90 84 Q94 126 64 126 Q36 126 34 84 Z M110 84 L166 84 Q164 126 136 126 Q106 126 110 84 Z" fill="#2b2f33"/>` +
      `<path d="M30 82 L170 82" stroke="${c}" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M90 92 Q100 84 110 92" stroke="${c}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M46 94 L58 114 M122 94 L134 114" stroke="#ffffff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    sandal: (c, d) =>
      `<path d="M36 134 Q60 122 100 132 Q140 138 168 130 Q176 140 166 152 L40 152 Q30 146 36 134 Z" fill="#2b2b2b"/>` +
      `<path d="M52 130 Q58 90 86 88 Q104 100 100 132" stroke="${c}" stroke-width="11" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M118 134 Q126 104 152 130" stroke="${c}" stroke-width="11" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M60 108 L96 112" stroke="${d}" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    welly: (c, d) =>
      `<path d="M70 28 L116 28 L118 116 Q152 120 166 138 L166 148 L62 148 L68 100 Z" fill="${c}"/>` +
      `<rect x="68" y="28" width="50" height="12" rx="3" fill="${d}"/>` +
      `<path d="M58 146 L170 146 L168 160 L60 160 Z" fill="#2b2b2b"/>` +
      `<path d="M74 112 Q96 122 118 112" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    peg: (c, d) =>
      `<path d="M70 48 L70 156 M100 42 L100 162 M130 48 L130 156" stroke="${c}" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M70 50 Q84 40 84 58 M100 44 Q114 34 114 52 M130 50 Q144 40 144 58" stroke="${d}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    mat: (c, d) =>
      `<path d="M34 126 L128 76 L174 98 L80 150 Z" fill="${c}"/>` +
      `<path d="M52 126 L144 76 M66 134 L160 86" stroke="${d}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<ellipse cx="52" cy="136" rx="24" ry="24" fill="${d}"/>` +
      `<ellipse cx="52" cy="136" rx="14" ry="14" fill="${c}"/>` +
      `<ellipse cx="52" cy="136" rx="5" ry="5" fill="${d}"/>`,
    pouch: (c, d) =>
      `<rect x="48" y="66" width="104" height="80" rx="14" fill="${c}"/>` +
      `<path d="M58 84 L142 84" stroke="${d}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="134" y="80" width="8" height="18" rx="3" fill="#ffffff"/>` +
      `<path d="M78 66 Q100 44 122 66" stroke="${d}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="82" y="108" width="36" height="14" rx="3" fill="${d}"/>`,
    chair: (c, d) =>
      `<path d="M62 46 L138 46 L132 104 L68 104 Z" fill="${c}"/>` +
      `<path d="M58 104 L142 104 L150 122 L50 122 Z" fill="${d}"/>` +
      `<path d="M56 122 L142 164 M144 122 L58 164 M62 46 L52 122 M138 46 L148 122" stroke="#6b6b6b" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    duffel: (c, d) =>
      `<rect x="28" y="76" width="144" height="72" rx="30" fill="${c}"/>` +
      `<path d="M66 78 Q100 34 134 78" stroke="${d}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M60 76 L60 148 M140 76 L140 148" stroke="${d}" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M74 90 L126 90" stroke="${d}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="82" y="108" width="36" height="18" rx="4" fill="${d}"/>`,
    drybag: (c, d) =>
      `<path d="M62 60 L138 60 Q144 116 136 164 Q100 174 64 164 Q56 116 62 60 Z" fill="${c}"/>` +
      `<rect x="56" y="44" width="88" height="18" rx="7" fill="${d}"/>` +
      `<rect x="88" y="34" width="24" height="12" rx="3" fill="#2b2b2b"/>` +
      `<rect x="84" y="96" width="32" height="38" rx="5" fill="${d}"/>`,
    poles: (c, d) =>
      `<path d="M66 44 L92 166 M134 44 L108 166" stroke="#6b6b6b" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M66 44 L78 100 M134 44 L122 100" stroke="${c}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M62 28 L67 52 M138 28 L133 52" stroke="${d}" stroke-width="13" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M80 146 L98 142 M120 146 L102 142" stroke="#2b2b2b" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    map: (c, d) =>
      `<path d="M34 58 L78 46 L122 60 L166 46 L166 140 L122 154 L78 140 L34 152 Z" fill="#f4f0e2"/>` +
      `<path d="M34 58 L78 46 L78 140 L34 152 Z" fill="${c}"/>` +
      `<path d="M90 132 Q96 104 116 106 Q140 102 154 66" stroke="${d}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M122 60 L122 154 M78 46 L78 140" stroke="#c9c2a8" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M92 74 Q104 66 114 78 M134 126 Q146 116 158 126" stroke="${c}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    compass: (c, d) =>
      `<ellipse cx="100" cy="104" rx="56" ry="56" fill="${c}"/>` +
      `<ellipse cx="100" cy="104" rx="44" ry="44" fill="#f7f8f8"/>` +
      `<path d="M100 68 L110 104 L90 104 Z" fill="#c2412d"/>` +
      `<path d="M100 140 L110 104 L90 104 Z" fill="#4a5560"/>` +
      `<ellipse cx="100" cy="104" rx="4" ry="4" fill="#ffffff"/>` +
      `<rect x="90" y="34" width="20" height="14" rx="5" fill="${d}"/>`,
    bottle: (c, d) =>
      `<rect x="70" y="64" width="60" height="106" rx="14" fill="${c}"/>` +
      `<rect x="84" y="48" width="32" height="16" rx="3" fill="${d}"/>` +
      `<rect x="80" y="28" width="40" height="22" rx="6" fill="#2b2b2b"/>` +
      `<rect x="70" y="102" width="60" height="32" rx="0" fill="${d}"/>` +
      `<path d="M82 78 L82 94" stroke="#ffffff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    kit: (c, d) =>
      `<rect x="42" y="62" width="116" height="88" rx="14" fill="${c}"/>` +
      `<path d="M80 62 Q80 42 100 42 Q120 42 120 62" stroke="${d}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M92 82 L108 82 L108 98 L124 98 L124 114 L108 114 L108 130 L92 130 L92 114 L76 114 L76 98 L92 98 Z" fill="#ffffff"/>`,
    device: (c, d) =>
      `<rect x="62" y="38" width="76" height="130" rx="16" fill="${c}"/>` +
      `<rect x="72" y="52" width="56" height="74" rx="5" fill="#dfe8e4"/>` +
      `<path d="M80 112 Q88 88 100 94 Q112 98 120 66" stroke="${d}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<ellipse cx="84" cy="146" rx="6" ry="6" fill="${d}"/>` +
      `<ellipse cx="100" cy="146" rx="6" ry="6" fill="${d}"/>` +
      `<ellipse cx="116" cy="146" rx="6" ry="6" fill="${d}"/>` +
      `<rect x="114" y="20" width="12" height="20" rx="5" fill="${d}"/>`,
    helmet: (c, d) =>
      `<path d="M36 124 Q34 50 100 48 Q166 50 164 124 Q100 108 36 124 Z" fill="${c}"/>` +
      `<path d="M76 62 Q70 84 72 104 M100 58 L100 102 M124 62 Q130 84 128 104" stroke="${d}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M50 122 Q66 164 100 166 Q134 164 150 122" stroke="#2b2b2b" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    harness: (c, d) =>
      `<ellipse cx="100" cy="68" rx="50" ry="17" fill="none" stroke="${c}" stroke-width="14"/>` +
      `<ellipse cx="72" cy="132" rx="25" ry="28" fill="none" stroke="${c}" stroke-width="11"/>` +
      `<ellipse cx="128" cy="132" rx="25" ry="28" fill="none" stroke="${c}" stroke-width="11"/>` +
      `<path d="M100 84 L100 116 M100 116 L84 110 M100 116 L116 110" stroke="${d}" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<rect x="90" y="60" width="20" height="26" rx="4" fill="${d}"/>`,
    carabiner: (c, d) =>
      `<path d="M78 48 Q100 26 126 50 Q142 76 132 128 Q120 170 88 160 Q66 150 68 122 L72 66 Q72 54 78 48" stroke="${c}" stroke-width="13" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M73 72 L69 122" stroke="${d}" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    rope: (c, d) =>
      `<ellipse cx="100" cy="94" rx="54" ry="44" fill="none" stroke="${c}" stroke-width="12"/>` +
      `<ellipse cx="100" cy="94" rx="40" ry="31" fill="none" stroke="${d}" stroke-width="9"/>` +
      `<ellipse cx="100" cy="94" rx="27" ry="19" fill="none" stroke="${c}" stroke-width="9"/>` +
      `<rect x="86" y="40" width="28" height="108" rx="8" fill="${c}"/>` +
      `<path d="M87 58 L113 58 M87 76 L113 76 M87 94 L113 94 M87 112 L113 112 M87 130 L113 130" stroke="${d}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M112 146 Q140 156 138 176" stroke="${c}" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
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
