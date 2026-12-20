import type { HeroId } from './heroes';

/** Kleine Wappen der Helden (SVG, Farbe über currentColor). */
const PATHS: Record<HeroId, string> = {
  ritter:
    '<path d="M12 2 4 5v6c0 5.2 3.4 9 8 11 4.6-2 8-5.8 8-11V5l-8-3Z" opacity=".28"/><path d="M11 4.5h2v10.2l1.9.1v1.9h-1.9V20h-2v-3.3H9.1v-1.9l1.9-.1Z"/>',
  schatten:
    '<path d="M3 3c6 1.2 11.2 5.2 13.6 10.6l2.6-.6-1.4 2.6 2.9 3.6-1.9 1.9-3.6-2.9-2.6 1.4.6-2.6C11 12.8 6.4 8 3 3Z"/><path d="M21 3c-2.6.5-5 1.6-7 3.200l2.8 2.8C18.9 7.400 20.300 5.400 21 3ZM6.400 14.200 4.600 16l.9 1.700L3 20.200 3.800 21l2.5-2.500 1.700.900 1.800-1.800Z" opacity=".55"/>',
  koloss:
    '<path d="M12 1.500c1 3.600 5.800 5.200 5.800 10.3A5.8 5.800 0 0 1 12 17.700a5.800 5.800 0 0 1-5.800-5.900c0-2 .9-3.400 2.100-4.600.2 1.600.9 2.500 1.900 2.900C9.600 7 10.400 4 12 1.500Z"/><path d="M12 10.500c.5 1.700 2.400 2.300 2.400 4.300a2.400 2.400 0 0 1-4.800 0c0-1.300.8-2.100 1.300-2.800.1.700.4 1 .8 1.200-.2-1 0-1.900.3-2.700Z" fill="#2a0c00"/><path d="M4 19.500h16V22H4Z" opacity=".55"/>',
  seherin:
    '<path d="m12 2 1.700 5.300L19 9l-5.300 1.700L12 16l-1.7-5.300L5 9l5.300-1.700Z"/><path d="M5.500 19.500 12 14.5l6.500 5Z" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".7"/><circle cx="5.500" cy="19.500" r="2"/><circle cx="18.500" cy="19.500" r="2"/><circle cx="12" cy="21.200" r="1.100" opacity=".55"/>',
};

export function heroIcon(id: HeroId): string {
  return `<svg class="hico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${PATHS[id]}</svg>`;
}

export const cssColor = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
