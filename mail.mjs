// Письма магазина через Resend: https://resend.com/docs/api-reference/emails/send-email
// Прямой SMTP с сервера закрыт хостером, а Resend принимает письма по HTTPS. Без ключа почта выключена (on: false).
export function createMailer({ key, url = 'https://api.resend.com', from, timeout = 8000, pause = 700 }) {
  async function post(body, idem) {
    const r = await fetch(url + '/emails', { method: 'POST', body, signal: AbortSignal.timeout(timeout),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idem } });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.id) return data.id;
    // Текст ошибки Resend может содержать адрес почты, поэтому дальше идёт только её название.
    throw Object.assign(new Error(`Resend ${r.status} ${data.name || ''}`.trim()),
      { again: r.status >= 500 || r.status === 409 || data.name === 'rate_limit_exceeded' });
  }
  return {
    on: !!key,
    // Сбой связи или самого Resend — вторая попытка. Тот же idem не даёт отправить два одинаковых письма.
    async send({ to, subject, text, html, idem }) {
      const body = JSON.stringify({ from, to: [to], subject, text, html });
      try { return await post(body, idem); }
      catch (e) {
        if (e.again === false) throw e;
        await new Promise(done => setTimeout(done, pause));
        return post(body, idem);
      }
    },
  };
}
