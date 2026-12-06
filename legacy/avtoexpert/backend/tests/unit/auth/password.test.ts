import { describe, expect, it } from 'vitest';
import {
  generateTemporaryPassword,
  newPasswordProblem,
} from '../../../src/modules/auth/password.js';

describe('generateTemporaryPassword', () => {
  it('gives three groups of four readable characters with a letter and a digit', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const p = generateTemporaryPassword();
      expect(p).toMatch(/^[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}$/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/\d/);
      expect(newPasswordProblem(p, 'worker')).toBeNull();
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });
});

describe('newPasswordProblem', () => {
  it('accepts a password with letters and digits', () => {
    expect(newPasswordProblem('mashina2026', 'taev')).toBeNull();
    expect(newPasswordProblem('Машина2026', 'taev')).toBeNull();
  });

  it('rejects short, letter-only, digit-only and login-containing passwords', () => {
    expect(newPasswordProblem('ab12', 'taev')).toMatch(/не короче/);
    expect(newPasswordProblem('abcdefghij', 'taev')).toMatch(/буквы, и цифры/);
    expect(newPasswordProblem('1234567890', 'taev')).toMatch(/буквы, и цифры/);
    expect(newPasswordProblem('Taev2026xx', 'taev')).toMatch(/логин/);
    expect(newPasswordProblem(' pass2026x', 'taev')).toMatch(/пробелом/);
  });

  it('rejects passwords longer than bcrypt can store (72 bytes)', () => {
    expect(newPasswordProblem(`${'я'.repeat(36)}1`, 'taev')).toMatch(/длинный/);
    expect(newPasswordProblem(`${'a'.repeat(71)}1`, 'taev')).toBeNull();
  });
});
