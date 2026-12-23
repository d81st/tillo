import { For, type JSX, Show } from 'solid-js';

/** Цвета шаров пула: 1–8 сплошные, с девятого — те же цвета полосой */
const COLORS = ['#f0b400', '#1c4ea6', '#d5302a', '#5a2d8c', '#ea6a12', '#12803f', '#7e1f2b', '#17191a'];

export interface RackBall {
  id: number;
  no: number;
  /** gone — стол занят: шар в лузе */
  gone: boolean;
  label: string;
  under?: JSX.Element;
  mark?: 'late' | 'booked';
}

function Ball(props: { no: number; gone: boolean }) {
  const color = () => COLORS[(props.no - 1) % 8];
  const striped = () => props.no > 8;
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <Show
        when={!props.gone}
        fallback={
          <>
            <circle cx="50" cy="50" r="47" class="hole" />
            <text x="50" y="62" class="hole-no">
              {props.no}
            </text>
          </>
        }
      >
        <circle cx="50" cy="50" r="47" fill={striped() ? '#fdfdfb' : color()} />
        <Show when={striped()}>
          <path d="M6.6 32h86.8a47 47 0 0 1 0 36H6.6a47 47 0 0 1 0-36z" fill={color()} />
        </Show>
        <circle cx="50" cy="50" r="24" fill="#fdfdfb" />
        <text x="50" y="60" class="ball-no">
          {props.no}
        </text>
      </Show>
    </svg>
  );
}

/** Пирамида: в первом ряду один шар, в каждом следующем на один больше */
function rows<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0, n = 1; i < list.length; i += n, n++) out.push(list.slice(i, i + n));
  return out;
}

export default function Rack(props: { balls: RackBall[]; picked: number | null; onPick: (id: number) => void }) {
  return (
    <div class="rack" role="group" aria-label="Столы">
      <For each={rows(props.balls)}>
        {(row) => (
          <div class="rack-row">
            <For each={row}>
              {(b) => (
                <button type="button" class="ball" classList={{ gone: b.gone, picked: props.picked === b.id, [b.mark ?? 'plain']: true }} aria-pressed={props.picked === b.id} aria-label={b.label} onClick={() => props.onPick(b.id)}>
                  <Ball no={b.no} gone={b.gone} />
                  <Show when={b.under}>
                    <span class="under">{b.under}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}

/** Стол: сукно, деревянный борт и шесть луз */
export function Cloth(props: { children: JSX.Element; class?: string }) {
  return (
    <section class={`cloth ${props.class ?? ''}`}>
      <For each={['tl', 'tm', 'tr', 'bl', 'bm', 'br']}>{(p) => <i class={`pocket ${p}`} aria-hidden="true" />}</For>
      {props.children}
    </section>
  );
}
