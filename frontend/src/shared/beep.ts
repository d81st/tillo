/** Звуковой сигнал (время вышло, новое блюдо на кухне) — общий для React и Solid */
let audioCtx: AudioContext | null = null;

export function beep() {
  // До первого касания браузер звук не пропустит — не создаём AudioContext зря (останутся вибрация и плашка)
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    audioCtx = audioCtx ?? new AudioContext();
    const ctx = audioCtx;
    [0, 0.35, 0.7].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.3);
    });
  } catch {
    /* звук недоступен — остаются вибрация и визуальный сигнал */
  }
}

/** Разблокировать звук первым касанием (браузеры запрещают автозвук) */
export function unlockAudio() {
  try {
    audioCtx = audioCtx ?? new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
  } catch {
    /* нет Web Audio */
  }
}
