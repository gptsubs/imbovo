import { existsSync } from 'node:fs';

export const permanent = 'https://test.vaigame.com';
export const temporary = 'https://www.vaigame.com:8443';
export const isLabOrigin = url => url === permanent || url === temporary;

// Поддомен получает приоритет только после проверки сертификата и nginx.
// Временный адрес доступен, пока администратор сервера включил его vhost.
export function activeOrigin(exists=existsSync) {
  if (exists('/etc/vaigame-test.ready')) return permanent;
  if (exists('/etc/nginx/sites-enabled/vaigame-test-temporary')) return temporary;
  return null;
}
