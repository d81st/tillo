namespace TilloPc.Core;

/**
 * Открытый ключ выпусков программы (ECDSA P-256, PEM). Закрытый хранится только в секретах сборки (GitHub Actions,
 * RELEASE_SIGNING_KEY) и в клубе не лежит. Пусто — обновление по сети выключено: программа ничего не ставит.
 * Тот же ключ зашит в кассе (apps/hall/src/keys.ts); вносятся они вместе — см. docs/PC_CLUB_LAUNCH.md, «Ключи подписи».
 */
public static class ReleaseKey
{
  public const string Pem = "";
}
