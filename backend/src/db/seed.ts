import bcrypt from 'bcryptjs';
import { pool, query, withClubContext } from './pool.js';
import { runMigrations } from './migrate.js';

async function main() {
  await runMigrations(pool);
  // Демо-данные — в первый клуб (миграция 006 создаёт его в пустой базе)
  const club = await query<{ id: number }>('SELECT MIN(id) AS id FROM clubs');
  await withClubContext(club.rows[0].id, () => seedClub());
  console.log('Seed done. Login: admin / admin123');
  await pool.end();
}

async function seedClub() {
  // Владелец по умолчанию: admin / admin123 — смени пароль после первого входа!
  const passwordHash = await bcrypt.hash('admin123', 10);
  await pool.query(
    `INSERT INTO users (username, password_hash, full_name, role, discount_limit_pct)
     SELECT $1, $2, $3, 'owner', 100
     WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner' AND club_id = app_club_id())
     ON CONFLICT DO NOTHING`,
    ['admin', passwordHash, 'Владелец'],
  );

  const stations: Array<[string, string, string, number, number]> = [
    ['PS 1', 'PlayStation', 'gamepad', 15000, 1],
    ['PS 2', 'PlayStation', 'gamepad', 15000, 2],
    ['PS 3', 'PlayStation', 'gamepad', 15000, 3],
    ['PS 4', 'PlayStation', 'gamepad', 15000, 4],
    ['Бильярд 1', 'Бильярд', 'billiard', 40000, 5],
    ['Бильярд 2', 'Бильярд', 'billiard', 40000, 6],
  ];

  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM stations WHERE club_id = app_club_id()');
  if (rows[0].n === 0) {
    for (const [name, zone, icon, rate, order] of stations) {
      await pool.query(`INSERT INTO stations (name, zone, icon, hourly_rate, sort_order) VALUES ($1, $2, $3, $4, $5)`, [
        name,
        zone,
        icon,
        rate,
        order,
      ]);
    }
    console.log('Stations seeded.');
  } else {
    console.log('Stations already exist, skipping.');
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
