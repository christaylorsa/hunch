import { memo } from 'react';

// Ambient background: drifting stickers, coins, YES/NO chips and rising bubbles.
// Pure CSS animation, pointer-events off, frozen for prefers-reduced-motion.

type Item = { kind: 'sticker' | 'coin' | 'chip' | 'ring'; x: number; y: number; s: number; d: number; delay: number; r: number; content?: string; bg?: string; side?: 'yes' | 'no' };

// fixed seed so layout is stable between renders
function rng(seed: number) {
  let t = seed;
  return () => {
    t = (t * 1664525 + 1013904223) % 4294967296;
    return t / 4294967296;
  };
}

const STICKER_EMOJI = ['🔮', '🚀', '💎', '🎯', '🍕', '🐸', '👀', '🏆', '🔥', '🎲', '⚡', '🍀'];
const COLORS = ['#C8F135', '#FF4F8B', '#FF8A2A', '#FFD23F', '#8FB8FF', '#7CF2C9'];

function build(count: number, seed: number, chips: boolean, rings: boolean): Item[] {
  const r = rng(seed);
  const items: Item[] = [];
  for (let i = 0; i < count; i++) {
    // without chips, half of everything is a rising pink bubble
    const roll = i % 4;
    const kinds: Item['kind'][] = ['sticker', 'coin', ...(chips ? (['chip'] as const) : []), ...(rings ? (['ring'] as const) : [])];
    const kind = kinds[roll % kinds.length];
    items.push({
      kind,
      x: r() * 96,
      y: r() * 92,
      s: kind === 'ring' ? 14 + r() * 40 : 28 + r() * 26,
      d: 14 + r() * 18,
      delay: -r() * 30,
      r: (r() - 0.5) * 30,
      content: kind === 'sticker' ? STICKER_EMOJI[Math.floor(r() * STICKER_EMOJI.length)] : undefined,
      bg: COLORS[Math.floor(r() * COLORS.length)],
      side: r() > 0.5 ? 'yes' : 'no',
    });
  }
  return items;
}


/** `rings` (pink soap bubbles) only read as pink at full strength; faint ones turn into murky grey discs, so faint backdrops leave them out. */
export const Floaters = memo(function Floaters({ count = 22, seed = 7, intensity = 1, chips = true, rings = true }: { count?: number; seed?: number; intensity?: number; chips?: boolean; rings?: boolean }) {
  const items = build(count, seed, chips, rings);
  return (
    <div className="ambient" aria-hidden style={{ ['--amb' as string]: intensity }}>
      {items.map((it, i) => {
        const style = { left: `${it.x}%`, top: `${it.y}%`, ['--r' as string]: `${it.r}deg`, animationDuration: `${it.d}s`, animationDelay: `${it.delay}s` } as React.CSSProperties;
        if (it.kind === 'ring') return <span key={i} className="amb ring" style={{ ...style, width: it.s, height: it.s, top: `${70 + (it.y % 30)}%`, animationDuration: `${it.d + 10}s` }} />;
        if (it.kind === 'coin') return <span key={i} className="amb coin" style={{ ...style, width: it.s, height: it.s, fontSize: it.s * 0.5 }}>◎</span>;
        if (it.kind === 'chip') return <span key={i} className={`amb chip-f ${it.side}`} style={style}>{it.side === 'yes' ? 'YES' : 'NO'}</span>;
        return (
          <span key={i} className="amb sticker-f" style={{ ...style, width: it.s, height: it.s, fontSize: it.s * 0.55, background: it.bg }}>
            {it.content}
          </span>
        );
      })}
    </div>
  );
});
