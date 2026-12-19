import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Склеить классы Tailwind без конфликтов (как в shadcn) */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
